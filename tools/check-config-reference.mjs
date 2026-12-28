// Public export gate. Run on the reviewed generated data before a website PR.
// This is a schema/provenance hygiene check, not a replacement for private code review.
import { readFileSync } from "node:fs";
import { validateCatalog } from "../public/config.js";
const data=JSON.parse(readFileSync(new URL("../public/data/config-reference.json",import.meta.url),"utf8"));
const releases=validateCatalog(data);
for(const release of releases) {
  for(const entry of release.entries) {
    const text=Object.values(entry).join("\n");
    // Never export private source paths, local machine paths, key material or credential-like strings.
    if(/(?:https?:\/\/git\.vimp\.app\/|VI-MP-private|\/Users\/|\/home\/[\w-]+\/|[A-Z]:\\Users\\|-----BEGIN [A-Z ]*PRIVATE KEY-----|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk-[A-Za-z0-9_-]{20,})/i.test(text))throw new Error("Forbidden public export content at "+entry.key);
  }
  console.log(release.channel,release.version,release.entries.length,"public entries");
}
