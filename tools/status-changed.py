#!/usr/bin/env python3
"""Says whether vimp.app/status is behind: compares the parts tools/build-status.py writes (<div class="sum"> and
<main class="doc status">) of public/status.html, just built, with the page vimp.app serves now.

    python3 tools/build-status.py && python3 tools/status-changed.py

Prints `changed=true` or `changed=false`, and appends the same to $GITHUB_OUTPUT when it is set. A page that cannot
be fetched counts as changed: the deploy then puts it right. Run by .github/workflows/status.yml.
"""
import os
import re
import sys
import urllib.request

URL = os.environ.get("STATUS_URL", "https://vimp.app/status")
PAGE = os.path.join(os.path.dirname(__file__), "..", "public", "status.html")


def parts(page):
    out = []
    for pat in (r'<div class="sum">.*?</div><!--/sum-->', r'<main class="doc status">.*?</main>'):
        m = re.search(pat, page, flags=re.S)
        out.append(m.group(0) if m else None)
    return out


def main():
    with open(PAGE, encoding="utf-8") as f:
        built = parts(f.read())
    if None in built:
        raise SystemExit('public/status.html lost its <div class="sum"> or <main class="doc status">')
    try:
        req = urllib.request.Request(URL, headers={"User-Agent": "vimp-web-status", "Cache-Control": "no-cache"})
        with urllib.request.urlopen(req, timeout=30) as r:
            live = parts(r.read().decode("utf-8"))
    except Exception as e:
        print(f"status-changed: {URL} did not answer ({e})")
        live = None
    changed = live != built
    line = f"changed={'true' if changed else 'false'}"
    print(line)
    out = os.environ.get("GITHUB_OUTPUT")
    if out:
        with open(out, "a", encoding="utf-8") as f:
            f.write(line + "\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
