#!/usr/bin/env python3
"""Builds public/docs.html (vimp.app/docs) from the main VI-MP/VI-MP repository's docs/ folder, and refreshes
public/data/natives-*.json (vimp.app/natives) from the VI-MP/natives repository's catalog/ folder. When the natives
repo cannot be read, or what it gives is not a whole catalog, the main repo's docs/ copy is used instead, and when
that fails too the checked-in files stay.

Zero external dependencies (Python 3 stdlib only).

Usage:
    python3 tools/build-docs.py                         # fetches from GitHub (GUIDE_REPO, GUIDE_REF,
                                                        #   NATIVES_REPO, NATIVES_REF)
    python3 tools/build-docs.py path/to/VI-MP/docs      # builds from a local docs/ directory
"""
import html
import os
import pathlib
import re
import sys
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parent.parent
REPO = os.environ.get("GUIDE_REPO", "VI-MP/VI-MP")
REF = os.environ.get("GUIDE_REF", "develop")
GH = f"https://github.com/{REPO}/blob/{REF}/"
RAW = f"https://raw.githubusercontent.com/{REPO}/{REF}/docs/"
NATIVES_REPO = os.environ.get("NATIVES_REPO", "VI-MP/natives")
NATIVES_REF = os.environ.get("NATIVES_REF", "main")
NATIVES_RAW = f"https://raw.githubusercontent.com/{NATIVES_REPO}/{NATIVES_REF}/catalog/"
# Far below today's counts (2054 named, 4775 unnamed): only an empty or cut-off catalog falls under them.
MIN_NATIVES = 1000

DOCS = [
    ("server", "Server Reference", "SERVER-API.md"),
    ("client", "Client Reference", "CLIENT-API.md"),
    ("natives", "Natives Guide", "NATIVES.md"),
]


def read_doc(local_dir: pathlib.Path | None, filename: str) -> str | None:
    if local_dir is not None:
        p = local_dir / filename
        return p.read_text(encoding="utf-8") if p.is_file() else None
    url = RAW + filename
    try:
        with urllib.request.urlopen(url, timeout=30) as r:
            return r.read().decode("utf-8")
    except Exception as e:
        print(f"note: could not fetch {url}: {e}", file=sys.stderr)
        return None


def fetch(url: str) -> str | None:
    try:
        with urllib.request.urlopen(url, timeout=30) as r:
            return r.read().decode("utf-8")
    except Exception as e:
        print(f"note: could not fetch {url}: {e}", file=sys.stderr)
        return None


def whole_catalog(raw: str) -> bool:
    """natives-named.json ({..., "natives": [...]}) or natives-unnamed.json ([...]) that parses and is not cut off."""
    import json

    try:
        data = json.loads(raw)
    except ValueError:
        return False
    natives = data.get("natives") if isinstance(data, dict) else data
    return isinstance(natives, list) and len(natives) >= MIN_NATIVES


def slugify(text: str) -> str:
    plain = re.sub(r"<[^>]+>", "", text)
    plain = re.sub(r"`([^`]+)`", r"\1", plain)
    plain = html.unescape(plain).lower()
    plain = re.sub(r"[^\w\s-]", "", plain)
    return re.sub(r"\s+", "-", plain.strip())


def rewrite_href(url: str) -> str:
    if url == "https://vimp.app/natives":
        return "/natives"
    if url.startswith("https://vimp.app/#"):
        return "/" + url[len("https://vimp.app/"):]
    if url.startswith(("#", "http://", "https://", "mailto:")):
        return url
    if url == "SERVER-API.md":
        return "#tab=server"
    if url == "CLIENT-API.md":
        return "#tab=client"
    if url == "NATIVES.md":
        return "#tab=natives"
    if url == "HOSTING.md":
        return "/host"
    if url.startswith("../"):
        return GH + url[3:]
    return GH + "docs/" + url


