// VI:MP's own metrics: the private page vimp.app/admin and what feeds it. The D1 database bound as METRICS is shared
// with the masterlist (VI-MP/masterlist src/metrics.js), which writes the server samples and the launchers seen. This
// Worker adds:
//   - daily counters of /download, /download/beta and /join/<server> (table `daily`);
//   - every hour, the total of GitHub release downloads (table `gh_downloads`), so the page can say "+343 in 24 h".
// Without METRICS none of this runs and the site works as before. /admin answers only behind Cloudflare Access
// (ACCESS_TEAM and ACCESS_AUD): without them, or without a valid Access token, it is a plain 404.
// The website's traffic comes from Cloudflare's own analytics when CF_ANALYTICS_TOKEN and CF_ZONE_ID are set
// (secrets, never in this repo); without them the page leaves that card out.

import page from "./admin.html";

export const SCHEMA = [
  "CREATE TABLE IF NOT EXISTS server_samples (ts INTEGER NOT NULL, server TEXT NOT NULL, players INTEGER NOT NULL, max_players INTEGER, version TEXT, verified INTEGER NOT NULL)",
  "CREATE UNIQUE INDEX IF NOT EXISTS server_samples_ts ON server_samples (ts, server)",
  "CREATE TABLE IF NOT EXISTS launcher_seen (day TEXT NOT NULL, h TEXT NOT NULL, version TEXT, PRIMARY KEY (day, h)) WITHOUT ROWID",
  "CREATE TABLE IF NOT EXISTS daily (day TEXT NOT NULL, name TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (day, name)) WITHOUT ROWID",
  "CREATE TABLE IF NOT EXISTS gh_downloads (ts INTEGER PRIMARY KEY, n INTEGER NOT NULL, bytes INTEGER NOT NULL)",
];

const DAY = 86400;
const GH_KEEP_DAYS = 400;
const MASTERLIST = "https://masterlist.vimp.app/servers?all=1";

export const day = (ms) => new Date(ms).toISOString().slice(0, 10);

let ready = null;
function schema(db) {
  if (!ready) ready = db.batch(SCHEMA.map((s) => db.prepare(s))).catch((e) => { ready = null; throw e; });
  return ready;
}

// One more of `name` today. Called in waitUntil: a download or a Join link never waits for it.
export async function count(env, name) {
  const db = env.METRICS;
  if (!db) return;
  await schema(db);
  await db.prepare("INSERT INTO daily (day, name, n) VALUES (?, ?, 1) ON CONFLICT (day, name) DO UPDATE SET n = n + 1").bind(day(Date.now()), name).run();
}

// Every release of the repo (GitHub's newest first), up to 300.
async function allReleases(env) {
  const headers = { "user-agent": "vimp.app", accept: "application/vnd.github+json" };
  if (env.GITHUB_TOKEN) headers.authorization = `Bearer ${env.GITHUB_TOKEN}`;
  const out = [];
  for (let p = 1; p <= 3; p++) {
    const r = await fetch(`https://api.github.com/repos/${env.RELEASES_REPO}/releases?per_page=100&page=${p}`, { headers });
    if (!r.ok) throw new Error(`github ${r.status}`);
    const list = await r.json();
    out.push(...list);
    if (list.length < 100) break;
  }
  return out.filter((x) => !x.draft);
}

// What counts as a download: every file of a release except the checksums.
const counted = (a) => !/^SHA256SUMS/i.test(a.name);

export function downloadTotals(releases) {
  let n = 0, bytes = 0;
  const rows = releases.map((rel) => {
    let rn = 0;
    for (const a of (rel.assets || []).filter(counted)) { rn += a.download_count; bytes += a.download_count * a.size; }
    n += rn;
    return { tag: rel.tag_name, prerelease: rel.prerelease, date: rel.published_at, n: rn };
  });
  return { n, bytes, rows };
}

// The cron (wrangler.toml): this hour's download total.
export async function scheduled(env, now) {
  const db = env.METRICS;
  if (!db) return;
  await schema(db);
  const t = downloadTotals(await allReleases(env));
  const ts = Math.floor(now / 1000 / 3600) * 3600;
  await db.batch([
    db.prepare("INSERT OR REPLACE INTO gh_downloads (ts, n, bytes) VALUES (?, ?, ?)").bind(ts, t.n, t.bytes),
    db.prepare("DELETE FROM gh_downloads WHERE ts < ?").bind(ts - GH_KEEP_DAYS * DAY),
  ]);
}

// ---- Cloudflare Access -------------------------------------------------------------------------------------------

