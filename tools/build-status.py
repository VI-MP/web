#!/usr/bin/env python3
"""Builds public/status.html (vimp.app/status) from the main repo's docs/SYNC-STATUS.md.

The page's own parts (head, nav, title, footer) stay as they are in public/status.html; the summary
(<div class="sum">) and the areas (<main class="doc status">) are rewritten. The deploy runs this, so the page
follows the list in the main repo's develop: a pull request there that moves a situation moves the page.

    pip install markdown
    python3 tools/build-status.py                         # SYNC-STATUS.md from GitHub (GUIDE_REPO, GUIDE_REF)
    python3 tools/build-status.py path/to/SYNC-STATUS.md  # a local copy

The % of an area is the average of its rows, the total the average of every row; "active" counts the Off rows
(written, off by default on the server) as 0 %. The same rule as the file's own "How to read it".
"""
import html
import json
import os
import re
import sys
import urllib.error
import urllib.request
from datetime import datetime, timezone

import markdown

REPO = os.environ.get("GUIDE_REPO", "VI-MP/VI-MP")
REF = os.environ.get("GUIDE_REF", "develop")
PAGE = os.path.join(os.path.dirname(__file__), "..", "public", "status.html")
PATH = "docs/SYNC-STATUS.md"
STATES = {"Done": "done", "Untested": "untested", "Partial": "partial", "Off": "off", "Missing": "missing"}


def read_list():
    if len(sys.argv) > 1:
        with open(sys.argv[1], encoding="utf-8") as f:
            return f.read()
    url = f"https://raw.githubusercontent.com/{REPO}/{REF}/{PATH}"
    with urllib.request.urlopen(url, timeout=30) as r:
        return r.read().decode("utf-8")


def changed_on():
    """The day the list last changed in REF (GitHub's API), or None: the page then leaves the date out."""
    if len(sys.argv) > 1:
        return None
    url = f"https://api.github.com/repos/{REPO}/commits?path={PATH}&sha={REF}&per_page=1"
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


def build(md, page, day):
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
        body.append(f'<h2 id="{slug(name)}">{html.escape(name)} <small>{avg(rows):.0f}%</small></h2>')
        body.append('<table class="sit"><thead><tr><th>ID</th><th>Situation</th><th>State</th><th>%</th></tr></thead><tbody>')
        for rid, sit, state, notes, pct in rows:
            note = f'<span class="note">{inline(notes)}</span>' if notes else ""
            body.append(f'<tr><td>{rid}</td><td>{inline(sit)}{note}</td><td><span class="pill {STATES[state]}">{state}</span></td>'
                        f'<td class="pc">{pct}{bar(pct)}</td></tr>')
        body.append("</tbody></table>")
    src = f"https://github.com/{REPO}/blob/{REF}/{PATH}"
    body.append(f'<p class="src">From <a href="{src}">{PATH}</a> in the VI:MP repository, rebuilt every day.</p>')
    page, n1 = re.subn(r'(<div class="sum">).*?(</div><!--/sum-->)', lambda m: m.group(1) + summary + m.group(2), page, count=1, flags=re.S)
    page, n2 = re.subn(r'(<main class="doc status">).*?(</main>)', lambda m: m.group(1) + "".join(body) + m.group(2), page, count=1, flags=re.S)
    if n1 != 1 or n2 != 1:
        raise SystemExit('public/status.html lost its <div class="sum"> or <main class="doc status">')
    return page


if __name__ == "__main__":
    with open(PAGE, encoding="utf-8") as f:
        old = f.read()
    try:
        md = read_list()
    except urllib.error.HTTPError as e:
        # Not in that branch (yet): the page keeps what it was last built with, and the deploy goes on.
        print(f"public/status.html: kept as it is ({REPO}@{REF} has no {PATH}: {e.code})")
        sys.exit(0)
    new = build(md, old, changed_on())
    with open(PAGE, "w", encoding="utf-8", newline="") as f:
        f.write(new)
    print(f"public/status.html: {'changed' if new != old else 'already up to date'} ({REPO}@{REF}, "
          f"{datetime.now(timezone.utc):%Y-%m-%d})")
