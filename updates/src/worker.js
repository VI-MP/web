// updates.vimp.app: the VI:MP launcher and vimp.app ask here which releases there are, so that where the files live
// can change without a new launcher.
//   GET /v1/releases            every release, newest version first, in the shape of GitHub's API
//   GET /v1/latest/stable|beta  one release (beta: the newest of all, pre-releases included)
//   GET /release.json           {stable, beta} for the website
//   GET /download[/beta]        302 to the newest Windows installer
//   GET /download/<tag>/<file>  one file: 302 to GitHub, or the file itself (the bucket's copy, or Forgejo's)
//   GET /source/<tag>           the source code of a version (GPL): its own archive, or its tag on GitHub
//   GET /health                 where the releases come from right now
//   GET /admin                  the maintainer's panel (admin.js)
//
// This Worker is not trusted to say what is safe to install. A launcher takes a file from VI-MP's GitHub releases, or
// one whose SHA256SUMS.txt carries a signature made with the release key, which is never stored in Cloudflare.

import { pickAsset } from "../../src/releases.js";
import { admin } from "./admin.js";

const HOST = "https://updates.vimp.app";
const TTL = 300;
const LAST_TTL = 30 * 24 * 3600;
const RETRY = 120;
const FRESH = HOST + "/__cache/releases";
const LAST = HOST + "/__cache/releases-last";
const INDEX = "index.json";
const LATEST = "latest.json";

const TAG = /^v\d+\.\d+\.\d+(-[0-9A-Za-z.]+)?$/;
const FILE = /^[0-9A-Za-z][0-9A-Za-z._-]*$/;

// ---- versions, ordered as the launcher orders them (compare in cli/src/update.rs) ----

export function compare(a, b) {
  const parse = (v) => {
    const [core, ...pre] = v.replace(/^v/, "").split("-");
    return [core.split(".").map(Number), pre.join("-").split(".").filter(Boolean)];
  };
  const [[an, ap], [bn, bp]] = [parse(a), parse(b)];
  for (let i = 0; i < 3; i++) if (an[i] !== bn[i]) return an[i] - bn[i];
  if (!ap.length || !bp.length) return bp.length - ap.length;
  for (let i = 0; i < Math.min(ap.length, bp.length); i++) {
    const [x, y] = [ap[i], bp[i]];
    if (x === y) continue;
    const [nx, ny] = [/^\d+$/.test(x), /^\d+$/.test(y)];
    if (nx && ny) return x - y;
    if (nx !== ny) return nx ? -1 : 1;
    return x < y ? -1 : 1;
  }
  return ap.length - bp.length;
}

// Only what the launcher and the site read, the newest version first. Drafts and tags that are no version are left out.
export function tidy(list) {
  return list
    .filter((r) => !r.draft && TAG.test(r.tag_name))
    .map((r) => ({
      tag_name: r.tag_name,
      prerelease: !!r.prerelease,
      html_url: r.html_url || "",
      body: r.body || "",
      published_at: r.published_at || "",
      assets: (r.assets || [])
        .filter((a) => FILE.test(a.name))
        .map((a) => ({ name: a.name, size: a.size, digest: a.digest || null, browser_download_url: a.browser_download_url })),
    }))
    .sort((a, b) => compare(b.tag_name, a.tag_name));
}

const playable = (r) => r.assets.some((a) => /-windows-x64\.zip$/i.test(a.name));

export const latest = (list, channel) => list.find((r) => playable(r) && (channel === "beta" || !r.prerelease)) || null;

// ---- where releases come from ----

// A launcher refuses a file that is not on VI-MP's GitHub unless its release is signed, so a release without a
// signature is not offered from anywhere else: a source with none counts as having no releases.
const signed = (r) => r.assets.some((a) => a.name === "SHA256SUMS.txt.sig");

// The same releases with this host's file addresses (/download/<tag>/<file>).
const ours = (list) =>
  list.filter(signed).map((r) => ({
    ...r,
    assets: r.assets.map((a) => ({ ...a, browser_download_url: `${HOST}/download/${r.tag_name}/${a.name}` })),
  }));

// Asks the Forgejo that holds the code, which wants a sign-in: the token is only ever sent to FORGEJO_URL, so an
// answer that sends us elsewhere is refused.
async function forgejo(env, path, init = {}) {
  if (!env.FORGEJO_URL || !env.FORGEJO_REPO || !env.FORGEJO_TOKEN) throw new Error("forgejo: not set up");
  const headers = { ...init.headers, authorization: `token ${env.FORGEJO_TOKEN}`, "user-agent": "updates.vimp.app" };
  const r = await fetch(env.FORGEJO_URL.replace(/\/+$/, "") + path, { ...init, headers, redirect: "manual" });
  if (r.status !== 200) {
    await r.body?.cancel();
    throw new Error(`forgejo ${r.status}`);
  }
  return r;
}

