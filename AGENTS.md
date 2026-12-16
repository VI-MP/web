# AGENTS.md

Notes for AI coding agents working on vimp.app. How the site is built and deployed is in [README.md](README.md);
the project's wider rules (English everywhere, Conventional Commits, a GitHub noreply address as commit author, no
secrets in files) are in the main repo's [AGENTS.md](https://github.com/VI-MP/VI-MP/blob/develop/AGENTS.md).

A push to `main` is live for players within minutes, so changes come in through a pull request into `main`.

## UI work

For anything visual (`public/index.html` and the pages beside it), use the `unslop` skill in
`.agents/skills/unslop`: it audits a screen for the usual AI-looking tells and fixes spacing, colour, icons, copy,
type, layout, details, visuals and motion in that order. Claude Code finds it as `/unslop` through
`.claude/skills/unslop/SKILL.md`.

unslop is third-party: created by Damir Sokolovsky ([@heydamir](https://x.com/heydamir)),
https://github.com/heydamir/unslop (commit 896748a), under Creative Commons Attribution 4.0
(`.agents/skills/unslop/LICENSE`). The folder is `skills/unslop` unchanged, with the repository's `LICENSE` added.
Keep the credit and the licence, and update it by copying the folder again instead of editing it here. It is not
served: only `public/` is.