const b64url = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(s.length / 4) * 4, "=")), (c) => c.charCodeAt(0));
let certs = null, certsAt = 0;

// The Access token Cloudflare puts on every request it let through: signed by the team's keys, for this application.
export async function accessOk(req, env, now = Date.now()) {
  if (!env.ACCESS_TEAM || !env.ACCESS_AUD) return false;
  const jwt = req.headers.get("cf-access-jwt-assertion");
  if (!jwt) return false;
  const parts = jwt.split(".");
  if (parts.length !== 3) return false;
  let head, claims;
  try {
    head = JSON.parse(new TextDecoder().decode(b64url(parts[0])));
    claims = JSON.parse(new TextDecoder().decode(b64url(parts[1])));
  } catch { return false; }
  if (head.alg !== "RS256") return false;
  const team = env.ACCESS_TEAM.includes(".") ? env.ACCESS_TEAM : `${env.ACCESS_TEAM}.cloudflareaccess.com`;
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!aud.includes(env.ACCESS_AUD) || claims.iss !== `https://${team}` || !(claims.exp * 1000 > now)) return false;
  if (!certs || now - certsAt > 3600000) {
    const r = await fetch(`https://${team}/cdn-cgi/access/certs`);
    if (!r.ok) return false;
    certs = (await r.json()).keys || [];
    certsAt = now;
  }
  const jwk = certs.find((k) => k.kid === head.kid);
  if (!jwk) return false;
  const key = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  return crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, b64url(parts[2]), new TextEncoder().encode(parts[0] + "." + parts[1]));
}

// ---- The page's numbers ------------------------------------------------------------------------------------------

async function webTraffic(env, now) {
  if (!env.CF_ANALYTICS_TOKEN || !env.CF_ZONE_ID) return null;
  const query = `query($zone: String!, $since: Date!) { viewer { zones(filter: {zoneTag: $zone}) {
    httpRequests1dGroups(limit: 31, orderBy: [date_ASC], filter: {date_geq: $since}) {
      dimensions { date } sum { requests pageViews bytes } uniq { uniques } } } } }`;
  const r = await fetch("https://api.cloudflare.com/client/v4/graphql", {
    method: "POST",
    headers: { authorization: `Bearer ${env.CF_ANALYTICS_TOKEN}`, "content-type": "application/json" },
    body: JSON.stringify({ query, variables: { zone: env.CF_ZONE_ID, since: day(now - 30 * DAY * 1000) } }),
  });
  if (!r.ok) return { error: `cloudflare ${r.status}` };
  const j = await r.json();
  if (j.errors && j.errors.length) return { error: j.errors[0].message };
  const g = (((j.data || {}).viewer || {}).zones || [])[0];
  return { days: ((g && g.httpRequests1dGroups) || []).map((x) => ({ day: x.dimensions.date, requests: x.sum.requests, pageViews: x.sum.pageViews, bytes: x.sum.bytes, uniques: x.uniq.uniques })) };
}

// The download total as it was `secs` ago (the newest hourly total at or before then).
async function ghAt(db, ts) {
  return db.prepare("SELECT ts, n, bytes FROM gh_downloads WHERE ts <= ? ORDER BY ts DESC LIMIT 1").bind(ts).first();
}

