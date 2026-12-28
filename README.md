# vimp.app

The VI:MP website: static files in `public/`, served by the Cloudflare Worker `vimp-web` on `vimp.app`.
`src/worker.js` only answers `/release.json`, `/download` and `/download/beta` from the latest release, which
[updates.vimp.app](updates/README.md) says (GitHub when it does not answer: `RELEASES_REPO` in `wrangler.toml`), and `/join/<server>` (below).

When GitHub does not answer the Worker (its limit for requests without a token is per IP, and Cloudflare's IPs
are shared), the last good answer stands in: the data centre's own copy, else `public/data/release.json`, which the
deploy takes with the workflow's token (`tools/release-snapshot.mjs`, not in git). GitHub is then asked again two
minutes later. An optional `GITHUB_TOKEN` secret on the Worker (a read-only token, set in Cloudflare, never in this
repo) gives its requests their own limit.

- Edit `public/index.html`. A push to `main` publishes it (`.github/workflows/deploy.yml`), in about a minute.
- The public server list on the page comes live from [masterlist.vimp.app](https://github.com/VI-MP/masterlist),
  and so do the three numbers over it (servers, playing, online), the same ones the launcher shows.
- Try it locally with `npx wrangler dev` (http://localhost:8787).
- Server binaries: `/host#server-downloads` links to `/download/server/{win64,linux-x64,linux-arm64,checksums,signature}`.
  They resolve the official Stable catalogue at updates.vimp.app, validate exact canonical origin/tag/filename and digest format, and fall back only to the complete, validated official catalogue refreshed on each site deploy. No GitHub fallback.
  Run `node --test test/*.test.mjs`. Website deployments do not deploy the separate release worker; that requires explicit manual opt-in.

The Discord, Fluxer and GitHub links also appear in the launcher's footer (`launcher/app.js` in the main repo): if an
invite changes, update both places.

## Languages

The home page speaks English, Español, Português (Brasil), Français and Deutsch: the visitor's browser language,
or the one picked at the top right (`?lang=es` forces one). The texts live in `public/locales/`: `en.json` is the
source, one `<code>.json` per language, and `languages.json` lists them. A text a language lacks shows in English.

- **Add a language:** copy `en.json` to `public/locales/<code>.json`, translate it, add
  `{ "code": "<code>", "name": "<its own name>" }` to `languages.json`, run `node tools/i18n-check.mjs`.
- **Keep** every `{placeholder}` and HTML tag exactly (a link keeps its `href`); names, commands and file names
  stay as they are. Use the same words the launcher uses in that language (its `launcher/locales/` in the main
  repo), so "Host server" or "Direct connect" on the page match the buttons players see.
- **New text on the page:** give its element `data-i18n="key"` (or `data-i18n-html` when it holds tags) and add
  the key to `en.json`; text made in the script goes through `t("key")`.
- The deploy runs the check first, so a broken translation never goes live.

The launcher's own guide is [docs/TRANSLATING.md](https://github.com/VI-MP/VI-MP/blob/develop/docs/TRANSLATING.md).
The hosting guide (`/host`, `public/host.html`) is still English only.

## News (the launcher's News tab)

`public/news.json` is what the VI:MP launcher shows in its News tab, at vimp.app/news.json: releases, events and
maintenance. The launcher asks for it when it opens and every half hour, and counts what the player has not read yet
on the tab. A `pinned` item also shows above the server list until it is read or closed. Players can turn the news
off in Settings > Updates.

```json
{
  "format": 1,
  "news": [
    {
      "id": "maintenance-2026-12-20",
      "date": "2026-12-15",
      "until": "2026-12-20",
      "kind": "maintenance",
      "pinned": true,
      "title": { "en": "Official servers down on Saturday", "es": "Servidores oficiales caídos el sábado" },
      "text": { "en": "From 10:00 to 12:00 UTC.\nYour progress is kept.", "es": "De 10:00 a 12:00 UTC.\nTu progreso se mantiene." },
      "link": "https://vimp.app/#comunidad"
    }
  ]
}
```

- **Newest first**, 20 at most. `id`: a-z, 0-9, `.`, `_`, `-`, never reused (the launcher remembers read items by
  it). `date` (and `until`, after which it is hidden) as YYYY-MM-DD.
- `kind`: `info`, `release`, `event` or `maintenance` (its tag and colour). `pinned`: true for what every player
  should see at once (maintenance, an event today); keep it rare.
- `title` (120 characters, one line) and `text` (1000, `\n` for a new line) as `{ "<language>": text }` with the
  codes of `public/locales/languages.json`; English (`en`) is required, and a language without its own shows it.
  Plain text only: no HTML, no Markdown, no pictures.
- `link` (optional, "Read more"): HTTPS on vimp.app or a subdomain, `github.com/VI-MP/...`, `discord.gg` or
  `fluxer.gg` only. The launcher refuses any other address.
- The deploy runs `node tools/news-check.mjs` first, so a broken file never goes live. The launcher's side is
  `cli/src/news.rs` in the main repo, and docs/NEWS.md there.

## Join links (/join/<server>)

`vimp.app/join/<host>:<port>` is where the Join button of a player's Discord presence leads (the launcher's
`cli/src/discord.rs` in VI-MP/VI-MP). The Worker answers every `/join/...` with `public/join.html`, which checks the
address as the launcher checks a link, opens `vimp://connect/<host>:<port>` once, and offers it again as a button
next to the download. A server in the masterlist shows its name and players. The page has its own texts in the
five languages; `public/discord-icon.png` is the picture beside the presence.

## The hosting guide (/host)

`public/host.html` is the page around the guide (head, menu, title, buttons, footer); the guide itself comes from
the main repo's [docs/HOSTING.md](https://github.com/VI-MP/VI-MP/blob/develop/docs/HOSTING.md). Every deploy
(each push to `main`, once a day at 06:17 UTC, and Actions > Deploy > Run workflow) runs `tools/build-host.py`
first, which puts the current guide into the page. So a change to the guide reaches vimp.app/host within a day,
or at once with Run workflow; edit the guide there, not here.

To see it locally: `pip install markdown`, then `python3 tools/build-host.py` (or
`python3 tools/build-host.py path/to/HOSTING.md` for a copy of yours) and `npx wrangler dev`.

## The sync status (/status, also /sync)

`public/status.html` is built from `data/SYNC-STATUS.md`, a copy of the main repo's `docs/SYNC-STATUS.md`. The main repo
is private, so nothing copies it by itself: when a row moves there, copy the file here and push. Every deploy runs
`tools/build-status.py`, which writes the summary and the tables from it. `vimp.app/sync` leads to the page too
(`public/_redirects`). Locally: `python3 tools/build-status.py [path/to/SYNC-STATUS.md]`.

## Search engines and link previews

- `public/robots.txt` lets everything be crawled and points to `public/sitemap.xml`, the list of pages to index.
  A new page goes into the sitemap. Cloudflare adds its own content-signal comments above our robots.txt.
- Every indexable page has in its `<head>` a canonical link (`https://vimp.app/<page>`, without `.html`), the icons
  (`favicon.ico`, `icon.png`) and Open Graph / Twitter tags with `og.png` (1280×720) for previews in Discord and
  elsewhere; keep `og:title` and `og:description` the same as the page's title and description. `/docs` takes its
  head from the template in `tools/build-docs.py`, so change it there.
- The home page also carries JSON-LD (`WebSite`, `Organization`, `SoftwareApplication`). `/join/...` stays `noindex`.

## The header and footer (every page)

Every page has the same header (logo, the menu Play / Host / Develop / Community, the language) and footer, so the
site reads as one. Their HTML lives once in `tools/site-chrome.py` (the `MENU` list), which writes it into each page
between `<!-- site-head -->` and `<!-- site-foot -->`; their look is `public/site.css` and their behaviour
`public/site.js`. Do not edit the copies in the pages: change `tools/site-chrome.py` and run
`python3 tools/site-chrome.py` (the deploy runs it too). A new menu item needs `nav.<key>` and `nav.<key>.d` in
`public/locales/*.json`; a new page goes into `PAGES` there. The menu's texts are translated on every page (the
selector at the top right), the pages' own texts only where the page has them.