def render_inline(text: str) -> str:
    # Protect inline code spans first so *, _, [ inside code are untouched.
    codes: list[str] = []

    def stash_code(m):
        idx = len(codes)
        codes.append(f"<code>{html.escape(m.group(1))}</code>")
        return f"\x00CODE{idx}\x00"

    # Handle double backticks (e.g. `` `INPUT_ENTER` ``) and single backticks
    s = re.sub(r"``\s*(.+?)\s*``", stash_code, text)
    s = re.sub(r"`([^`]+)`", stash_code, s)
    s = html.escape(s)

    # Links [label](url)
    def repl_link(m):
        label = m.group(1)
        url = rewrite_href(html.unescape(m.group(2)))
        return f'<a href="{html.escape(url, quote=True)}">{label}</a>'

    s = re.sub(r"\[([^\]]+)\]\(([^)\s]+)\)", repl_link, s)
    # Bold & italic
    s = re.sub(r"\*\*([^*]+)\*\*", r"<strong>\1</strong>", s)
    s = re.sub(r"(?<!\w)\*([^*]+)\*(?!\w)", r"<em>\1</em>", s)

    for idx, code_html in enumerate(codes):
        s = s.replace(f"\x00CODE{idx}\x00", code_html)
    return s


def split_table_row(line: str) -> list[str]:
    s = line.strip()
    if s.startswith("|"):
        s = s[1:]
    if s.endswith("|"):
        s = s[:-1]
    # Split on unescaped '|'
    cells, cur, esc = [], [], False
    for ch in s:
        if esc:
            cur.append(ch)
            esc = False
        elif ch == "\\":
            esc = True
        elif ch == "|":
            cells.append("".join(cur).strip())
            cur = []
        else:
            cur.append(ch)
    cells.append("".join(cur).strip())
    return cells


def md_to_html(md: str, tab_id: str) -> tuple[str, list[tuple[str, str]]]:
    """Converts GFM markdown to clean HTML and returns (html, [(id, title), ...])."""
    lines = md.splitlines()
    # Skip leading H1 title and optional ## Contents block (the page provides its own TOC)
    start = 0
    for idx, ln in enumerate(lines):
        if ln.startswith("## "):
            start = idx
            break
    if start < len(lines) and lines[start].strip().lower() == "## contents":
        for idx in range(start + 1, len(lines)):
            if lines[idx].startswith("## "):
                start = idx
                break
    lines = lines[start:]

    out: list[str] = []
    toc: list[tuple[str, str]] = []
    i, n = 0, len(lines)

    while i < n:
        line = lines[i]
        stripped = line.strip()

        if not stripped:
            i += 1
            continue

        if stripped == "---":
            out.append("<hr>")
            i += 1
            continue

        # Fenced code block
        if stripped.startswith("```"):
            lang = stripped[3:].strip()
            code_lines = []
            i += 1
            while i < n and not lines[i].strip().startswith("```"):
                code_lines.append(lines[i])
                i += 1
            i += 1  # consume closing ```
            cls = f' class="lang-{html.escape(lang)}"' if lang else ""
            out.append(f"<pre><code{cls}>{html.escape(chr(10).join(code_lines))}</code></pre>")
            continue

        # Headings
        hm = re.match(r"^(#{2,4})\s+(.+)$", stripped)
        if hm:
            lvl = len(hm.group(1))
            raw_title = hm.group(2).strip()
            hid = f"{tab_id}-{slugify(raw_title)}"
            rendered = render_inline(raw_title)
            if lvl == 2:
                toc.append((hid, re.sub(r"<[^>]+>", "", rendered)))
            out.append(f'<h{lvl} id="{hid}">{rendered}</h{lvl}>')
            i += 1
            continue

        # GFM Table
        if "|" in stripped and i + 1 < n and re.match(r"^\|?[\s:|-]+\|[\s:|-]*$", lines[i + 1].strip()):
            headers = split_table_row(lines[i])
            i += 2
            rows = []
            while i < n and lines[i].strip().startswith("|"):
                rows.append(split_table_row(lines[i]))
                i += 1
            th = "".join(f"<th>{render_inline(c)}</th>" for c in headers)
            tbody = []
            for r in rows:
                tds = "".join(f"<td>{render_inline(c)}</td>" for c in r)
                tbody.append(f"<tr>{tds}</tr>")
            out.append(f'<div class="tbl-wrap"><table><thead><tr>{th}</tr></thead><tbody>{"".join(tbody)}</tbody></table></div>')
            continue

        # Unordered list
        if re.match(r"^[-*]\s+", stripped):
            items = []
            while i < n and re.match(r"^\s*[-*]\s+", lines[i]):
                item_text = re.sub(r"^\s*[-*]\s+", "", lines[i])
                i += 1
                while i < n and lines[i].startswith("  ") and not re.match(r"^\s*[-*]\s+", lines[i]):
                    item_text += " " + lines[i].strip()
                    i += 1
                items.append(f"<li>{render_inline(item_text)}</li>")
            out.append(f"<ul>{''.join(items)}</ul>")
            continue

        # Ordered list
        if re.match(r"^\d+\.\s+", stripped):
            items = []
            while i < n and re.match(r"^\s*\d+\.\s+", lines[i]):
                item_text = re.sub(r"^\s*\d+\.\s+", "", lines[i])
                i += 1
                while i < n and lines[i].startswith("  ") and not re.match(r"^\s*\d+\.\s+", lines[i]):
                    item_text += " " + lines[i].strip()
                    i += 1
                items.append(f"<li>{render_inline(item_text)}</li>")
            out.append(f"<ol>{''.join(items)}</ol>")
            continue

        # Paragraph
        para = [stripped]
        i += 1
        while i < n:
            nxt = lines[i].strip()
            if (
                not nxt
                or nxt == "---"
                or nxt.startswith(("```", "#", "|", "- ", "* "))
                or re.match(r"^\d+\.\s+", nxt)
            ):
                break
            para.append(nxt)
            i += 1
        out.append(f"<p>{render_inline(' '.join(para))}</p>")

    return "\n".join(out), toc


