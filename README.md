# vimp.app

The VI:MP website: static files in `public/`, served by the Cloudflare Worker `vimp-web` on `vimp.app`.
`src/worker.js` only answers `/release.json`, `/download` and `/download/beta` from the latest GitHub release
(`RELEASES_REPO` in `wrangler.toml`).

- Edit `public/index.html`. A push to `main` publishes it (`.github/workflows/deploy.yml`), in about a minute.
- The public server list on the page comes live from [masterlist.vimp.app](https://github.com/VI-MP/masterlist).
- Try it locally with `npx wrangler dev` (http://localhost:8787).

The Discord, Fluxer and GitHub links also appear in the launcher's footer (`launcher/app.js` in the main repo): if an
invite changes, update both places.
