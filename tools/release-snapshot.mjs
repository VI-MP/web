// Takes vimp.app's release answer at deploy time into public/data/release.json, which the Worker serves in its
// place when GitHub does not answer (src/worker.js, releases()). The deploy runs it with the workflow's own token,
// so it does not share Cloudflare's rate limit. When GitHub fails here too, the deploy goes on without the file.
// Run: node tools/release-snapshot.mjs   (GITHUB_TOKEN optional)
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { fromGitHub } from '../src/releases.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const repo = /RELEASES_REPO\s*=\s*"([^"]+)"/.exec(readFileSync(join(root, 'wrangler.toml'), 'utf8'))?.[1];
if (!repo) { console.log('release-snapshot: no RELEASES_REPO in wrangler.toml'); process.exit(1); }
try {
  const out = await fromGitHub(repo, process.env.GITHUB_TOKEN);
  mkdirSync(join(root, 'public', 'data'), { recursive: true });
  writeFileSync(join(root, 'public', 'data', 'release.json'), JSON.stringify(out) + '\n');
  console.log(`release-snapshot: stable ${out.stable?.version ?? '-'}, beta ${out.beta?.version ?? '-'} (${repo})`);
} catch (e) {
  console.log(`release-snapshot: ${e.message}; deploying without public/data/release.json`);
}