resources.vimp.app (VI-MP/resources) has the same header and footer, with links back here:
`python3 tools/site-chrome.py --print resources --base https://vimp.app` prints them.

An address with no page answers `public/404.html` with a 404 status (`not_found_handling` in `wrangler.toml`).

## Metrics (vimp.app/admin)

A private page with VI:MP's own numbers: downloads (total, last 24 h and 7 days, by release, and through
vimp.app/download), launchers open each day and their versions, players online now and the peaks, servers, Join
links, and the site's traffic. It is `src/metrics.js` and `src/admin.html`; `/admin/stats.json` is its data.

Where the numbers come from:

- **Downloads:** GitHub's counters of every file of every release (checksums left out). The hourly cron in
  `wrangler.toml` keeps the total, so the page can say how many came in the last 24 h and 7 days.
- **vimp.app/download and /join/<server>:** counted by day by this Worker.
- **Players, servers, launchers:** written by the masterlist (VI-MP/masterlist, its README says how). Players and
  servers online now come live from masterlist.vimp.app.
- **Site traffic:** Cloudflare's own analytics of the zone, read with a token.

All of it lives in the D1 database `vimp-metrics`, bound as `METRICS` and shared with the masterlist. Without the
binding nothing is counted and the page shows only the live numbers.

**Who can see it:** only people Cloudflare Access lets in. The Worker checks the Access token itself, so without
Access set up `/admin` is a 404 for everyone. To set it up, once:

