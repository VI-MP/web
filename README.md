# vimp.app

The VI:MP website: static files in `public/`, served by the Cloudflare Worker `vimp-web` on `vimp.app`.
`src/worker.js` only answers `/release.json`, `/download` and `/download/beta` from the latest GitHub release
(`RELEASES_REPO` in `wrangler.toml`).

- Edit `public/index.html`. A push to `main` publishes it (`.github/workflows/deploy.yml`), in about a minute.
- The public server list on the page comes live from [masterlist.vimp.app](https://github.com/VI-MP/masterlist).
- Try it locally with `npx wrangler dev` (http://localhost:8787).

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

The launcher's own guide is [docs/TRANSLATING.md](https://github.com/bcortezf/VI-MP/blob/develop/docs/TRANSLATING.md).
The hosting guide (`/host`, `public/host.html`) is still English only.

## The hosting guide (/host)

`public/host.html` is the page around the guide (head, menu, title, buttons, footer); the guide itself comes from
the main repo's [docs/HOSTING.md](https://github.com/bcortezf/VI-MP/blob/develop/docs/HOSTING.md). Every deploy
(each push to `main`, once a day at 06:17 UTC, and Actions > Deploy > Run workflow) runs `tools/build-host.py`
first, which puts the current guide into the page. So a change to the guide reaches vimp.app/host within a day,
or at once with Run workflow; edit the guide there, not here.

To see it locally: `pip install markdown`, then `python3 tools/build-host.py` (or
`python3 tools/build-host.py path/to/HOSTING.md` for a copy of yours) and `npx wrangler dev`.