const forgejoFile = (env, tag, name, init) => forgejo(env, `/${env.FORGEJO_REPO}/releases/download/${tag}/${name}`, init);

const sources = {
  async github(env) {
    const headers = { "user-agent": "updates.vimp.app", accept: "application/vnd.github+json" };
    if (env.GITHUB_TOKEN) headers.authorization = `Bearer ${env.GITHUB_TOKEN}`;
    const r = await fetch(`https://api.github.com/repos/${env.RELEASES_REPO}/releases?per_page=100`, { headers });
    if (!r.ok) throw new Error(`github ${r.status}`);
    return tidy(await r.json());
  },
  async r2(env) {
    const o = env.FILES && (await env.FILES.get(INDEX));
    if (!o) throw new Error("r2: no copy");
    return ours(await o.json());
  },
  async forgejo(env) {
    const r = await forgejo(env, `/api/v1/repos/${env.FORGEJO_REPO}/releases?draft=false&limit=50`, { signal: AbortSignal.timeout(5000) });
    // Its pages want a sign-in: no link to them.
    return ours(tidy(await r.json()).map((r) => ({ ...r, html_url: "" })));
  },
};

const stored = (d, ttl) => new Response(JSON.stringify(d), { headers: { "cache-control": `max-age=${ttl}` } });

// The releases: this data centre's answer of the last 5 minutes, else the first source that has any, else the last
// good answer (then kept RETRY seconds, so that a source that is down is not asked on every request). GitHub refuses
// some of a Worker's requests (its addresses are shared), so the scheduled job leaves the last good list in the bucket
// for every data centre; the one this data centre kept is for when there is no bucket.
async function releases(env, ctx) {
  const cache = caches.default;
  const hit = await cache.match(FRESH);
  if (hit) return hit.json();
  const errors = [];
  for (const name of names(env)) {
    try {
      const list = await sources[name](env);
      // The newest stable one is always out there: a source without it (a bucket whose stable release is not signed)
      // would take it away from the site and the launchers.
      if (!latest(list, "stable")) throw new Error(`${name}: no stable release with a Windows zip`);
      ctx.waitUntil(Promise.all([cache.put(FRESH, stored(list, TTL)), cache.put(LAST, stored(list, LAST_TTL))]));
      return list;
    } catch (e) {
      errors.push(e.message);
    }
  }
  console.log("releases: " + errors.join("; "));
  const last = (await env.FILES?.get(LATEST).catch(() => null)) || (await cache.match(LAST));
  if (!last) throw new Error(errors.join("; "));
  const list = await last.json();
  ctx.waitUntil(cache.put(FRESH, stored(list, RETRY)));
  return list;
}

const names = (env) => env.SOURCES.split(",").map((s) => s.trim());

// ---- the copy in the bucket ----

// Copies the newest stable and beta from the first source that is not the bucket into the bucket, then lists them in index.json, which keeps what it
// already had. A release is listed only once every file of it is there.
export async function mirror(env) {
  const from = names(env).find((n) => n !== "r2");
  if (!env.FILES || !from) return;
  const list = await sources[from](env);
  if (latest(list, "stable")) await env.FILES.put(LATEST, JSON.stringify(list));
  const had = await env.FILES.get(INDEX);
  const index = had ? await had.json() : [];
  const wanted = new Set([latest(list, "stable"), latest(list, "beta")].filter(Boolean));
  let changed = false;
  for (const rel of wanted) {
    const same = index.find((r) => r.tag_name === rel.tag_name);
    // By digest too: re-running a release replaces its files under the same names.
    const print = (r) => JSON.stringify([r.prerelease, r.body, r.assets.map((a) => [a.name, a.size, a.digest])]);
    if (same && print(same) === print(rel)) continue;
    for (const a of rel.assets) {
      const old = same && same.assets.find((o) => o.name === a.name);
      if (old && old.digest && old.digest === a.digest) continue;
      const r = from === "forgejo"
        ? await forgejoFile(env, rel.tag_name, a.name)
        : await fetch(a.browser_download_url, { headers: { "user-agent": "updates.vimp.app" } });
      if (!r.ok) throw new Error(`${a.name}: ${r.status}`);
      const sha256 = /^sha256:([0-9a-f]{64})$/.exec(a.digest || "")?.[1];
      // R2 refuses the file when it does not match GitHub's digest.
      await env.FILES.put(`${rel.tag_name}/${a.name}`, r.body, sha256 ? { sha256 } : {});
    }
    if (same) index.splice(index.indexOf(same), 1);
    index.push(rel);
    changed = true;
  }
  if (!changed) return;
  index.sort((a, b) => compare(b.tag_name, a.tag_name));
  await env.FILES.put(INDEX, JSON.stringify(index));
}

