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

export const publicCatalogFetch = (url, options) => globalThis.fetch(url, options);

// Prefer the account-local service binding, limited to the exact public stable route.
export function stableCatalogFetch(env) {
  return env.UPDATES ? (url, options) => env.UPDATES.fetch(new Request(url, options)) : publicCatalogFetch;
}

export async function serverDownload(req, fetcher = publicCatalogFetch) {
  const path = new URL(req.url).pathname;
  const target = path.startsWith(ROUTE) ? path.slice(ROUTE.length) : "";
  if (!Object.hasOwn(suffixes, target) && target !== "checksums" && target !== "signature")
    return new Response("Unknown server download.", { status: 404 });
  if (req.method !== "GET" && req.method !== "HEAD")
    return new Response("Method not allowed.", { status: 405, headers: { Allow: "GET, HEAD" } });
  try {
    const r = await fetcher(ORIGIN + "/v1/latest/stable", { signal: AbortSignal.timeout(15000), redirect: "error" });
    const location = r.ok ? selectServerDownload(await r.json(), target) : null;
    if (!location) console.warn("server download catalog unavailable:", r.status);
    if (location) return new Response(null, { status: 302, headers: { location, "cache-control": "no-store" } });
  } catch (e) { console.warn("server download catalog request failed:", e?.name || "Error"); }
  return new Response("Official Stable server download is temporarily unavailable. Please try again shortly.", { status: 503, headers: { "cache-control": "no-store", "retry-after": "60" } });
}
