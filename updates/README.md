# updates.vimp.app

Which VI:MP releases there are and where their files come from. The launcher (`cli/src/update.rs` in
[VI-MP/VI-MP](https://github.com/VI-MP/VI-MP)) and vimp.app ask here, so the files can move without a new launcher. It
is the Cloudflare Worker `vimp-updates`, published with the site on every push to `main`.

| Address | Answer |
|---|---|
| `/v1/releases` | every release, newest version first, in the shape of GitHub's API |
| `/v1/latest/stable`, `/v1/latest/beta` | one release (beta: the newest of all) |
| `/release.json` | `{stable, beta}` for the website |
| `/download`, `/download/beta` | the newest Windows installer |
| `/download/<tag>/<file>` | one file of a release |

Released launchers call these, so they only grow. Tests: `node --test updates/test/*.test.mjs`. Locally:
`npx wrangler dev` in this folder.

## Where the files come from

`SOURCES` in `wrangler.toml`, in order; the first that answers wins:

- `github`: the releases of `RELEASES_REPO`. File addresses are GitHub's own. An optional `GITHUB_TOKEN` secret (a
  read-only token) gives the requests their own rate limit.
- `r2`: a copy in the R2 bucket `vimp-releases`, given out from `/download/<tag>/<file>`. Every 15 minutes the Worker
  copies the newest stable and beta from GitHub, and keeps the ones it had. To turn it on:
  `npx wrangler r2 bucket create vimp-releases`, then uncomment `[[r2_buckets]]`.

To stop using GitHub, set `SOURCES = "r2"`. The copy then no longer follows GitHub: whatever builds a release has to
put its files in the bucket as `<tag>/<file>` and add it to `index.json`.

## What it cannot do

It cannot make a launcher install something VI:MP did not release. The launcher takes files from VI-MP's GitHub releases,
or files whose `SHA256SUMS.txt` is signed with the release key (`SHA256SUMS.txt.sig`; docs/UPDATES.md in VI-MP/VI-MP).
That key must never be stored in Cloudflare. Launchers from before this Worker ask GitHub only.