// ---- answers ----

const json = (d, status = 200) =>
  new Response(JSON.stringify(d), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": status === 200 ? `public, max-age=${TTL}` : "no-store",
      "access-control-allow-origin": "*",
    },
  });

async function file(env, ctx, tag, name) {
  if (!TAG.test(tag) || !FILE.test(name)) return json({ message: "Not Found" }, 404);
  const asset = (await releases(env, ctx)).find((r) => r.tag_name === tag)?.assets.find((a) => a.name === name);
  if (asset && !asset.browser_download_url.startsWith(HOST + "/")) return Response.redirect(asset.browser_download_url, 302);
  const answer = (body, size, etag) =>
    new Response(body, {
      headers: {
        "content-type": "application/octet-stream",
        "content-length": String(size),
        "content-disposition": `attachment; filename="${name}"`,
        "x-content-type-options": "nosniff",
        "x-source-code": `${HOST}/source/${tag}`,
        ...(etag && { etag }),
      },
    });
  const o = env.FILES && (await env.FILES.get(`${tag}/${name}`));
  if (o) return answer(o.body, o.size, o.httpEtag);
  // Only a file of a release that is listed: the rest of the repository stays private.
  if (!asset || !names(env).includes("forgejo")) return json({ message: "Not Found" }, 404);
  return answer((await forgejoFile(env, tag, name)).body, asset.size);
}

// Where the releases come from: the host of the newest beta's files, and whether a launcher could take them from here.
async function health(env, ctx) {
  const list = await releases(env, ctx).catch(() => []);
  const [stable, beta] = [latest(list, "stable"), latest(list, "beta")];
  return {
    service: "VI:MP updates",
    ok: !!beta,
    sources: names(env),
    files: beta && new URL(beta.assets[0].browser_download_url).host,
    stable: stable && { tag: stable.tag_name, signed: signed(stable) },
    beta: beta && { tag: beta.tag_name, signed: signed(beta) },
  };
}

export default {
  async scheduled(event, env, ctx) {
    await mirror(env);
  },
  async fetch(req, env, ctx) {
    if (req.method !== "GET" && req.method !== "HEAD") return json({ message: "Method Not Allowed" }, 405);
    const path = new URL(req.url).pathname;
    try {
      if (path === "/") return Response.redirect("https://vimp.app/", 302);
      if (path === "/v1/releases") return json(await releases(env, ctx));
      if (path === "/health") return json(await health(env, ctx));
      if (path === "/admin" || path === "/admin/") return await admin(req, env, ctx, () => health(env, ctx));
      const ch = /^\/v1\/latest\/(stable|beta)$/.exec(path)?.[1];
      if (ch) {
        const r = latest(await releases(env, ctx), ch);
        return r ? json(r) : json({ message: "Not Found" }, 404);
      }
      if (path === "/release.json" || path === "/download" || path === "/download/beta") {
        const list = await releases(env, ctx);
        const stable = latest(list, "stable"), beta = latest(list, "beta");
        // The site offers a beta only when it is newer than the stable one.
        const out = { stable: stable && pickAsset(stable), beta: beta && beta.prerelease ? pickAsset(beta) : null };
        if (path === "/release.json") return json(out);
        const to = (path === "/download/beta" && out.beta) || out.stable || out.beta;
        return Response.redirect(to.url, 302);
      }
      const src = /^\/source\/([^/]+)$/.exec(path)?.[1];
      if (src) {
        const r = TAG.test(src) && (await releases(env, ctx)).find((r) => r.tag_name === src);
        if (!r) return json({ message: "Not Found" }, 404);
        const own = r.assets.find((a) => a.name === `VI-MP-${src}-source.tar.gz`);
        return Response.redirect(own ? own.browser_download_url : `https://github.com/${env.RELEASES_REPO}/tree/${src}`, 302);
      }
      const f = /^\/download\/([^/]+)\/([^/]+)$/.exec(path);
      if (f) return await file(env, ctx, f[1], f[2]);
      return json({ message: "Not Found" }, 404);
    } catch (e) {
      console.log(path + ": " + e.message);
      return json({ message: "releases unavailable" }, 503);
    }
  },
};
