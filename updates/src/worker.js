// updates.vimp.app: the VI:MP launcher and vimp.app ask here which releases there are, so that where the files live
// can change without a new launcher.
//   GET /v1/releases            every release, newest version first, in the shape of GitHub's API
//   GET /v1/latest/stable|beta  one release (beta: the newest of all, pre-releases included)
//   GET /release.json           {stable, beta} for the website
//   GET /download[/beta]        302 to the newest Windows installer
//   GET /download/<tag>/<file>  one file: 302 to GitHub, or the bucket's copy
//
// This Worker is not trusted to say what is safe to install. A launcher takes a file from VI-MP's GitHub releases, or
// one whose SHA256SUMS.txt carries a signature made with the release key, which is never stored in Cloudflare.

import { pickAsset } from "../../src/releases.js";

const HOST = "https://updates.vimp.app";
const TTL = 300;
const LAST_TTL = 30 * 24 * 3600;
const RETRY = 120;
const FRESH = HOST + "/__cache/releases";
const LAST = HOST + "/__cache/releases-last";
const INDEX = "index.json";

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
    return (await o.json()).map((r) => ({
      ...r,
      assets: r.assets.map((a) => ({ ...a, browser_download_url: `${HOST}/download/${r.tag_name}/${a.name}` })),
    }));
  },
};

const stored = (d, ttl) => new Response(JSON.stringify(d), { headers: { "cache-control": `max-age=${ttl}` } });

// The releases: this data centre's answer of the last 5 minutes, else the first source that has any, else the last
// good answer (then kept RETRY seconds, so that a source that is down is not asked on every request).
async function releases(env, ctx) {
  const cache = caches.default;
  const hit = await cache.match(FRESH);
  if (hit) return hit.json();
  const errors = [];
  for (const name of env.SOURCES.split(",").map((s) => s.trim())) {
    try {
      const list = await sources[name](env);
      if (!latest(list, "beta")) throw new Error(`${name}: no release with a Windows zip`);
      ctx.waitUntil(Promise.all([cache.put(FRESH, stored(list, TTL)), cache.put(LAST, stored(list, LAST_TTL))]));
      return list;
    } catch (e) {
      errors.push(e.message);
    }
  }
  console.log("releases: " + errors.join("; "));
  const last = await cache.match(LAST);
  if (!last) throw new Error(errors.join("; "));
  const list = await last.json();
  ctx.waitUntil(cache.put(FRESH, stored(list, RETRY)));
  return list;
}

// ---- the copy in the bucket ----

// Copies the newest stable and beta from GitHub into the bucket, then lists them in index.json, which keeps what it
// already had. A release is listed only once every file of it is there.
export async function mirror(env) {
  if (!env.FILES || !env.SOURCES.split(",").some((s) => s.trim() === "github")) return;
  const list = await sources.github(env);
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
      const r = await fetch(a.browser_download_url, { headers: { "user-agent": "updates.vimp.app" } });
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
  const o = env.FILES && (await env.FILES.get(`${tag}/${name}`));
  if (!o) return json({ message: "Not Found" }, 404);
  return new Response(o.body, {
    headers: {
      "content-type": "application/octet-stream",
      "content-length": String(o.size),
      "content-disposition": `attachment; filename="${name}"`,
      "x-content-type-options": "nosniff",
      etag: o.httpEtag,
    },
  });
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
      const f = /^\/download\/([^/]+)\/([^/]+)$/.exec(path);
      if (f) return await file(env, ctx, f[1], f[2]);
      return json({ message: "Not Found" }, 404);
    } catch (e) {
      console.log(path + ": " + e.message);
      return json({ message: "releases unavailable" }, 503);
    }
  },
};
