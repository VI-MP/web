#!/usr/bin/env python3
"""public/data/natives-profiles.json: how the story scripts use the natives that have no name yet.

    python3 tools/build-profiles.py unnamed-native-profiles.json

The input is a contributor's list of {hash, namespace, arg_cells, return_cells, calls, scripts, top_scripts,
nearby_natives}. vimp.app/natives shows it on each unnamed native's page, to help find out what it does. Run it by hand
when a new list comes; the deploy only publishes the result.

- A native that is not in the catalog, or that has a name by now, is left out.
- A row whose argument cells are not those of the catalog's signature stops the build: it is another game build's list.
- A neighbour is kept only when VI:MP's own catalog has that name. The others are counted, not published: they come from
  references with no licence to copy.
"""
import json
import pathlib
import sys

DATA = pathlib.Path(__file__).resolve().parent.parent / "public" / "data"
CELLS = {"entity": 2, "vector3": 2, "cells3": 3}  # every other type is one cell


def main():
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    rows = json.loads(pathlib.Path(sys.argv[1]).read_text(encoding="utf-8-sig"))
    named = json.loads((DATA / "natives-named.json").read_text(encoding="utf-8"))["natives"]
    unnamed = {int(r["id"], 16): r for r in json.loads((DATA / "natives-unnamed.json").read_text(encoding="utf-8"))}
    ours = {}
    for r in named:
        ours.setdefault(r["g"].lstrip("_"), []).append(r["n"])

    out, skipped, dropped, wrong = {}, 0, set(), []
    for row in rows:
        nid = int(row["hash"], 16)
        rec = unnamed.get(nid)
        if rec is None:
            skipped += 1
            continue
        if sum(CELLS.get(t, 1) for t in rec["p"]) != row["arg_cells"]:
            wrong.append(row["hash"])
            continue
        near = []
        for full in row["nearby_natives"]:
            name = ours.get(full.split(".")[-1].lstrip("_"), [])
            if len(name) == 1:
                near.append(name[0])
            else:
                dropped.add(full)
        entry = {"c": int(row["calls"]), "s": int(row["scripts"])}
        if row["top_scripts"]:
            entry["t"] = [str(s) for s in row["top_scripts"]]
        if near:
            entry["near"] = near
        out[f"0x{nid:016X}"] = entry
    if wrong:
        sys.exit(f"{len(wrong)} rows do not match the catalog's signatures: {', '.join(wrong[:10])}")

    text = json.dumps(dict(sorted(out.items())), separators=(",", ":"), ensure_ascii=False)
    (DATA / "natives-profiles.json").write_text(text + "\n", encoding="utf-8", newline="\n")
    print(f"public/data/natives-profiles.json ({len(text) // 1024} KB): {len(out)} natives, {skipped} left out (named or "
          f"unknown), {sum('near' in e for e in out.values())} with neighbours, {len(dropped)} neighbour names not in our catalog")


if __name__ == "__main__":
    main()
