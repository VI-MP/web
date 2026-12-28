// Dedicated server downloads are selected from the official Stable catalogue only.
const ORIGIN = "https://updates.vimp.app";
const ROUTE = "/download/server/";
const suffixes = Object.freeze({
  win64: "win64.zip",
  "linux-x64": "linux-x64.tar.gz",
  "linux-arm64": "linux-arm64.tar.gz",
});
export const serverDownloadPath = (path) => path === "/download/server" || path.startsWith(ROUTE);

export function selectServerDownload(catalog, target) {
  const tag = catalog?.tag_name;
  if (catalog?.prerelease !== false || typeof tag !== "string" || !/^v(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/.test(tag) || !Array.isArray(catalog.assets)) return null;
  let name;
  if (Object.hasOwn(suffixes, target)) name = `VI-MP-server-${tag}-${suffixes[target]}`;
  else if (target === "checksums") name = "SHA256SUMS.txt";
  else if (target === "signature") name = "SHA256SUMS.txt.sig";
  else return null;
  const matches = catalog.assets.filter(a => a?.name === name);
  if (matches.length !== 1) return null;
  const a = matches[0];
  const canonical = `${ORIGIN}/download/${tag}/${name}`;
  if (a.browser_download_url !== canonical || !Number.isSafeInteger(a.size) || a.size <= 0 || !/^sha256:[a-f0-9]{64}$/.test(a.digest || "")) return null;
  return canonical;
}

// Call the public catalog using the runtime's actual global receiver. The service
// binding is a direct request for this same public resource, not a proxy for callers.
export async function publicCatalogFetch(url, options) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 12000);
  try { return await globalThis.fetch(url, { ...options, signal: ctl.signal }); }
  finally { clearTimeout(timer); }
}
export function stableCatalogFetch(env) {
  return async (url, options) => {
    if (env.UPDATES) {
      try {
        const r = await env.UPDATES.fetch(url, { method: "GET", headers: { accept: "application/json" }, redirect: "manual" });
        if (r.ok) return r;
      } catch { /* Try the public endpoint. */ }
    }
    return publicCatalogFetch(url, options);
  };
}
export const serverDownloadTargets = Object.freeze([...Object.keys(suffixes), "checksums", "signature"]);
export function completeCatalog(catalog) {
  return serverDownloadTargets.every(target => selectServerDownload(catalog, target));
}
// Client and server are distinct: only an exact official launcher/client archive
// can advertise Linux, never a similarly named dedicated server or runtime.
export function availableClients(catalog) {
  const tag = catalog?.tag_name;
  if (catalog?.prerelease !== false || typeof tag !== "string" || !/^v(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/.test(tag) || !Array.isArray(catalog.assets)) return {};
  const choices = {
    macos: [ [`VI-MP-Launcher-${tag}-macos-universal.zip`,false], [`VI-MP-Launcher-${tag}-macos-universal-preview.zip`,true] ],
    "linux-x64": [ [`VI-MP-${tag}-linux-x64.tar.gz`,false], [`VI-MP-${tag}-linux-x64.zip`,false], [`VI-MP-Launcher-${tag}-linux-x64.tar.gz`,false], [`VI-MP-Launcher-${tag}-linux-x64-preview.tar.gz`,true] ],
    "linux-arm64": [ [`VI-MP-${tag}-linux-arm64.tar.gz`,false], [`VI-MP-${tag}-linux-arm64.zip`,false], [`VI-MP-Launcher-${tag}-linux-arm64.tar.gz`,false], [`VI-MP-Launcher-${tag}-linux-arm64-preview.tar.gz`,true] ],
  };
  const out = {};
  for (const [platform, names] of Object.entries(choices)) {
    for (const [name, preview] of names) {
      const found = catalog.assets.filter(a => a?.name === name);
      if (found.length !== 1) continue;
      const a = found[0], url = `${ORIGIN}/download/${tag}/${name}`;
      if (a.browser_download_url !== url || !Number.isSafeInteger(a.size) || a.size <= 0 || !/^sha256:[a-f0-9]{64}$/.test(a.digest || "")) continue;
      out[platform] = { url, file: name, size: a.size, version: tag, preview };
      break;
    }
  }
  return out;
}
export async function platformOptions(req, fetcher = publicCatalogFetch, fallback) {
  if (req.method !== "GET" && req.method !== "HEAD") return new Response("Method not allowed.", {status:405,headers:{Allow:"GET, HEAD"}});
  const response = (data, source) => new Response(req.method === "HEAD" ? null : JSON.stringify({ platforms: availableClients(data) }), {headers:{"content-type":"application/json; charset=utf-8","cache-control":source === "live" ? "public, max-age=60" : "no-store","x-vimp-catalog-source":source}});
  try {
    const r = await fetcher(ORIGIN+"/v1/latest/stable", {method:"GET",headers:{accept:"application/json"},redirect:"error"});
    if (r.ok) { const data = await r.json(); if (completeCatalog(data)) return response(data,"live"); }
  } catch { /* validated deploy snapshot is the fallback */ }
  try { const data = fallback ? await fallback() : null; if (completeCatalog(data)) return response(data,"snapshot"); } catch {}
  return new Response(JSON.stringify({platforms:{}}),{status:503,headers:{"content-type":"application/json","cache-control":"no-store"}});
}

function result(location, source, failure) {
  const headers = { location, "cache-control": "no-store", "x-vimp-catalog-source": source };
  if (failure) headers["x-vimp-catalog-status"] = failure;
  return new Response(null, { status: 302, headers });
}
export async function serverDownload(req, fetcher = publicCatalogFetch, fallback) {
  const path = new URL(req.url).pathname;
  const target = path.startsWith(ROUTE) ? path.slice(ROUTE.length) : "";
  if (!serverDownloadTargets.includes(target)) return new Response("Unknown server download.", { status: 404 });
  if (req.method !== "GET" && req.method !== "HEAD")
    return new Response("Method not allowed.", { status: 405, headers: { Allow: "GET, HEAD" } });
  let failure = "unavailable";
  try {
    const r = await fetcher(ORIGIN + "/v1/latest/stable", { method: "GET", headers: { accept: "application/json" }, redirect: "error" });
    if (r.ok) {
      const data = await r.json();
      const location = selectServerDownload(data, target);
      if (location) return result(location, "live");
      // A malformed or partial catalogue is not eligible to publish a download.
      failure = "invalid-catalog";
    } else failure = "http-" + r.status;
  } catch (e) { failure = e?.name === "TypeError" ? "request-type-error" : e?.name === "AbortError" ? "timeout" : "request-error"; }
  // The build takes a complete, public, validated catalogue; use it only when
  // the live lookup fails. It contains official immutable versioned artefacts.
  if (fallback) {
    try {
      const saved = await fallback();
      if (completeCatalog(saved)) return result(selectServerDownload(saved, target), "snapshot", failure);
    } catch { /* Never substitute an unverified URL. */ }
  }
  return new Response("Official Stable server download is temporarily unavailable. Please try again shortly.", { status: 503, headers: { "cache-control": "no-store", "retry-after": "60", "x-vimp-catalog-status": failure } });
}