TEMPLATE = """<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Developer Docs: Lua Server &amp; Client API — VI:MP</title>
<meta name="description" content="Complete VI:MP developer documentation: server & client Lua APIs, built-in events, console & chat commands, ACE permissions, server.cfg convars, NUI, voice, and vimp.ini.">
<meta name="theme-color" content="#0b0914">
<link rel="canonical" href="https://vimp.app/docs"><link rel="icon" href="/favicon.ico" sizes="any"><link rel="icon" type="image/png" href="/icon.png"><link rel="apple-touch-icon" href="/icon.png">
<meta property="og:type" content="website"><meta property="og:site_name" content="VI:MP"><meta property="og:url" content="https://vimp.app/docs"><meta property="og:title" content="Developer Docs: Lua Server &amp; Client API — VI:MP"><meta property="og:description" content="Complete VI:MP developer documentation: server &amp; client Lua APIs, built-in events, console &amp; chat commands, ACE permissions, server.cfg convars, NUI, voice, and vimp.ini."><meta property="og:image" content="https://vimp.app/og.png"><meta property="og:image:width" content="1280"><meta property="og:image:height" content="720"><meta property="og:image:alt" content="VI:MP, multiplayer for GTA VI"><meta name="twitter:card" content="summary_large_image">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Barlow:wght@400;500;600;700&family=Barlow+Condensed:ital,wght@0,600;0,700;0,800;0,900;1,800;1,900&family=JetBrains+Mono:wght@400;500;600&display=swap">
<style>
:root{
  --night-0:#0b0914;--night-1:#131022;--night-2:#1c1730;--night-3:#2a2344;--line:#3a3158;
  --flamingo:#ff4f8b;--sunset:#ff9a4d;--aqua:#27d3c3;--sun:#ffd166;--sand:#fff3e4;
  --mist:#a99fc2;--mist-2:#6f668c;
  --display:"Barlow Condensed","Arial Narrow",sans-serif;
  --body:"Barlow","Segoe UI",sans-serif;
  --mono:"JetBrains Mono",Consolas,monospace;
}
*{box-sizing:border-box;margin:0;padding:0}
html{scroll-behavior:smooth}
body{background:var(--night-0);color:var(--sand);font:16px/1.62 var(--body);-webkit-font-smoothing:antialiased}
a{color:var(--aqua);text-decoration:none}a:hover{text-decoration:underline}

.topbar{height:58px;background:var(--night-1);border-bottom:1px solid var(--line);display:flex;align-items:center;justify-content:space-between;padding:0 24px;gap:16px;position:sticky;top:0;z-index:30}
.brand{display:flex;align-items:center;gap:14px}
.vimp{font-family:var(--display);font-weight:900;font-style:italic;font-size:30px;letter-spacing:-.01em;line-height:.8;display:inline-flex;align-items:center;color:var(--sand);white-space:nowrap}
.vimp:hover{text-decoration:none}
.vimp .dp{display:inline-flex;flex-direction:column;justify-content:center;gap:.16em;margin:0 .085em 0 .075em;transform:skewX(-12deg);height:.72em}
.vimp .dp i{display:block;width:.17em;height:.17em}.vimp .dp i:first-child{background:var(--flamingo)}.vimp .dp i:last-child{background:var(--aqua)}
.vimp .vi.sun{color:transparent;-webkit-background-clip:text;background-clip:text;padding-right:.06em;margin-right:-.06em;background-image:linear-gradient(180deg,var(--sun) 0 30%,var(--sunset) 30% 52%,var(--flamingo) 52% 74%,#c2378f 74% 100%)}
.btag{font-family:var(--display);font-weight:700;text-transform:uppercase;letter-spacing:.12em;font-size:13px;padding:2px 8px;background:var(--night-3);color:var(--aqua);border-left:3px solid var(--flamingo)}
.nav{display:flex;align-items:center;gap:22px}
.nav a{font-family:var(--display);font-weight:700;text-transform:uppercase;letter-spacing:.1em;font-size:15px;color:var(--mist)}
.nav a:hover{color:var(--sand);text-decoration:none}
.nav a.active{color:var(--flamingo)}

.hero-bar{background:var(--night-1);border-bottom:1px solid var(--line);padding:26px 24px 0}
.hero-inner{max-width:1280px;margin:0 auto}
.hero-top{display:flex;justify-content:space-between;align-items:flex-end;gap:20px;flex-wrap:wrap;padding-bottom:20px}
.hero-bar h1{font-family:var(--display);font-weight:900;font-style:italic;text-transform:uppercase;font-size:clamp(38px,5.5vw,60px);line-height:.94}
.stripe{display:flex;height:4px;width:110px;margin-top:12px}.stripe i{display:block;height:100%;transform:skewX(-24deg)}
.stripe i:nth-child(1){background:var(--flamingo);flex:5}.stripe i:nth-child(2){background:var(--sunset);flex:2;margin-left:3px}.stripe i:nth-child(3){background:var(--aqua);flex:1;margin-left:3px}
.hero-lead{color:var(--mist);max-width:680px;margin-top:12px;font-size:16px}
.cta-row{display:flex;gap:12px;flex-wrap:wrap}
.btn{font-family:var(--display);font-weight:800;text-transform:uppercase;letter-spacing:.1em;font-size:15px;padding:11px 28px 11px 20px;clip-path:polygon(0 0,100% 0,calc(100% - 10px) 100%,0 100%);display:inline-block}
.btn:hover{text-decoration:none;filter:brightness(1.1)}
.b1{background:var(--flamingo);color:var(--night-0)}.b2{background:var(--night-3);color:var(--sand)}

.tabs{display:flex;gap:6px;flex-wrap:wrap}
.tab{background:none;border:0;border-bottom:3px solid transparent;padding:11px 18px;font-family:var(--display);font-weight:800;text-transform:uppercase;letter-spacing:.1em;font-size:16px;color:var(--mist);cursor:pointer}
.tab:hover{color:var(--sand)}
.tab.on{color:var(--sand);border-bottom-color:var(--aqua);background:var(--night-0)}

.layout{max-width:1280px;margin:0 auto;display:grid;grid-template-columns:260px minmax(0,1fr);gap:36px;padding:28px 24px 70px;align-items:start}
.toc-box{position:sticky;top:76px;max-height:calc(100vh - 96px);overflow-y:auto;padding-right:8px}
.filter-in{width:100%;background:var(--night-1);border:1px solid var(--line);padding:8px 11px;font-size:14px;color:var(--sand);margin-bottom:14px;outline:none}
.filter-in:focus{border-color:var(--aqua)}
.filter-status{font-family:var(--mono);font-size:12px;color:var(--aqua);margin:-8px 0 12px;min-height:1.2em}
.toc-title{font-family:var(--display);font-weight:700;text-transform:uppercase;letter-spacing:.12em;font-size:12px;color:var(--mist-2);margin-bottom:8px}
.toc-list{display:flex;flex-direction:column;gap:2px}
.toc-list a{color:var(--mist);font-size:14px;padding:5px 10px;border-left:2px solid var(--line)}
.toc-list a:hover{color:var(--sand);border-left-color:var(--aqua);background:var(--night-1);text-decoration:none}

.doc-panel{display:none;min-width:0}
.doc-panel.on{display:block}
.doc h2{font-family:var(--display);font-weight:800;font-style:italic;text-transform:uppercase;font-size:32px;line-height:1.05;margin:46px 0 14px;scroll-margin-top:78px;padding-bottom:8px;border-bottom:1px solid var(--line)}
.doc h2:first-child{margin-top:0}
.doc h3{font-family:var(--display);font-weight:700;text-transform:uppercase;letter-spacing:.07em;font-size:20px;color:var(--aqua);margin:28px 0 10px;scroll-margin-top:78px}
.doc p{margin:0 0 14px;color:var(--sand)}
.doc strong{color:#fff}
.doc ul,.doc ol{margin:0 0 16px 22px}
.doc li{padding:3px 0;color:var(--sand)}
.doc li::marker{color:var(--flamingo)}
.doc code{font-family:var(--mono);font-size:13px;background:var(--night-2);padding:1px 6px;color:var(--sun)}
.doc pre{background:var(--night-1);border:1px solid var(--line);border-left:4px solid var(--aqua);padding:15px 18px;overflow-x:auto;margin:0 0 18px}
.doc pre code{background:none;padding:0;color:var(--sand);font-size:13.5px;line-height:1.55}
.doc hr{border:0;border-top:1px solid var(--line);margin:32px 0}
.tbl-wrap{overflow-x:auto;margin:0 0 20px;border:1px solid var(--line)}
.doc table{width:100%;border-collapse:collapse;background:var(--night-1);font-size:14.5px}
.doc th{font-family:var(--display);font-weight:700;text-transform:uppercase;letter-spacing:.1em;font-size:12.5px;color:var(--mist-2);text-align:left;padding:10px 12px;background:var(--night-2)}
.doc td{padding:9px 12px;border-top:1px solid var(--line);vertical-align:top;color:var(--sand)}
.doc tr.dim{display:none}
.doc td:first-child code{color:var(--aqua)}

footer{max-width:1280px;margin:0 auto;padding:0 24px 48px;color:var(--mist-2);font-size:14px}
footer .stripe{width:100%;height:6px;margin-bottom:20px}
footer .links{display:flex;flex-wrap:wrap;gap:10px 24px;margin-bottom:10px;font-family:var(--display);font-weight:700;text-transform:uppercase;letter-spacing:.1em}
footer .links a{color:var(--mist)}footer .links a:hover{color:var(--sand);text-decoration:none}

@media(max-width:900px){
  .layout{grid-template-columns:1fr;gap:20px}
  .toc-box{position:static;max-height:none;background:var(--night-1);border:1px solid var(--line);padding:14px}
}

/* The menu: three groups that open on hover, click or keyboard, and one plain link. On a narrow screen it folds into one
   Menu button with every group open. Same markup and script on every page (index, host, maps, status, docs, natives). */
.mnav{display:flex;align-items:center;font-family:var(--display);font-weight:700;text-transform:uppercase;letter-spacing:.1em}
.mnav .grp{display:flex;align-items:center;gap:26px}
.mnav .dd{position:relative}
.mnav .dd>button,.mnav .burger{background:none;border:0;font:inherit;letter-spacing:inherit;text-transform:inherit;color:var(--mist);font-size:15px;cursor:pointer;padding:8px 0;display:inline-flex;align-items:center;gap:7px}
.mnav .dd>button:after{content:"";width:5px;height:5px;border-right:2px solid currentColor;border-bottom:2px solid currentColor;transform:translateY(-2px) rotate(45deg);transition:transform .15s}
.mnav .dd:hover>button,.mnav .dd.open>button,.mnav .dd.cur>button,.mnav a.top:hover{color:var(--sand)}
.mnav .dd.open>button:after{transform:translateY(1px) rotate(225deg)}
.mnav .dd.cur>button span{box-shadow:0 2px 0 var(--flamingo)}
.mnav a.top{color:var(--mist);font-size:15px;margin:0}.mnav a.top:hover{text-decoration:none}
.mnav .menu{display:none;position:absolute;top:100%;left:-18px;min-width:270px;background:var(--night-1);border-top:3px solid var(--flamingo);padding:8px 0;z-index:60;box-shadow:0 18px 40px rgba(0,0,0,.5)}
.mnav .dd:hover .menu,.mnav .dd.open .menu{display:block}
.mnav .menu a{display:block;margin:0;padding:9px 18px;color:var(--sand);font-size:15px;text-decoration:none}
.mnav .menu a small{display:block;font-family:var(--body);font-weight:400;text-transform:none;letter-spacing:0;color:var(--mist);font-size:13px;line-height:1.35;margin-top:1px}
.mnav .menu a:hover,.mnav .menu a:focus-visible{background:var(--night-2);text-decoration:none}
.mnav .menu a[aria-current] span{color:var(--flamingo)}
.mnav .burger{display:none}
@media(max-width:900px){
  .mnav .burger{display:inline-flex}
  .mnav .grp{display:none;position:absolute;top:100%;left:0;right:0;flex-direction:column;align-items:stretch;gap:0;background:var(--night-1);border-top:3px solid var(--flamingo);padding:6px 0 10px;z-index:60;box-shadow:0 18px 40px rgba(0,0,0,.5)}
  .mnav.open .grp{display:flex}
  .mnav .dd>button,.mnav .dd.cur>button{pointer-events:none;padding:12px 18px 2px;color:var(--mist-2);font-size:13px}.mnav .dd>button:after{display:none}
  .mnav .dd.cur>button span{box-shadow:none}
  .mnav .menu{display:block;position:static;box-shadow:none;border:0;padding:0;min-width:0;background:none}
  .mnav a.top{padding:12px 18px}
}
</style>
</head>
<body>
<header class="topbar">
  <div class="brand">
    <a class="vimp" href="/"><span class="vi sun">VI</span><span class="dp"><i></i><i></i></span><span>MP</span></a>
    <span class="btag">Docs</span>
  </div>
  <nav class="nav mnav"><button class="burger" type="button" aria-expanded="false" aria-controls="navgrp">Menu</button><div class="grp" id="navgrp"><div class="dd"><button type="button" aria-expanded="false"><span>Play</span></button><div class="menu"><a href="/#instalar"><span>Install</span><small>Download the launcher and get started</small></a><a href="/#servidores"><span>Servers</span><small>Join a public server</small></a><a href="https://resources.vimp.app"><span>Resources</span><small>Scripts and themes for your server</small></a></div></div><div class="dd"><button type="button" aria-expanded="false"><span>Host</span></button><div class="menu"><a href="/host"><span>Host a server</span><small>Ports, server.cfg and the public list</small></a><a href="/maps"><span>Maps</span><small>Custom maps and new models</small></a></div></div><div class="dd cur"><button type="button" aria-expanded="false"><span>Develop</span></button><div class="menu"><a href="/docs" aria-current="page"><span>Docs</span><small>The Lua API for resources</small></a><a href="/natives"><span>Natives</span><small>Every GTA VI native, searchable</small></a><a href="/status"><span>Sync status</span><small>What already works between players</small></a><a href="https://github.com/VI-MP/VI-MP"><span>GitHub</span><small>Source code, issues and releases</small></a></div></div><a class="top" href="/#comunidad">Community</a></div></nav>
</header>

<section class="hero-bar">
  <div class="hero-inner">
    <div class="hero-top">
      <div>
        <h1>Developer Documentation</h1>
        <div class="stripe"><i></i><i></i><i></i></div>
        <p class="hero-lead">Neutral multiplayer platform reference for <strong>vimp-server</strong> and <strong>vimp.asi</strong>: Lua APIs, built-in events, console &amp; chat commands, ACE permissions, <code>server.cfg</code> convars, NUI, voice, and <code>vimp.ini</code>.</p>
      </div>
      <div class="cta-row">
        <a class="btn b1" href="/natives">Explore 6,829 Natives →</a>
        <a class="btn b2" href="/host">Hosting Guide</a>
      </div>
    </div>
    <div class="tabs" role="tablist">
      <button class="tab on" data-tab="server" role="tab" type="button">Server Reference</button>
      <button class="tab" data-tab="client" role="tab" type="button">Client Reference</button>
      <button class="tab" data-tab="natives" role="tab" type="button">Natives Guide</button>
    </div>
  </div>
</section>

<div class="layout">
  <aside class="toc-box">
    <input class="filter-in" id="filterIn" type="search" placeholder="Filter tables on this page…" autocomplete="off">
    <div class="filter-status" id="filterStatus"></div>
    <div class="toc-title">On this page</div>
    <nav class="toc-list" id="tocList"></nav>
  </aside>

  <main class="doc">
    <!-- PANELS -->
  </main>
</div>

<footer>
  <div class="stripe"><i></i><i></i><i></i></div>
  <div class="links">
    <a href="/">vimp.app</a>
    <a href="/natives">Natives Reference</a>
    <a href="/host">Hosting Guide</a>
    <a href="https://resources.vimp.app">Resources</a>
    <a href="https://github.com/VI-MP/VI-MP/tree/develop/docs">Markdown source on GitHub</a>
  </div>
  <p>VI:MP is an independent community project, not affiliated with Rockstar Games or Take-Two. Built automatically from <code>VI-MP/VI-MP/docs</code>.</p>
</footer>

<script>
(function(){
  const TOCS = __TOCS_JSON__;
  let active = "server";

  function setTab(tab, keepScroll) {
    if (!TOCS[tab]) tab = "server";
    active = tab;
    document.querySelectorAll(".tab").forEach((b) => b.classList.toggle("on", b.dataset.tab === tab));
    document.querySelectorAll(".doc-panel").forEach((p) => p.classList.toggle("on", p.id === "panel-" + tab));
    const list = TOCS[tab] || [];
    document.getElementById("tocList").innerHTML = list.map(([id, title]) => `<a href="#${id}">${title}</a>`).join("");
    applyFilter();
    if (!keepScroll) window.scrollTo({ top: 0, behavior: "instant" });
  }

  function applyFilter() {
    const q = document.getElementById("filterIn").value.trim().toLowerCase();
    const panel = document.getElementById("panel-" + active);
    const rows = panel.querySelectorAll("tbody tr");
    let shown = 0;
    rows.forEach((tr) => {
      const hit = !q || tr.textContent.toLowerCase().includes(q);
      tr.classList.toggle("dim", !hit);
      if (hit) shown++;
    });
    document.getElementById("filterStatus").textContent = q ? `${shown} matching table row${shown === 1 ? "" : "s"}` : "";
  }

  function syncFromHash() {
    const h = (location.hash || "").replace(/^#/, "");
    if (!h) { setTab("server", true); return; }
    if (h.startsWith("tab=")) {
      const t = h.slice(4).split("#")[0];
      setTab(t, false);
      return;
    }
    for (const tab of Object.keys(TOCS)) {
      if (h === tab) { setTab(tab, false); return; }
      if (h.startsWith(tab + "-")) {
        setTab(tab, true);
        const el = document.getElementById(h);
        if (el) el.scrollIntoView();
        return;
      }
    }
  }

  document.querySelector(".tabs").addEventListener("click", (e) => {
    const b = e.target.closest("[data-tab]");
    if (!b) return;
    history.replaceState(null, "", "#tab=" + b.dataset.tab);
    setTab(b.dataset.tab, false);
  });

  document.getElementById("filterIn").addEventListener("input", applyFilter);
  window.addEventListener("hashchange", syncFromHash);
  syncFromHash();
})();
</script>
<script>
// The menu (see .mnav in the style): a group opens on hover, and on click or Enter for touch screens and keyboards;
// a click elsewhere or Escape closes it. On a narrow screen the Menu button shows every group at once.
(function(){var nav=document.querySelector(".mnav");if(!nav)return;var dds=nav.querySelectorAll(".dd"),burger=nav.querySelector(".burger");
function shut(except){dds.forEach(function(d){if(d!==except){d.classList.remove("open");d.firstElementChild.setAttribute("aria-expanded","false")}})}
dds.forEach(function(d){var b=d.firstElementChild;b.addEventListener("click",function(e){e.stopPropagation();var o=!d.classList.contains("open");shut(d);d.classList.toggle("open",o);b.setAttribute("aria-expanded",o)});
  d.addEventListener("focusout",function(e){if(!d.contains(e.relatedTarget)){d.classList.remove("open");b.setAttribute("aria-expanded","false")}})});
burger.addEventListener("click",function(e){e.stopPropagation();var o=!nav.classList.contains("open");nav.classList.toggle("open",o);burger.setAttribute("aria-expanded",o)});
document.addEventListener("click",function(e){if(!nav.contains(e.target)){shut();nav.classList.remove("open");burger.setAttribute("aria-expanded","false")}});
document.addEventListener("keydown",function(e){if(e.key==="Escape"){shut();nav.classList.remove("open");burger.setAttribute("aria-expanded","false")}});
nav.querySelectorAll(".menu a").forEach(function(a){a.addEventListener("click",function(){shut();nav.classList.remove("open")})});})();
</script></body>
</html>
"""


