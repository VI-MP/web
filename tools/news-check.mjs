// Checks public/news.json, the news the VI:MP launcher shows in its News tab (cli/src/news.rs in the main repo reads
// it; docs/NEWS.md there has the format). The launcher drops an item it cannot use without a word, so this says
// so here first: a broken file, or an item the launcher would leave out, stops the deploy.
// Run: node tools/news-check.mjs   (exits 1 when something is wrong). The deploy runs it.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const KINDS = ['info', 'release', 'event', 'maintenance'];
const LANGS = JSON.parse(readFileSync(join(root, 'public', 'locales', 'languages.json'), 'utf8')).map((l) => l.code);

const validId = (s) => typeof s === 'string' && /^[a-z0-9._-]{1,64}$/.test(s);
const validDate = (s) => typeof s === 'string' && /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(s);
// The same rule as news::safe_link: HTTPS on vimp.app or a subdomain, the VI-MP organization on GitHub, an invite
// on discord.gg or fluxer.gg.
export function safeLink(url) {
  if (typeof url !== 'string' || url.length > 300 || /[\s"'\\<>`^|@\u0000-\u001f]/.test(url)) return false;
  const m = /^https:\/\/([^/?#]*)(.*)$/i.exec(url);
  if (!m) return false;
  const host = m[1].toLowerCase(), path = m[2];
  if (host.includes(':') || host.includes('..') || host.startsWith('.')) return false;
  if (host === 'vimp.app') return true;
  if (host.endsWith('.vimp.app')) return host.split('.').every((p) => /^[a-z0-9-]+$/.test(p));
  if (host === 'github.com') return path.length > 7 && path.slice(0, 7).toLowerCase() === '/vi-mp/';
  if (host === 'discord.gg' || host === 'fluxer.gg') return path.length > 1;
  return false;
}

export function check(text) {
  const errors = [], notes = [];
  let doc;
  try { doc = JSON.parse(text); } catch (e) { return { errors: [`not JSON: ${e.message}`], notes }; }
  if (!doc || !Array.isArray(doc.news)) return { errors: ['there is no "news" list'], notes };
  if (doc.news.length > 20) errors.push(`${doc.news.length} items: the launcher shows the first 20 only`);
  const ids = new Set();
  doc.news.forEach((n, i) => {
    const at = `item ${i + 1}${n && n.id ? ` (${n.id})` : ''}`;
    if (!n || typeof n !== 'object') return errors.push(`${at}: not an object`);
    if (!validId(n.id)) errors.push(`${at}: "id" must be 1 to 64 of a-z 0-9 . _ -`);
    else if (ids.has(n.id)) errors.push(`${at}: the id is used twice (the launcher keeps the first)`);
    ids.add(n.id);
    if (!validDate(n.date)) errors.push(`${at}: "date" must be YYYY-MM-DD`);
    if (n.until != null && !validDate(n.until)) errors.push(`${at}: "until" must be YYYY-MM-DD`);
    if (n.until != null && validDate(n.date) && validDate(n.until) && n.until < n.date) errors.push(`${at}: "until" is before "date"`);
    if (n.kind != null && !KINDS.includes(n.kind)) errors.push(`${at}: "kind" must be one of ${KINDS.join(', ')}`);
    if (n.pinned != null && typeof n.pinned !== 'boolean') errors.push(`${at}: "pinned" must be true or false`);
    for (const [key, max, required] of [['title', 120, true], ['text', 1000, false]]) {
      const v = n[key];
      if (v == null) { if (required) errors.push(`${at}: it has no "${key}"`); continue; }
      const map = typeof v === 'string' ? { en: v } : v;
      if (typeof map !== 'object' || Array.isArray(map)) { errors.push(`${at}: "${key}" must be a text or { "<language>": text }`); continue; }
      if (!('en' in map)) errors.push(`${at}: "${key}" has no English ("en"), which every language falls back to`);
      for (const [lang, s] of Object.entries(map)) {
        if (!/^[A-Za-z][A-Za-z-]{1,9}$/.test(lang)) errors.push(`${at}: "${key}" has a bad language code "${lang}"`);
        if (typeof s !== 'string' || !s.trim()) errors.push(`${at}: "${key}" in ${lang} is empty`);
        else if ([...s].length > max) errors.push(`${at}: "${key}" in ${lang} is longer than ${max} characters (it would be cut)`);
        else if (key === 'title' && /\n/.test(s)) errors.push(`${at}: the title in ${lang} has a line break`);
      }
      const missing = LANGS.filter((l) => !(l in map));
      if (missing.length) notes.push(`${at}: "${key}" shows in English for ${missing.join(', ')}`);
    }
    if (n.link != null && !safeLink(n.link)) errors.push(`${at}: the launcher does not open "${n.link}" (https on vimp.app, github.com/VI-MP, discord.gg or fluxer.gg only)`);
  });
  return { errors, notes };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const { errors, notes } = check(readFileSync(join(root, 'public', 'news.json'), 'utf8'));
  console.log('public/news.json');
  for (const n of notes) console.log(`  · ${n}`);
  for (const e of errors) console.log(`  ✕ ${e}`);
  console.log(errors.length ? `${errors.length} problem(s)` : 'OK');
  process.exit(errors.length ? 1 : 0);
}