export async function stats(env, now = Date.now()) {
  const db = env.METRICS;
  const nowS = Math.floor(now / 1000);
  const today = day(now);
  const out = { at: new Date(now).toISOString(), metrics: !!db };

  const [rels, live, web] = await Promise.all([
    allReleases(env).catch((e) => ({ error: String(e.message || e) })),
    fetch(MASTERLIST, { headers: { "user-agent": "vimp.app" } }).then((r) => r.json()).catch(() => null),
    webTraffic(env, now).catch((e) => ({ error: String(e.message || e) })),
  ]);

  // Downloads: GitHub's counters now, and what they were 24 h and 7 days ago.
  if (rels.error) out.downloads = { error: rels.error };
  else {
    const t = downloadTotals(rels);
    out.downloads = { total: t.n, bytes: t.bytes, releases: t.rows.slice(0, 15) };
    if (db) {
      await schema(db);
      const [d1, d7] = await Promise.all([ghAt(db, nowS - DAY), ghAt(db, nowS - 7 * DAY)]);
      out.downloads.since24h = d1 ? t.n - d1.n : null;
      out.downloads.since7d = d7 ? t.n - d7.n : null;
      out.downloads.history = (await db.prepare("SELECT ts, n FROM gh_downloads WHERE ts >= ? ORDER BY ts").bind(nowS - 30 * DAY).all()).results;
    }
  }

  // Servers and players right now, from the list itself.
  if (live && Array.isArray(live.servers)) {
    const listed = live.servers.filter((s) => s.verified);
    out.live = {
      players: listed.reduce((a, s) => a + (s.players | 0), 0),
      servers: listed.length,
      serversWithPlayers: listed.filter((s) => s.players > 0).length,
      unverified: live.servers.length - listed.length,
      top: listed.slice().sort((a, b) => b.players - a.players).slice(0, 8).map((s) => ({ name: s.name, players: s.players, max: s.max_players, version: s.version, official: s.official })),
    };
  }

  if (db) {
    await schema(db);
    const q = (sql, ...a) => db.prepare(sql).bind(...a);
    const sums = `SELECT ts, SUM(players) AS p, SUM(server != '' AND verified) AS s FROM server_samples WHERE ts >= ? AND (verified OR server = '') GROUP BY ts`;
    const [series, peak24, peak7, active7, countersRes, todayL, versions] = await db.batch([
      // Players and servers online, the highest of each hour, the last 7 days.
      q(`SELECT (ts / 3600) * 3600 AS h, MAX(p) AS players, MAX(s) AS servers FROM (${sums}) GROUP BY h ORDER BY h`, nowS - 7 * DAY),
      q(`SELECT MAX(p) AS players, MAX(s) AS servers FROM (${sums})`, nowS - DAY),
      q(`SELECT MAX(p) AS players FROM (${sums})`, nowS - 7 * DAY),
      // Servers that had at least one player in the last 7 days.
      q("SELECT COUNT(DISTINCT server) AS n FROM server_samples WHERE ts >= ? AND verified AND players > 0", nowS - 7 * DAY),
      q("SELECT day, name, n FROM daily WHERE day >= ? ORDER BY day", day(now - 30 * DAY * 1000)),
      q("SELECT COUNT(*) AS n FROM launcher_seen WHERE day = ?", today),
      q("SELECT version, COUNT(*) AS n FROM launcher_seen WHERE day = ? GROUP BY version ORDER BY n DESC", today),
    ]);
    const first = (r) => r.results[0] || {};
    out.players = {
      peak24h: first(peak24).players ?? null,
      peakServers24h: first(peak24).servers ?? null,
      peak7d: first(peak7).players ?? null,
      activeServers7d: first(active7).n ?? 0,
      series: series.results,
    };
    const byDay = {};
    for (const r of countersRes.results) (byDay[r.day] = byDay[r.day] || {})[r.name] = r.n;
    out.daily = byDay;
    // The total of a counter over the last `days` UTC days, today included.
    const sum = (name, days) => { let n = 0; for (let i = 0; i < days; i++) n += ((byDay[day(now - i * DAY * 1000)] || {})[name] || 0); return n; };
    const done = Object.keys(byDay).filter((d) => d < today && byDay[d].launchers != null).sort().slice(-7);
    const yesterday = day(now - DAY * 1000);
    out.launchers = {
      today: first(todayL).n || 0,
      yesterday: byDay[yesterday] && byDay[yesterday].launchers != null ? byDay[yesterday].launchers : null,
      avg7d: done.length ? Math.round(done.reduce((a, d) => a + byDay[d].launchers, 0) / done.length) : null,
      versionsToday: versions.results,
    };
    out.site = {
      downloadToday: sum("download", 1) + sum("download_beta", 1),
      download7d: sum("download", 7) + sum("download_beta", 7),
      downloadBeta7d: sum("download_beta", 7),
      joinToday: sum("join", 1),
      join7d: sum("join", 7),
    };
  }
  if (web) out.web = web;
  return out;
}

const NO_STORE = { "cache-control": "no-store", "x-robots-tag": "noindex", "referrer-policy": "no-referrer" };

// /admin (the page) and /admin/stats.json (its numbers). Anyone Access did not let through gets the site's 404.
export async function admin(req, env, notFound) {
  if (!(await accessOk(req, env).catch(() => false))) return notFound();
  const url = new URL(req.url);
  if (url.pathname === "/admin" || url.pathname === "/admin/") {
    return new Response(page, { headers: { ...NO_STORE, "content-type": "text/html; charset=utf-8", "content-security-policy": "default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; img-src 'self' data:" } });
  }
  if (url.pathname === "/admin/stats.json") {
    return new Response(JSON.stringify(await stats(env)), { headers: { ...NO_STORE, "content-type": "application/json; charset=utf-8" } });
  }
  return notFound();
}