def main():
    local_dir = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else None
    panels_html = []
    tocs: dict[str, list[list[str]]] = {}

    for tab_id, _title, filename in DOCS:
        md = read_doc(local_dir, filename)
        if md is None:
            if local_dir is None and (ROOT / "public" / "docs.html").is_file():
                print(f"note: remote {filename} not yet available at {REPO}@{REF}; keeping checked-in public/docs.html")
                return
            raise SystemExit(f"Could not read {filename} from {local_dir or RAW}")
        body_html, toc = md_to_html(md, tab_id)
        tocs[tab_id] = [[hid, html.escape(t)] for hid, t in toc]
        cls = "doc-panel on" if tab_id == "server" else "doc-panel"
        panels_html.append(f'<section class="{cls}" id="panel-{tab_id}">\n{body_html}\n</section>')

    import json
    page = TEMPLATE.replace("<!-- PANELS -->", "\n".join(panels_html)).replace(
        "__TOCS_JSON__", json.dumps(tocs, ensure_ascii=False)
    )
    out_html = ROOT / "public" / "docs.html"
    old = out_html.read_text(encoding="utf-8") if out_html.is_file() else ""
    out_html.write_text(page, encoding="utf-8", newline="\n")
    print(f"public/docs.html: {'changed' if page != old else 'already up to date'} ({local_dir or f'{REPO}@{REF}'})")

    # Refresh public/data/natives-*.json: from VI-MP/natives first, then the main repo's docs/ (or the local docs/
    # directory given), keeping the checked-in files when neither has a whole catalog.
    data_dir = ROOT / "public" / "data"
    data_dir.mkdir(parents=True, exist_ok=True)
    for jf in ("natives-named.json", "natives-unnamed.json"):
        sources = [(f"{local_dir}", lambda: read_doc(local_dir, jf))] if local_dir is not None else [
            (f"{NATIVES_REPO}@{NATIVES_REF}", lambda: fetch(NATIVES_RAW + jf)),
            (f"{REPO}@{REF}", lambda: read_doc(None, jf)),
        ]
        for where, get in sources:
            raw = get()
            if raw and whole_catalog(raw):
                (data_dir / jf).write_text(raw, encoding="utf-8", newline="\n")
                print(f"public/data/{jf}: updated from {where} ({len(raw)//1024} KB)")
                break
            if raw:
                print(f"note: {jf} from {where} is not a whole catalog; not used", file=sys.stderr)
        else:
            print(f"note: public/data/{jf}: no source had it; keeping the checked-in file", file=sys.stderr)


if __name__ == "__main__":
    main()
