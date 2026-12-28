#!/usr/bin/env python3
"""The header and footer every page of vimp.app shares: the logo, the menu (Play, Host, Develop, Cloud, Community), the
language selector and the footer's columns. Their HTML lives here, once, and this script writes it into every page
between <!-- site-head --> ... <!-- /site-head --> and <!-- site-foot --> ... <!-- /site-foot -->. Their look is
public/site.css and their behaviour public/site.js.

    python3 tools/site-chrome.py            # rewrite every page (the deploy runs it too)
    python3 tools/site-chrome.py --check    # exit 1 if a page is not up to date
    python3 tools/site-chrome.py --print resources --base https://vimp.app
                                            # the header and footer for resources.vimp.app, to paste there
                                            # (the same with "cloud" for cloud.vimp.app)

To add a page to the menu: add it to MENU (its texts to public/locales/*.json, nav.<key> and nav.<key>.d), and the
page itself to PAGES with the key the menu marks as current on it.
"""
import html
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent

# (group key, English label, [(item key, href, English label, English one-line description)])
MENU = [
    ("play", "Play", [
        ("install", "/#instalar", "Install", "Download the launcher and get started"),
        ("servers", "/#servidores", "Servers", "Join a public server"),
        ("resources", "https://resources.vimp.app", "Resources", "Scripts and themes for your server"),
    ]),
    ("host", "Host", [
        ("hostguide", "/host", "Host a server", "Ports, server.cfg and the public list"),
        ("serverdownloads", "/host#server-downloads", "Server downloads", "Standalone Windows and Linux binaries"),
        ("config", "/config", "Configuration reference", "Server and client settings by release"),
        ("maps", "/maps", "Maps", "Custom maps and new models"),
    ]),
    ("develop", "Develop", [
        ("docs", "/docs", "Docs", "The Lua API for resources"),
        ("natives", "/natives", "Natives", "Every GTA VI native, searchable"),
        ("status", "/status", "Sync status", "What already works between players"),
        ("github", "https://github.com/VI-MP/VI-MP", "GitHub", "Source code, issues and releases"),
    ]),
]
# VI:MP Cloud, a site of its own: a link in the menu, and in the footer under Host. A name: the same in every language.
CLOUD = ("Cloud", "https://cloud.vimp.app")
COMMUNITY = [("Discord", "https://discord.gg/PAAVfqVw6M"), ("Fluxer", "https://fluxer.gg/d1mOVKb1")]
LEGAL = ("VI:MP is an independent community project, not affiliated with Rockstar Games or Take-Two. Grand Theft Auto "
         "is a trademark of its owners. Barlow and Mr Dafoe fonts under SIL OFL 1.1.")

# Each page and the menu item it is (None: no item is marked). tools/build-docs.py holds /docs' template.
PAGES = {
    "public/index.html": None,
    "public/host.html": "hostguide",
    "public/config.html": "config",
    "public/maps.html": "maps",
    "public/status.html": "status",
    "public/docs.html": "docs",
    "tools/build-docs.py": "docs",
    "public/natives.html": "natives",
    "public/join.html": None,
    "public/404.html": None,
}

e = html.escape


def i18n(k):
    return "" if k == "github" else f' data-i18n="nav.{k}"'


def url(href, base):
    return base + href if href.startswith("/") else href


def head(active=None, base=""):
    out = ['<!-- site-head: tools/site-chrome.py writes this; edit it there. -->',
           '<header class="site-head"><div class="in">',
           f'<a class="logo" href="{url("/", base)}" aria-label="VI:MP"><span class="sun">VI</span><span class="dp"><i></i><i></i></span><span>MP</span></a>',
           '<nav aria-label="Menu" data-i18n-aria-label="nav.menu">',
           '<button class="burger" type="button" aria-expanded="false" aria-controls="site-menu"><span data-i18n="nav.menu">Menu</span></button>',
           '<div class="grp" id="site-menu">']
    for g, label, items in MENU:
        cur = any(k == active for k, *_ in items)
        out.append(f'<div class="dd{" cur" if cur else ""}"><button type="button" aria-expanded="false"><span data-i18n="nav.{g}">{label}</span></button><div class="menu">')
        for k, href, lab, d in items:
            mark = ' aria-current="page"' if k == active else ""
            out.append(f'<a href="{e(url(href, base))}"{mark}><span{i18n(k)}>{e(lab)}</span><small data-i18n="nav.{k}.d">{e(d)}</small></a>')
        out.append('</div></div>')
    mark = ' aria-current="page"' if active == "cloud" else ""
    out.append(f'<a class="top" href="{CLOUD[1]}"{mark}>{CLOUD[0]}</a>')
    out.append(f'<a class="top" href="{url("/#comunidad", base)}" data-i18n="nav.community">Community</a></div>')
    out.append('<select class="lang" id="lang" aria-label="Language" data-i18n-aria-label="nav.language" hidden></select>')
    out.append('</nav></div></header>')
    out.append('<!-- /site-head -->')
    return "\n".join(out)


def foot(base=""):
    out = ['<!-- site-foot: tools/site-chrome.py writes this; edit it there. -->',
           '<footer class="site-foot"><div class="in"><div class="stripe"><i></i><i></i><i></i></div><div class="cols">']
    for g, label, items in MENU:
        links = "".join(f'<a href="{e(url(href, base))}"{i18n(k)}>{e(lab)}</a>' for k, href, lab, _ in items)
        if g == "host":
            links += f'<a href="{CLOUD[1]}">{CLOUD[0]}</a>'
        out.append(f'<div><b data-i18n="nav.{g}">{label}</b>{links}</div>')
    links = "".join(f'<a href="{h}">{n}</a>' for n, h in COMMUNITY)
    out.append(f'<div><b data-i18n="nav.community">Community</b>{links}</div>')
    out.append(f'</div><p class="legal" data-i18n="footer">{e(LEGAL, quote=False)}</p></div></footer>')
    out.append('<!-- /site-foot -->')
    return "\n".join(out)


def apply(text, active):
    new, n1 = re.subn(r"<!-- site-head[ :].*?<!-- /site-head -->", lambda m: head(active), text, count=1, flags=re.S)
    new, n2 = re.subn(r"<!-- site-foot[ :].*?<!-- /site-foot -->", lambda m: foot(), new, count=1, flags=re.S)
    if n1 != 1 or n2 != 1:
        raise SystemExit("lost its <!-- site-head --> or <!-- site-foot --> markers")
    return new


def main(argv):
    if "--print" in argv:
        active = argv[argv.index("--print") + 1]
        base = argv[argv.index("--base") + 1] if "--base" in argv else ""
        print(head(active, base))
        print(foot(base))
        return 0
    check, stale = "--check" in argv, []
    for rel, active in PAGES.items():
        p = ROOT / rel
        old = p.read_text(encoding="utf-8")
        try:
            new = apply(old, active)
        except SystemExit as err:
            raise SystemExit(f"{rel}: {err}")
        if new != old:
            stale.append(rel)
            if not check:
                p.write_text(new, encoding="utf-8", newline="\n")
    if check and stale:
        print("Not up to date (run python3 tools/site-chrome.py):", ", ".join(stale))
        return 1
    print(("Checked" if check else "Wrote") + f" {len(PAGES)} pages" + (f"; changed: {', '.join(stale)}" if stale and not check else ""))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
