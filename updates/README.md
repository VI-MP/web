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
| `/source/<tag>` | the source code of that version: the release's `VI-MP-<tag>-source.tar.gz` when it has one, else its tag on GitHub |
| `/health` | where the files come from now, and whether the newest releases are signed |
| `/admin` | the maintainer's panel, behind Cloudflare Access (secrets `ADMIN_AUD`, the Access application's audience, and `ADMIN_EMAIL`) |

Released launchers call these, so they only grow. Tests: `node --test updates/test/*.test.mjs`. Locally:
`npx wrangler dev` in this folder.

## Where the files come from

`SOURCES` in `wrangler.toml`, in order; the first that answers wins:

- `github`: the releases of `RELEASES_REPO`. File addresses are GitHub's own. An optional `GITHUB_TOKEN` secret (a
  read-only token) gives the requests their own rate limit. Without it GitHub refuses some of them; the list the
  scheduled job left in the bucket (`latest.json`) answers then.
- `r2`: a copy in the R2 bucket `vimp-releases`, given out from `/download/<tag>/<file>`. Every 15 minutes the Worker
  copies the newest stable and beta from the source before it, and keeps the ones it had. It answers once a stable
  release in it is signed. To download from the bucket instead of GitHub: `SOURCES = "r2,github"`, after that.

- `forgejo`: the published releases of a private Forgejo, read with the secrets `FORGEJO_URL`, `FORGEJO_REPO`
  (`owner/name`) and `FORGEJO_TOKEN` (read-only, that repository only), set with `npx wrangler secret put <name>`. The
  Worker reads the files with the token and gives them out from `/download/<tag>/<file>`, so players need no account.
  Only files attached to published releases can be downloaded.

From `r2` and `forgejo` only releases with a `SHA256SUMS.txt.sig` are offered: launchers refuse the others.

## Leaving GitHub

The launcher does not change, only `SOURCES`. In this order:

1. Release a version whose launcher has the release key in `RELEASE_KEYS` (docs/UPDATES.md in VI-MP/VI-MP), and wait
   until players have it. A launcher without the key refuses files that are not on GitHub, and one from before this
   Worker asks only GitHub: for them GitHub keeps its last release, which has to be one with the key.
2. Publish the releases in Forgejo with the same files as today, `SHA256SUMS.txt` and `SHA256SUMS.txt.sig` included, plus
   `VI-MP-<tag>-source.tar.gz`, the code of that version with its submodules: VI:MP is GPL, so whoever gets a download
   gets its code too.
3. Set the three secrets, then `SOURCES = "forgejo,r2"`. With the bucket on, `r2` keeps answering while Forgejo is down.
4. Check `/health`: `files` says `updates.vimp.app` and both releases are `signed`.

To go back: `SOURCES = "github,r2"`.

## What it cannot do

It cannot make a launcher install something VI:MP did not release. The launcher takes files from VI-MP's GitHub releases,
or files whose `SHA256SUMS.txt` is signed with the release key (`SHA256SUMS.txt.sig`; docs/UPDATES.md in VI-MP/VI-MP).
That key must never be stored in Cloudflare. Launchers from before this Worker ask GitHub only.
