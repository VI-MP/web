#!/usr/bin/env python3
"""Builds public/status.html (vimp.app/status) from data/SYNC-STATUS.md.

data/SYNC-STATUS.md is a copy of docs/SYNC-STATUS.md in the main repo's develop, which is private: copy it here to
move the page.

The page's own parts (head, nav, title, footer) stay as they are in public/status.html; the summary
(<div class="sum">) and the areas (<main class="doc status">) are rewritten. The deploy runs this, so the page
follows data/SYNC-STATUS.md. Status
(.github/workflows/status.yml) builds it every five minutes and deploys when it differs from what vimp.app serves.

    pip install markdown
    python3 tools/build-status.py                         # data/SYNC-STATUS.md
    python3 tools/build-status.py path/to/SYNC-STATUS.md  # a local copy

Each row also lists the pull requests of the main repo that move it: open ones as "in progress", merged ones with the
first release published after the merge. A pull request names its rows on a `Sync: F9, V5` line of its description or
with IDs in its title, "(F11)" (the main repo's tools/sync_tag.py checks the same). GitHub being unreachable only
leaves the PRs out.

The % of an area is the average of its rows, the total the average of every row; "active" counts the Off rows
(written, off by default on the server) as 0 %. The same rule as the file's own "How to read it".
"""
import html
import json
import os
import re
import sys
import urllib.request
from datetime import datetime, timezone

import markdown

REPO = os.environ.get("GUIDE_REPO", "VI-MP/VI-MP")
PAGE = os.path.join(os.path.dirname(__file__), "..", "public", "status.html")
LIST = os.path.join(os.path.dirname(__file__), "..", "data", "SYNC-STATUS.md")
LIST_REPO, LIST_REF, LIST_PATH = "VI-MP/web", "main", "data/SYNC-STATUS.md"  # for the day it last changed
# Pull requests still open on GitHub whose change is in the private develop already, and the release that has it.
CARRIED = dict.fromkeys((870, 892, 893, 894, 895, 897, 899, 900, 902, 903), "v0.4.1-beta.1")
STATES = {"Done": "done", "Untested": "untested", "Partial": "partial", "Off": "off", "Missing": "missing"}


def read_list():
    with open(sys.argv[1] if len(sys.argv) > 1 else LIST, encoding="utf-8") as f:
        return f.read()


def changed_on():
    """The day the list last changed here (GitHub's API), or None: the page then leaves the date out."""
    if len(sys.argv) > 1:
        return None
    url = f"https://api.github.com/repos/{LIST_REPO}/commits?path={LIST_PATH}&sha={LIST_REF}&per_page=1"
    req = urllib.request.Request(url, headers={"Accept": "application/vnd.github+json", "User-Agent": "vimp-web-build"})
    token = os.environ.get("GITHUB_TOKEN")
    if token:
        req.add_header("Authorization", f"Bearer {token}")
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            commits = json.load(r)
        return commits[0]["commit"]["committer"]["date"][:10] if commits else None
    except Exception as e:  # the page is still right without the date
        print(f"build-status: no date ({e})")
        return None


def api(url):
    req = urllib.request.Request(url, headers={"Accept": "application/vnd.github+json", "User-Agent": "vimp-web-build"})
    token = os.environ.get("GITHUB_TOKEN")
    if token:
        req.add_header("Authorization", f"Bearer {token}")
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.load(r)


ROW_ID = r"[A-Z]+\d+"


def pr_rows(pr):
    """The IDs a pull request names: its `Sync:` line, then the IDs in parentheses in its title."""
    body = pr.get("body") or ""
    line = next((m.group(1) for m in re.finditer(r"(?im)^\s*Sync:[ \t]*(.*)$", body)), "")
    line = re.sub(r"<!--.*?-->", "", line)
    ids = re.findall(rf"\b{ROW_ID}\b", line)
    for t in re.findall(rf"\(({ROW_ID}(?:\s*,\s*{ROW_ID})*)\)", pr.get("title") or ""):
        ids += re.findall(ROW_ID, t)
    return ids


