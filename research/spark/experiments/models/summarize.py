"""Summarise the benchmark logs as markdown tables.

Usage
  python summarize.py regions OUT/regions.jsonl [--by model think style width schema]
  python summarize.py cascade OUT/regions.jsonl --small gemma4:12b qwen3-vl:8b --big qwen3-vl:32b [--style coords]
  python summarize.py colours OUT/colours.jsonl
  python summarize.py voice OUT/voice.jsonl
"""

from __future__ import annotations

import argparse
import collections
import json
import os
import statistics
from pathlib import Path


def load(path):
    p = Path(path)
    if ".." in p.parts:
        raise ValueError(f"Parent traversal not allowed in path: {path!r}")
    resolved = p.resolve()
    parent = resolved.parent.resolve()
    target = (parent / os.path.basename(resolved.name)).resolve()
    if not target.is_relative_to(parent) or not target.is_file():
        raise ValueError(f"Invalid input file path: {path!r}")
    return [json.loads(line) for line in target.read_text(encoding="utf-8").splitlines() if line.strip()]


def med(xs):
    xs = [x for x in xs if x is not None]
    return round(statistics.median(xs), 1) if xs else None


def regions(rows, by):
    groups = collections.defaultdict(list)
    for r in rows:
        groups[tuple(r.get(k) for k in by)].append(r)
    print("| " + " | ".join(by) + " | calls | pages | accuracy (each page once) | p50 warm s | cold s | p50 tok/s | prompt tok | valid JSON | runaway | other fail | same answer on repeats |")
    print("|" + "---|" * (len(by) + 11))
    for key, g in sorted(groups.items(), key=lambda kv: tuple(str(x) for x in kv[0])):
        firsts = {}
        for r in g:  # accuracy counts each page once (its first repeat), not once per repeat
            if r.get("key_n"):
                firsts.setdefault(r["page"], r)
        hits, n = sum(r["hits"] for r in firsts.values()), sum(r["key_n"] for r in firsts.values())
        warm = [r["wall_s"] for r in g if not r["cold"] and r["load_s"] < 1]
        cold = [r["wall_s"] for r in g if r["cold"]]
        per_page = collections.defaultdict(set)
        for r in g:
            per_page[r["page"]].add(json.dumps(r["roles"], sort_keys=True))
        stable = sum(len(v) == 1 for v in per_page.values())
        fails = collections.Counter(r["failure"] for r in g if r["failure"])
        print("| " + " | ".join(str(k) for k in key) + f" | {len(g)} | {len(per_page)} | "
              + (f"{hits}/{n} = {hits / n:.0%}" if n else "–") + f" | {med(warm)} | {med(cold)} | {med([r['tok_per_s'] for r in g])} | "
              f"{med([r['prompt_tokens'] for r in g])} | {sum(r['valid_json'] for r in g)}/{len(g)} | {fails.get('runaway', 0)}/{len(g)} | "
              f"{sum(v for k, v in fails.items() if k != 'runaway')}/{len(g)} {dict(fails) if fails else ''} | {stable}/{len(per_page)} pages |")
    print("\nPer page (hits/key, first repeat) and the regions each configuration got wrong:")
    seen = set()
    for r in rows:
        k = tuple(r.get(x) for x in by) + (r["page"],)
        if k in seen or not r.get("key_n"):
            continue
        seen.add(k)
        print(f"- {' / '.join(str(x) for x in k)}: {r['hits']}/{r['key_n']}  wrong: {r.get('wrong')}")


def cascade(rows, small, big, style):
    """Two small models label a page; where they disagree, the big model's answer is taken.

    Uses the first valid call of each model per page from the main grid (slim schema, 720 px).
    "agreed but wrong" are the errors a disagreement check can never see.
    """
    grid = [r for r in rows if r.get("tag") == "grid" and r["schema"] == "slim" and r["width"] in (720, 0)]

    def first(model, page, st):
        return next((r for r in grid if r["model"] == model and r["page"] == page and r["style"] == st and not r["failure"]), None)

    def warm(model, page, st):
        xs = [r["wall_s"] for r in grid if r["model"] == model and r["page"] == page and r["style"] == st
              and not r["cold"] and r["load_s"] < 1]
        return round(statistics.median(xs), 1) if xs else None

    pages = list(dict.fromkeys(r["page"] for r in grid if r.get("key_n")))
    print("| page | regions in key | A alone | B alone | big alone | A and B agree | disagreements | agreed but wrong | "
          "cascade accuracy | A + B warm s | big warm s |")
    print("|---|---|---|---|---|---|---|---|---|---|---|")
    for page in pages:
        a, b = first(small[0], page, style), first(small[1], page, style)
        g = first(big, page, style) or first(big, page, "som")
        if not (a and b and g):
            continue
        ids = list(a["roles"])
        n = a["key_n"]
        wrong_a, wrong_g = set(a.get("wrong", {})), set(g.get("wrong", {}))
        agree = [i for i in ids if a["roles"].get(i) == b["roles"].get(i)]
        dis = [i for i in ids if a["roles"].get(i) != b["roles"].get(i)]
        agreed_wrong = [i for i in agree if i in wrong_a]
        cascade_wrong = len(agreed_wrong) + sum(1 for i in dis if i in wrong_g)
        ta, tb = warm(small[0], page, style), warm(small[1], page, style)
        print(f"| {page} | {n} | {a['hits']}/{n} | {b['hits']}/{n} | {g['hits']}/{n} ({g['style']}) | {len(agree)}/{len(ids)} | "
              f"{len(dis)} | {len(agreed_wrong)} {agreed_wrong or ''} | {n - cascade_wrong}/{n} | {(ta or 0) + (tb or 0):.1f} | "
              f"{warm(big, page, g['style'])} |")


