// Checks vimp.app's translations (public/locales/*.json) against English (en.json, the source):
//   - every key the page asks for (t('...'), tn, data-i18n*) is in en.json
//   - a translation has no key en.json lacks, is not empty, and keeps every {placeholder} and HTML tag
//     (attributes included: links must keep their href)
//   - how much of each language is done (what is missing shows in English)
// Run: node tools/i18n-check.mjs   (exits 1 when something is wrong). The deploy runs it first.
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dir = join(root, 'public', 'locales');
const read = (f) => JSON.parse(readFileSync(join(dir, f), 'utf8'));
const en = read('en.json');
const languages = read('languages.json');
let bad = 0;
const fail = (m) => { bad += 1; console.log(`  ✕ ${m}`); };

const page = readFileSync(join(root, 'public', 'index.html'), 'utf8');
console.log('en.json');
const used = new Set();
for (const m of page.matchAll(/\b(?:t|tn)\(\s*"([a-z0-9_.-]+)"\s*[,)]/g)) used.add(m[1]);
for (const m of page.matchAll(/data-i18n(?:-html|-content|-aria-label)?="([a-z0-9_.-]+)"/g)) used.add(m[1]);
for (const k of used) if (!(k in en) && !(`${k}.other` in en)) fail(`the page asks for "${k}", which en.json does not have`);

const plural = (k) => k.replace(/\.(zero|one|two|few|many|other)$/, '');
const marks = (s, k) => [...String(s).matchAll(/\{\w+\}|<[^>]+>/g)].map((m) => m[0])
  .filter((m) => !(m === '{n}' && /\.(zero|one|two)$/.test(k))).sort().join(' ');
const files = readdirSync(dir).filter((f) => f.endsWith('.json') && f !== 'languages.json' && f !== 'en.json');
for (const l of languages) if (l.code !== 'en' && !files.includes(`${l.code}.json`)) fail(`languages.json lists ${l.code}, but there is no ${l.code}.json`);
for (const f of files) {
  const code = f.slice(0, -5);
  console.log(f);
  if (!languages.some((l) => l.code === code)) fail(`not in languages.json: add { "code": "${code}", "name": "<its own name>" }`);
  let tr;
  try { tr = read(f); } catch (e) { fail(`not valid JSON: ${e.message}`); continue; }
  for (const [k, v] of Object.entries(tr)) {
    const base = plural(k), src = en[k] ?? en[`${base}.other`];
    if (src == null) { fail(`"${k}" is not in en.json (renamed or removed?)`); continue; }
    if (typeof v !== 'string' || !v.trim()) { fail(`"${k}" is empty`); continue; }
    if (marks(v, k) !== marks(src, k)) fail(`"${k}" must keep ${marks(src, k) || 'no {placeholders} or tags'}; it has ${marks(v, k) || 'none'}`);
  }
  const done = Object.keys(en).filter((k) => k in tr).length;
  console.log(`  ${Math.round((100 * done) / Object.keys(en).length)}% translated (${done} of ${Object.keys(en).length})`);
}
if (bad) { console.log(`\n${bad} problem${bad === 1 ? '' : 's'}`); process.exit(1); }
console.log('\nOK');