1. The database: `npx wrangler d1 create vimp-metrics`, its id in the commented `[[d1_databases]]` block of
   `wrangler.toml` (here and in the masterlist).
2. Cloudflare dashboard > Zero Trust > Access > Applications > Add > Self-hosted: domain `vimp.app`, path `admin`
   (it covers `/admin/*` too), a policy that allows only your e-mail. Copy the application's AUD tag.
3. `npx wrangler secret put ACCESS_TEAM` (the team name, as in `<team>.cloudflareaccess.com`) and
   `npx wrangler secret put ACCESS_AUD` (the AUD tag).
4. Optional, for the site's traffic: an API token with Zone > Analytics > Read for vimp.app, as the secrets
   `CF_ANALYTICS_TOKEN` and `CF_ZONE_ID` (the zone's id).

These are secrets, set in Cloudflare and never in this repo (a `[vars]` entry would be overwritten by each deploy).

### Configuration reference

`/config` is the searchable, versioned reference for public `server.cfg` and
`vimp.ini` settings. It is linked from the existing hosting guide, including
its server.cfg step after automatic regeneration, and the Host menu. The data
lives in `public/data/config-reference.json`, not in the Worker or an upstream
private-source URL.

For each release, maintainers must audit the released parsers, defaults,
examples and documentation in the authorized source checkout, generate a
versioned catalog and hand off **only** its reviewed public projection. Include
the release version/channel and the fixed public fields documented by
`public/config.js`; omit private source paths/commits, credentials, machine
details, internal diagnostics and automatically managed settings. Keep old
release snapshots rather than rewriting their defaults. Clearly mark planned
or experimental entries. Do not retrieve private source from the website's
deployment workflow, expose credentials in its repository, or regenerate
historical defaults from current development code.

Before submitting changes:
```sh
node tools/check-config-reference.mjs
node --test test/*.test.mjs
python3 tools/site-chrome.py --check
node tools/i18n-check.mjs
CHROME_BIN="/path/to/chrome" node test/config-reference.browser.mjs
```

The browser smoke uses an isolated, ephemeral local profile and server, never
the live site or the user's browser. The clipboard test checks the exact copy
argument and denial handling with a virtual clipboard. The deploy gate checks
the public schema; source-backed accuracy is a release-maintainer review, not
something inferred by the website.
