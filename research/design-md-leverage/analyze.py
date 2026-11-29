#!/usr/bin/env python3
"""What the DesignSpecs corpus says about DESIGN.md as a brand source. Prints findings as JSON.

Run from the repo root:  python3 research/design-md-leverage/analyze.py [path/to/DesignSpecs/dataset]
"""
import collections, csv, json, os, re, statistics, sys, yaml
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "sector-design-md"))
from build import features, hexrgb, hue_bucket  # noqa: E402

DS = sys.argv[1] if len(sys.argv) > 1 else os.path.join(HERE, "..", "..", "..", "DesignSpecs", "dataset")
HEX = re.compile(r"#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b")


def norm_hex(h):
    h = h.lower().lstrip("#")
    return "#" + ("".join(c * 2 for c in h) if len(h) == 3 else h)


def dist(a, b):
    return sum((x - y) ** 2 for x, y in zip(hexrgb(a), hexrgb(b))) ** 0.5 * 255


def clusters(hexes, tol=24):
    """Greedy grouping: colours closer than `tol` in RGB count as the same colour."""
    out = []
    for h, n in collections.Counter(hexes).most_common():
        for c in out:
            if dist(c[0], h) < tol:
                c[1] += n
                break
        else:
            out.append([h, n])
    return out


def main():
    companies = {r["name"].lower(): r for r in csv.DictReader(open(os.path.join(HERE, "..", "sector-design-md", "companies.csv")))}
    repos = {}
    for line in open(os.path.join(DS, "repositories.jsonl")):
        d = json.loads(line); repos[d["repo_id"]] = d

    seen, n_files = {}, 0
    sha_repos = collections.defaultdict(set)
    brand = collections.defaultdict(dict)   # brand name -> sha -> brand hex
    stats = collections.Counter(); rule = collections.Counter(); warn_per = []
    prose_only, prose_n, n_colors = [], 0, []
    topic = collections.Counter(); fonts = collections.Counter(); m3 = 0
    single_repo = collections.Counter()
    for line in open(os.path.join(DS, "files.jsonl")):
        d = json.loads(line); n_files += 1
        sha_repos[d["sha256"]].add(d["repo_id"])
        if d["sha256"] in seen:
            continue
        seen[d["sha256"]] = 1
        t = d["content"]
        fm = re.match(r"^---\n(.*?)\n---", t, re.S)
        if not fm:
            continue
        try:
            y = yaml.safe_load(fm.group(1))
        except Exception:
            continue
        if not isinstance(y, dict):
            continue
        stats["parsed"] += 1
        body = t[fm.end():]; low = body.lower()
        f = features(y)
        rules = {x.get("rule") for x in d["linter_diagnostics"] if x["severity"] == "warning"}
        for r in rules:
            rule[r or "unrecognised property"] += 1
        warn_per.append(sum(x["severity"] == "warning" for x in d["linter_diagnostics"]))
        # the file against itself: hex values the prose uses that no token declares
        col = y.get("colors") if isinstance(y.get("colors"), dict) else {}
        declared = {norm_hex(m.group(0)) for v in col.values() for m in [HEX.search(str(v))] if m}
        inprose = {norm_hex(h) for h in HEX.findall(body)}
        if declared and inprose:
            prose_n += 1
            stray = {h for h in inprose if all(dist(h, x) >= 6 for x in declared)}
            prose_only.append(len(stray))
            if stray:
                stats["prose_uses_undeclared_colour"] += 1
        n_colors.append(len(col))
        keys = {str(k).lower() for k in col}
        if {"primary-container", "on-primary-container", "surface-container-high", "outline-variant"} <= keys:
            m3 += 1
        if f["font"]:
            fonts[f["font"].lower()] += 1
        for k, pat in {
            "logo rules (a heading or token)": r"^#{1,4}.*\blogo", "voice or tone (a heading)": r"^#{1,4}.*\b(voice|tone|copy|writing)\b",
            "do's and don'ts": r"^#{1,4}.*\bdo'?s?\b.*\bdon'?t", "a good and a bad example side by side": r"(?s)(✅|✓).{0,400}(❌|✗)|\bgood:.{0,300}\bbad:",
            "print, PDF or a paper format": r"\b(pdf|print(ed|ing)?|letterhead|a4|din 5008|cmyk|bleed)\b",
            "invoice, offer or quote": r"\b(invoice|quotation|rechnung|angebot|letterhead)\b",
            "email": r"\bemail\b", "slides or presentation": r"\b(slide deck|presentation|pitch deck|powerpoint|keynote)\b",
            "a version or a date of the file": None, "where a value comes from (source, evidence)": r"\b(evidence|observed|captured|measured|source:|provenance)\b",
            "accessibility (WCAG, contrast)": r"\b(wcag|contrast ratio)\b",
        }.items():
            hit = ("version" in y or "captured_at" in y or "updated" in y) if pat is None else re.search(pat, low, re.M)
            if hit:
                topic[k] += 1
        name = re.sub(r"[\s_-]*(design[\s_-]*(system|analysis|language|inspiration)?|inspired|style|brand)\b.*$", "", str(y.get("name", "")).strip().lower()).strip(" -_")
        prim = HEX.search(str({str(k).lower(): v for k, v in col.items()}.get("primary", "")))
        if name in companies and prim:
            brand[name][d["sha256"]] = norm_hex(prim.group(0))
        if any(norm_hex(m.group(0)) in ("#0000ee", "#551a8b") for v in col.values() for m in [HEX.search(str(v))] if m):
            stats["browser_default_link_colour_as_token"] += 1

    U = stats["parsed"]
    pct = lambda n, of=None: round(100 * n / (of or U), 1)
    dup_files = sum(1 for _ in seen)  # unique
    cross = sum(1 for s, r in sha_repos.items() if len(r) >= 2)
    res = {"unique_files_parsed": U, "files": n_files,
           "copies": {"files_that_are_a_copy_of_another": n_files - len(seen), "share_pct": pct(n_files - len(seen), n_files),
                      "contents_found_in_2_or_more_repos": cross, "max_repos_for_one_content": max(len(r) for r in sha_repos.values())},
           "lint": {"unique_files_with_any_warning_pct": pct(sum(w > 0 for w in warn_per)), "median_warnings": statistics.median(warn_per),
                    "share_of_files_per_rule_pct": {k: pct(v) for k, v in rule.most_common(6)}},
           "file_against_itself": {"files_with_colours_in_tokens_and_prose": prose_n,
                                   "prose_uses_a_colour_no_token_declares_pct": pct(stats["prose_uses_undeclared_colour"], prose_n),
                                   "median_undeclared_colours_in_those": statistics.median([x for x in prose_only if x])},
           "generic": {"material_3_role_palette_pct": pct(m3), "files_naming_a_font": sum(fonts.values()),
                       "top_fonts_pct_of_those": {k: pct(v, sum(fonts.values())) for k, v in fonts.most_common(5)}},
           "browser_default_link_colour_declared_as_a_token": {"files": stats["browser_default_link_colour_as_token"], "pct": pct(stats["browser_default_link_colour_as_token"])},
           "what_files_cover_pct": {k: pct(v) for k, v in topic.most_common()}}
    rows = []
    for name, shas in brand.items():
        if len(shas) < 5:
            continue
        cl = clusters(list(shas.values()))
        hues = collections.Counter(hue_bucket(hexrgb(h)) for h in shas.values())
        rows.append({"brand": companies[name]["name"], "independent_files": len(shas), "different_primary_colours": len(cl),
                     "most_common": cl[0][0], "share_of_most_common_pct": round(100 * cl[0][1] / len(shas)),
                     "colours": [f"{h} ×{n}" for h, n in cl[:6]]})
    rows.sort(key=lambda r: -r["independent_files"])
    res["same_brand_many_files"] = {"brands_with_5_or_more_different_files": len(rows),
                                    "brands_where_files_disagree_on_primary": sum(r["different_primary_colours"] > 1 for r in rows),
                                    "median_share_agreeing_with_most_common_pct": statistics.median(r["share_of_most_common_pct"] for r in rows),
                                    "brands": rows[:25]}
    json.dump(res, open(os.path.join(HERE, "findings.json"), "w"), indent=1, ensure_ascii=False)
    print(json.dumps(res, indent=1, ensure_ascii=False))


if __name__ == "__main__":
    main()
