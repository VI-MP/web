// Take a validated, complete snapshot from the official update service, never GitHub.
import { writeFileSync } from "node:fs";
import { completeCatalog, serverDownloadTargets, selectServerDownload, availableClients } from "../src/server-downloads.js";
let text = "";
for await (const chunk of process.stdin) text += chunk;
const release = JSON.parse(text);
if (!completeCatalog(release)) throw new Error("Incomplete or invalid stable catalog");
const urls = new Set([...serverDownloadTargets.map(target => selectServerDownload(release, target)), ...Object.values(availableClients(release)).map(a=>a.url)]);
const output = { tag_name: release.tag_name, prerelease: false, published_at: release.published_at, assets: release.assets.filter(a => urls.has(a.browser_download_url)).map(({name,size,digest,browser_download_url})=>({name,size,digest,browser_download_url})) };
writeFileSync(new URL("../public/data/server-download-catalog.json", import.meta.url), JSON.stringify(output,null,2)+"\n");
console.log("Validated dedicated-server catalog:",release.tag_name);
