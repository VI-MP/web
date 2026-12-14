// vimp.app: the page and its files come from public/ (static assets). This Worker only answers the routes that
// need the latest release from GitHub:
//   GET /release.json   {stable, beta}: version, kind (installer|zip), file, size, url, notes, date
//   GET /download       302 to the latest stable Windows download
//   GET /download/beta  302 to the latest beta (or stable, when no beta is newer)
//   GET /join/<host>:<port>  the page public/join.html (the Join button of a player's Discord presence)
// RELEASES_REPO (wrangler.toml) says which repo's releases these are. Answers are cached for 5 minutes.

const TTL = 300;

function pickAsset(rel) {
  const assets = rel.assets || [];
  const exe = assets.find((a) => /windows.*\.exe$|setup.*\.exe$/i.test(a.name));
  const zip = assets.find((a) => /windows.*\.zip$/i.test(a.name));
  const a = exe || zip;
  if (!a) return null;
  return {
    version: rel.tag_name.replace(/^v/, ""),
    prerelease: rel.prerelease,
    kind: a === exe ? "installer" : "zip",
    file: a.name,
    size: a.size,
    url: a.browser_download_url,
    notes: rel.html_url,
    date: rel.published_at,
  };
}

async function releases(env, ctx) {
  const cache = caches.default;
  const key = new Request("https://vimp.app/__cache/release.json");
  const hit = await cache.match(key);
  if (hit) return hit.json();

  const r = await fetch(`https://api.github.com/repos/${env.RELEASES_REPO}/releases?per_page=30`, {
    headers: { "user-agent": "vimp.app", accept: "application/vnd.github+json" },
  });
  if (!r.ok) throw new Error("github " + r.status);
  const list = (await r.json()).filter((x) => !x.draft);
  let stable = null, beta = null;
  for (const rel of list) {            // newest first
    const p = pickAsset(rel);
    if (!p) continue;
    if (!rel.prerelease && !stable) stable = p;
    if (rel.prerelease && !beta && !stable) beta = p;   // only a beta newer than the stable one
    if (stable) break;
  }
  const out = { stable, beta };
  ctx.waitUntil(cache.put(key, new Response(JSON.stringify(out), { headers: { "cache-control": `max-age=${TTL}` } })));
  return out;
}

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    // Any address: the page checks it, as the launcher checks a vimp:// link.
    if (url.pathname.startsWith("/join/")) return env.ASSETS.fetch(new Request(new URL("/join", url), req));
    try {
      if (url.pathname === "/release.json") {
        return new Response(JSON.stringify(await releases(env, ctx)), {
          headers: { "content-type": "application/json; charset=utf-8", "cache-control": `public, max-age=${TTL}`, "access-control-allow-origin": "*" },
        });
      }
      if (url.pathname === "/download" || url.pathname === "/download/beta") {
        const d = await releases(env, ctx);
        const r = url.pathname === "/download/beta" ? d.beta || d.stable : d.stable;
        if (r) return Response.redirect(r.url, 302);
      }
    } catch (e) {
      // GitHub unreachable or rate-limited: the releases page always works.
      if (url.pathname.startsWith("/download")) return Response.redirect(`https://github.com/${env.RELEASES_REPO}/releases`, 302);
      return new Response(JSON.stringify({ error: "releases unavailable" }), { status: 503, headers: { "content-type": "application/json" } });
    }
    return env.ASSETS.fetch(req);
  },
};