def fetch_prs():
    """{row id: [pull request]} newest first; a pull request: number, title, url, author, merged, release (or None).
    Open and merged pull requests into develop or main; {} when GitHub does not answer."""
    if len(sys.argv) > 1 and not os.environ.get("GITHUB_TOKEN"):
        return {}
    try:
        prs = []
        for page in range(1, 6):
            got = api(f"https://api.github.com/repos/{REPO}/pulls?state=all&sort=updated&direction=desc&per_page=100&page={page}")
            prs += got
            if len(got) < 100:
                break
        releases = sorted(
            ((r["published_at"], r["tag_name"]) for r in api(f"https://api.github.com/repos/{REPO}/releases?per_page=100")
             if r.get("published_at") and not r.get("draft")))
    except Exception as e:
        print(f"build-status: no pull requests ({e})")
        return {}
    by_row = {}
    for pr in sorted(prs, key=lambda p: p["number"], reverse=True):
        merged = pr.get("merged_at")
        carried = CARRIED.get(pr["number"]) if not merged else None
        if pr["state"] != "open" and not merged and not carried:
            continue  # closed without merging
        rows = pr_rows(pr)
        if not rows:
            continue
        release = carried or next((tag for at, tag in releases if merged and at >= merged), None)
        info = {"number": pr["number"], "title": pr["title"], "url": pr["html_url"],
                "author": pr["user"]["login"], "merged": bool(merged or carried), "release": release}
        for r in dict.fromkeys(rows):
            by_row.setdefault(r, []).append(info)
    return by_row


def chips(prs, limit=4):
    """The pull requests of one row: open first, then merged, at most `limit` and a count of the rest."""
    ordered = [p for p in prs if not p["merged"]] + [p for p in prs if p["merged"]]
    out = []
    for p in ordered[:limit]:
        if p["merged"]:
            text = f'#{p["number"]}' + (f' · {html.escape(p["release"])}' if p["release"] else " · merged")
            cls = "merged"
        else:
            text = f'#{p["number"]} · in progress'
            cls = "open"
        tip = html.escape(f'{p["title"]} (@{p["author"]})', quote=True)
        out.append(f'<a class="pr {cls}" href="{html.escape(p["url"], quote=True)}" title="{tip}">{text}</a>')
    if len(ordered) > limit:
        out.append(f'<span class="pr more">+{len(ordered) - limit}</span>')
    return f'<span class="prs">{"".join(out)}</span>' if out else ""


def inline(text):
    text = html.escape(text, quote=False)
    return re.sub(r"`([^`]+)`", r"<code>\1</code>", text)


def cells(line):
    return [c.strip() for c in line.strip().strip("|").split("|")]


def parse(md):
    """The sections before the first area (markdown) and the areas: [(name, [(id, situation, state, notes, pct)])]."""
    lines = md.replace("\r\n", "\n").split("\n")
    intro, areas, cur = [], [], None
    for line in lines[1:]:  # the # title: the page has its own
        if line.startswith("## "):
            cur = None
            name = line[3:].strip()
            at = lines.index(line)
            nxt = next((l for l in lines[at + 1:] if l.startswith("|")), "")
            if cells(nxt)[:1] == ["ID"]:
                cur = (name, [])
                areas.append(cur)
                continue
        if cur is None:
            intro.append(line)
            continue
        m = re.match(r"\| ([A-Z]+\d+) \|", line)
        if m:
            c = cells(line)
            if len(c) != 5 or c[2] not in STATES or not c[4].isdigit():
                raise SystemExit(f"SYNC-STATUS.md: a row that does not read: {line}")
            cur[1].append((c[0], c[1], c[2], c[3], int(c[4])))
    if not areas or any(not rows for _, rows in areas):
        raise SystemExit("SYNC-STATUS.md has no areas, or an area with no rows")
    # The paragraph under the title is for whoever edits the file; the page starts at its first section.
    intro = "\n".join(intro)
    return intro[intro.find("## "):].strip() if "## " in intro else "", areas