def colours(rows):
    groups = collections.defaultdict(list)
    for r in rows:
        groups[(r["model"], r["mode"])].append(r)
    cases = sorted({r["case"] for r in rows})
    print("| model | mode | roles right (first repeat, all cases) | " + " | ".join(cases) + " | p50 s | failures | same answer on repeats |")
    print("|---|---|---|" + "---|" * len(cases) + "---|---|---|")
    for (model, mode), g in sorted(groups.items()):
        cells, tot_h, tot_n, stable, n_cases = [], 0, 0, 0, 0
        for c in cases:
            rs = [r for r in g if r["case"] == c]
            if not rs:
                cells.append("–")
                continue
            sc = rs[0]["score"]
            tot_h += sum(sc.values())
            tot_n += len(sc)
            wrong = [k for k, v in sc.items() if not v]
            cells.append(f"{sum(sc.values())}/{len(sc)}" + (f" ({', '.join(wrong)})" if wrong else ""))
            n_cases += 1
            stable += len({json.dumps(r["answer"], sort_keys=True) for r in rs}) == 1
        fails = sum(1 for r in g if r.get("failure"))
        print(f"| {model} | {mode} | {tot_h}/{tot_n} = {tot_h / tot_n:.0%} | " + " | ".join(cells) +
              f" | {med([r['wall_s'] for r in g if r.get('load_s', 0) < 1])} | {fails}/{len(g)} | {stable}/{n_cases} |")


def voice(rows):
    groups = collections.defaultdict(list)
    for r in rows:
        groups[r["model"]].append(r)
    print("| model | calls | failures | items (non-control) | quotes verbatim strict | verbatim loose | hallucinated quotes | labels grounded in their quote | items on control texts | p50 s | p50 tok/s |")
    print("|---|---|---|---|---|---|---|---|---|---|---|")
    for model, g in sorted(groups.items()):
        real = [r for r in g if not r["control"]]
        ctrl = [r for r in g if r["control"]]
        items = sum(r["items"] for r in real)
        strict = sum(r["verbatim_strict"] for r in real)
        loose = sum(r["verbatim_loose"] for r in real)
        labels, grounded = sum(r["labels"] for r in real), sum(r["labels_grounded"] for r in real)
        fails = collections.Counter(r["failure"] for r in g if r["failure"])
        print(f"| {model} | {len(g)} | {dict(fails) if fails else 0} | {items} | {strict}/{items} | {loose}/{items} | "
              f"{items - loose}/{items} = {(items - loose) / items:.1%} | {grounded}/{labels} | "
              f"{sum(r['items'] for r in ctrl)} in {len(ctrl)} calls | {med([r['wall_s'] for r in g])} | {med([r['tok_per_s'] for r in g])} |"
              if items else f"| {model} | {len(g)} | {dict(fails)} | 0 | | | | | | | |")
    print("\nPer source (first repeat):")
    seen = set()
    for r in rows:
        k = (r["model"], r["source"])
        if k in seen:
            continue
        seen.add(k)
        print(f"- {r['model']} / {r['source']}: {r['per_field']} verbatim {r['verbatim_loose']}/{r['items']}, "
              f"grounded labels {r['labels_grounded']}/{r['labels']}, {r['wall_s']}s; not verbatim: {r['not_verbatim'][:3]}; inferred: {r['inferred_labels'][:3]}")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("what", choices=["regions", "cascade", "colours", "voice"])
    ap.add_argument("path", nargs="+")
    ap.add_argument("--by", nargs="+", default=["model", "think", "style", "width", "schema"])
    ap.add_argument("--tag", default=None)
    ap.add_argument("--small", nargs=2)
    ap.add_argument("--big")
    ap.add_argument("--style", default="coords")
    a = ap.parse_args()
    rows = [r for p in a.path for r in load(p)]
    if a.tag:
        rows = [r for r in rows if r.get("tag") == a.tag]
    if a.what == "regions":
        regions(rows, a.by)
    elif a.what == "cascade":
        cascade(rows, a.small, a.big, a.style)
    elif a.what == "colours":
        colours(rows)
    else:
        voice(rows)


if __name__ == "__main__":
    main()
