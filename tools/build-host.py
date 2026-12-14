#!/usr/bin/env python3
"""Builds public/host.html (vimp.app/host) from the main repo's docs/HOSTING.md.

The page's own parts (head, nav, title, lead, buttons, footer) stay as they are in public/host.html; only the
contents list (<div class="toc">) and the guide (<main class="doc">) are rewritten. The deploy runs this first
(.github/workflows/deploy.yml), so the page follows the guide without anyone copying it by hand.

    pip install markdown
    python3 tools/build-host.py                      # HOSTING.md from GitHub (GUIDE_REPO, GUIDE_REF)
    python3 tools/build-host.py path/to/HOSTING.md   # a local copy

GUIDE_REPO (default bcortezf/VI-MP) and GUIDE_REF (default develop) say where the guide and the files it links to are.
"""
import os
import re
import sys
import urllib.request

import markdown

REPO = os.environ.get("GUIDE_REPO", "bcortezf/VI-MP")
REF = os.environ.get("GUIDE_REF", "develop")
PAGE = os.path.join(os.path.dirname(__file__), "..", "public", "host.html")
GH = f"https://github.com/{REPO}/blob/{REF}/"


def read_guide():
    if len(sys.argv) > 1:
        with open(sys.argv[1], encoding="utf-8") as f:
            return f.read()
    url = f"https://raw.githubusercontent.com/{REPO}/{REF}/docs/HOSTING.md"
    with urllib.request.urlopen(url, timeout=30) as r:
        return r.read().decode("utf-8")


def link(m):
    text, url = m.group(1), m.group(2)
    if url.startswith(("#", "http://", "https://", "mailto:")):
        return m.group(0)
    url = GH + (url[3:] if url.startswith("../") else "docs/" + url)
    return f"[{text}]({url})"


def slug(title):
    t = re.sub(r"<[^>]+>", "", title).lower()
    return re.sub(r"[^\w\- ]", "", t).strip().replace(" ", "-")


def build(md, page):
    # The title, the intro and the guide's own contents list are left out: the page has its own.
    at = md.find("\n## ")
    if at < 0:
        raise SystemExit("HOSTING.md has no ## sections")
    body = md[at + 1:]
    if body.startswith("## Contents"):
        body = body[body.find("\n## ", 1) + 1:]
    body = re.sub(r"\[([^\]]+)\]\(([^)\s]+)\)", link, body)
    body = body.replace("(https://vimp.app/#", "(/#")
    html = markdown.markdown(body, extensions=["tables", "fenced_code", "toc"])
    html = re.sub(r'<h2 id="[^"]*">(.*?)</h2>', lambda m: f'<h2 id="{slug(m.group(1))}">{m.group(1)}</h2>', html)
    toc = "".join(f'<a href="#{i}">{re.sub(r"<[^>]+>", "", t)}</a>' for i, t in re.findall(r'<h2 id="([^"]+)">(.*?)</h2>', html))
    if not toc:
        raise SystemExit("no sections in the guide")
    page, n1 = re.subn(r'(<div class="toc">).*?(</div>)', lambda m: m.group(1) + toc + m.group(2), page, count=1, flags=re.S)
    page, n2 = re.subn(r'(<main class="doc">).*?(</main>)', lambda m: m.group(1) + html + m.group(2), page, count=1, flags=re.S)
    if n1 != 1 or n2 != 1:
        raise SystemExit('public/host.html lost its <div class="toc"> or <main class="doc">')
    return page


if __name__ == "__main__":
    with open(PAGE, encoding="utf-8") as f:
        old = f.read()
    new = build(read_guide(), old)
    with open(PAGE, "w", encoding="utf-8", newline="") as f:
        f.write(new)
    print(f"public/host.html: {'changed' if new != old else 'already up to date'} ({REPO}@{REF})")
