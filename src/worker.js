// vimp.app: the page and its files come from public/ (static assets). This Worker only answers the routes that
// need the latest release, which updates.vimp.app says (updates/), or GitHub when it does not answer:
//   GET /release.json   {stable, beta}: version, kind (installer|zip), file, size, url, notes, date
//   GET /download       302 to the latest stable Windows download
//   GET /download/beta  302 to the latest beta (or stable, when no beta is newer)
//   GET /join/<host>:<port>  the page public/join.html (the Join button of a player's Discord presence)
// RELEASES_REPO (wrangler.toml) says which repo's releases GitHub is asked for. Answers are cached for 5 minutes; when
// neither answers, the last good one stands in (see releases()). GITHUB_TOKEN (optional, a secret set in Cloudflare,
// never in this repo) gives the requests their own rate limit.
//   GET /admin, /admin/stats.json  VI:MP's own metrics, only behind Cloudflare Access (src/metrics.js)

import { fromGitHub, fromUpdates, usable } from "./releases.js";
import { admin, count, scheduled } from "./metrics.js";
import { serverDownloadPath, serverDownload, stableCatalogFetch, platformOptions } from "./server-downloads.js";

const TTL = 300;
// When GitHub does not answer (the API's limit for unauthenticated requests is per IP, and Cloudflare's IPs are
// shared), the last good answer stands in: this data centre's copy (kept 30 days), else the one the deploy took
// (public/data/release.json, tools/release-snapshot.mjs). It is then served for RETRY seconds before GitHub is
// asked again, so a refused GitHub is not asked on every visit.
const LAST_TTL = 30 * 24 * 3600;
const RETRY = 120;
const FRESH = "https://vimp.app/__cache/release.json";
const LAST = "https://vimp.app/__cache/release-last.json";

const stored = (d, ttl) => new Response(JSON.stringify(d), { headers: { "cache-control": `max-age=${ttl}` } });

async function readJson(res) {
  if (!res || !res.ok) return null;
  try { return await res.json(); } catch { return null; }
}

async function releases(env, ctx) {
  const cache = caches.default;
  const hit = await readJson(await cache.match(FRESH));
  if (usable(hit)) return hit;
  try {
    const out = (await fromUpdates()) || (await fromGitHub(env.RELEASES_REPO, env.GITHUB_TOKEN));
    ctx.waitUntil(Promise.all([cache.put(FRESH, stored(out, TTL)), cache.put(LAST, stored(out, LAST_TTL))]));
    return out;
  } catch (e) {
    const last = (await readJson(await cache.match(LAST))) || (await readJson(await env.ASSETS.fetch(new Request("https://vimp.app/data/release.json"))));
    if (!usable(last)) throw e;
    const out = { stable: last.stable || null, beta: last.beta || null };
    ctx.waitUntil(cache.put(FRESH, stored(out, RETRY)));
    return out;
  }
}

export default {
  // The cron (wrangler.toml): the hourly total of GitHub downloads for /admin. Nothing without METRICS.
  async scheduled(event, env, ctx) {
    await scheduled(env, event.scheduledTime || Date.now());
  },
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    const savedCatalog = async () => {
      const saved = await env.ASSETS.fetch(new Request("https://vimp.app/data/server-download-catalog.json"));
      return saved.ok ? saved.json() : null;
    };
    if (serverDownloadPath(url.pathname)) return serverDownload(req, stableCatalogFetch(env), savedCatalog);
    if (url.pathname === "/download/platforms.json") return platformOptions(req, stableCatalogFetch(env), savedCatalog);
    // Any address: the page checks it, as the launcher checks a vimp:// link.
    if (url.pathname.startsWith("/join/")) {
      if (req.method === "GET") ctx.waitUntil(count(env, "join").catch((e) => console.log("metrics: " + e)));
      return env.ASSETS.fetch(new Request(new URL("/join", url), req));
    }
    if (url.pathname === "/admin" || url.pathname.startsWith("/admin/")) {
      return admin(req, env, () => env.ASSETS.fetch(new Request(new URL("/admin-not-found", url), req)));
    }
    try {
      if (url.pathname === "/release.json") {
        return new Response(JSON.stringify(await releases(env, ctx)), {
          headers: { "content-type": "application/json; charset=utf-8", "cache-control": `public, max-age=${TTL}`, "access-control-allow-origin": "*" },
        });
      }
      if (url.pathname === "/download" || url.pathname === "/download/beta") {
        const d = await releases(env, ctx);
        const r = url.pathname === "/download/beta" ? d.beta || d.stable : d.stable;
        if (r && req.method === "GET") ctx.waitUntil(count(env, url.pathname === "/download/beta" ? "download_beta" : "download").catch((e) => console.log("metrics: " + e)));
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