def avg(rows, active=False):
    return sum(0 if active and r[2] == "Off" else r[4] for r in rows) / len(rows)


def bar(pct, cls=""):
    return f'<span class="bar{cls}"><i style="width:{pct:.0f}%"></i></span>'


def slug(name):
    return re.sub(r"[^\w\- ]", "", name.lower()).strip().replace(" ", "-")


def build(md, page, day, prs=None):
    prs = prs or {}
    intro, areas = parse(md)
    every = [r for _, rows in areas for r in rows]
    total, active = avg(every), avg(every, True)
    count = {s: sum(1 for r in every if r[2] == s) for s in STATES}
    when = f' Last changed on {day}.' if day else ""
    summary = (
        f'<div class="big"><b>{total:.0f}%</b>{bar(total, " wide")}</div>'
        f'<p class="lead">Of the {len(every)} situations the sync has to cover, measured one by one. '
        f'Active with a server\'s defaults: <b>{active:.0f}%</b>.{when}</p>'
        '<div class="counts">' + "".join(
            f'<span class="pill {STATES[s]}">{s} {count[s]}</span>' for s in STATES) + "</div>"
        '<div class="areas">' + "".join(
            f'<a class="area" href="#{slug(n)}"><span>{html.escape(n)}</span><b>{avg(rows):.0f}%</b>{bar(avg(rows))}</a>'
            for n, rows in areas) + "</div>")
    body = [markdown.markdown(intro, extensions=["tables"])]
    for name, rows in areas:
        open_n = len({p["number"] for r in rows for p in prs.get(r[0], []) if not p["merged"]})
        flag = f' <small class="inprog">{open_n} PR{"s" if open_n != 1 else ""} in progress</small>' if open_n else ""
        body.append(f'<h2 id="{slug(name)}">{html.escape(name)} <small>{avg(rows):.0f}%</small>{flag}</h2>')
        body.append('<table class="sit"><thead><tr><th>ID</th><th>Situation</th><th>State</th><th>%</th></tr></thead><tbody>')
        for rid, sit, state, notes, pct in rows:
            note = f'<span class="note">{inline(notes)}</span>' if notes else ""
            body.append(f'<tr><td>{rid}</td><td>{inline(sit)}{note}{chips(prs.get(rid, []))}</td><td><span class="pill {STATES[state]}">{state}</span></td>'
                        f'<td class="pc">{pct}{bar(pct)}</td></tr>')
        body.append("</tbody></table>")
    src = f"https://github.com/{LIST_REPO}/blob/{LIST_REF}/{LIST_PATH}"
    body.append(f'<p class="src">From <a href="{src}">SYNC-STATUS.md</a>, the list the VI:MP team keeps with the code.</p>')
    page, n1 = re.subn(r'(<div class="sum">).*?(</div><!--/sum-->)', lambda m: m.group(1) + summary + m.group(2), page, count=1, flags=re.S)
    page, n2 = re.subn(r'(<main class="doc status">).*?(</main>)', lambda m: m.group(1) + "".join(body) + m.group(2), page, count=1, flags=re.S)
    if n1 != 1 or n2 != 1:
        raise SystemExit('public/status.html lost its <div class="sum"> or <main class="doc status">')
    return page


if __name__ == "__main__":
    with open(PAGE, encoding="utf-8") as f:
        old = f.read()
    md = read_list()
    new = build(md, old, changed_on(), fetch_prs())
    with open(PAGE, "w", encoding="utf-8", newline="") as f:
        f.write(new)
    print(f"public/status.html: {'changed' if new != old else 'already up to date'} ("
          f"{datetime.now(timezone.utc):%Y-%m-%d})")
