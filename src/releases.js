// Which GitHub releases vimp.app offers: the newest stable one, and a beta only when it is newer than that.
// Shared by the Worker (src/worker.js) and the deploy's snapshot (tools/release-snapshot.mjs).

export function pickAsset(rel) {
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
    // The GPL asks for the code of each version next to its download.
    source: a.browser_download_url.startsWith("https://github.com/")
      ? a.browser_download_url.replace(/\/releases\/download\/.*/, `/tree/${rel.tag_name}`)
      : `https://updates.vimp.app/source/${rel.tag_name}`,
    date: rel.published_at,
  };
}

// GitHub's list (newest first) as { stable, beta }.
export function choose(list) {
  let stable = null, beta = null;
  for (const rel of list.filter((x) => !x.draft)) {
    const p = pickAsset(rel);
    if (!p) continue;
    if (!rel.prerelease && !stable) stable = p;
    if (rel.prerelease && !beta && !stable) beta = p;   // only a beta newer than the stable one
    if (stable) break;
  }
  return { stable, beta };
}

// Whether an answer names something to download (a stored one is used only then).
export const usable = (d) => !!(d && (d.stable || d.beta) && (d.stable || d.beta).url);

// What updates.vimp.app (updates/) offers, or null when it does not answer with a download.
export async function fromUpdates() {
  try {
    const r = await fetch("https://updates.vimp.app/release.json", { signal: AbortSignal.timeout(5000) });
    const out = r.ok ? await r.json() : null;
    return usable(out) ? out : null;
  } catch {
    return null;
  }
}

// GitHub's releases of `repo`. A token (optional) gets the account's own rate limit instead of the shared one.
export async function fromGitHub(repo, token) {
  const headers = { "user-agent": "vimp.app", accept: "application/vnd.github+json" };
  if (token) headers.authorization = `Bearer ${token}`;
  const r = await fetch(`https://api.github.com/repos/${repo}/releases?per_page=30`, { headers });
  if (!r.ok) throw new Error(`github ${r.status}`);
  const out = choose(await r.json());
  if (!usable(out)) throw new Error("github: no release with a Windows download");
  return out;
}
