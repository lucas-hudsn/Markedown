"""H6: linter diagnostics as an exporter checklist. Adds to research/designspecs/export-profile.md: split by generator,
warnings per file, which component kinds fail contrast, how far below 4.5:1 they are, which unknown properties people write.

Usage: python -I utility_h6_lint.py <dataset_dir> <cache_dir> <out.json>
"""
import collections, json, os, re, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from utility_common import hex_colors, is_m3, load, safe_dir_file, safe_file_path

ds, cache, out_path = sys.argv[1:4]
stratum = {r["sha"]: ("m3" if is_m3(hex_colors(r)) else "authored") for r in load(cache)}
seen = set()
rule = {"m3": collections.Counter(), "authored": collections.Counter()}
n = collections.Counter(); wpf = {"m3": [], "authored": []}
templ = collections.defaultdict(collections.Counter)
contrast_comp = collections.Counter(); contrast_vals = []; contrast_files = 0
broken = collections.Counter(); typo_props = collections.Counter(); ignored = collections.Counter(); orphan_names = collections.Counter(); unknown = collections.Counter()
with safe_dir_file(ds, "files.jsonl").open(encoding="utf-8") as _fh:
    for line in _fh:
        r = json.loads(line)
        if r["sha256"] in seen: continue
        seen.add(r["sha256"])
        s = stratum.get(r["sha256"], "authored"); n[s] += 1
        ws = [d for d in r["linter_diagnostics"] if d.get("severity") == "warning"]
        wpf[s].append(len(ws))
    had_contrast = False
    for rid in {(d.get("rule") or "(typography property)") + "|" + d.get("severity", "") for d in r["linter_diagnostics"]}:
        rule[s][rid] += 1
    for d in ws:
        msg = d.get("message", ""); rid = d.get("rule") or "(typography property)"
        t = re.sub(r"'[^']*'|\"[^\"]*\"|`[^`]*`", "<x>", msg); t = re.sub(r"#[0-9a-fA-F]{3,8}", "<hex>", t); t = re.sub(r"\d+(\.\d+)?", "<n>", t)
        templ[rid][t[:140]] += 1
        if rid == "contrast-ratio":
            had_contrast = True
            m = re.search(r"(\d+(?:\.\d+)?):1", msg)
            if m: contrast_vals.append(float(m.group(1)))
            c = (d.get("path") or "").split(".")[-1].lower()
            if c:
                kind_ = ("disabled state" if "disabled" in c else "hover/active/focus state" if re.search(r"hover|active|pressed|focus|selected", c)
                         else "button-primary / cta" if re.search(r"button.*primary|primary.*button|cta|btn-primary", c) else "button (other)" if "button" in c or "btn" in c
                         else "badge/chip/tag/status" if re.search(r"badge|chip|tag|pill|status|alert|toast", c) else "input/field" if re.search(r"input|field|search|select|textarea", c)
                         else "nav/tab/link" if re.search(r"nav|tab|link|menu|sidebar", c) else "card/panel/surface" if re.search(r"card|panel|surface|hero|banner|footer|header|section", c) else "other")
                contrast_comp[kind_] += 1
        else:
            seg = (d.get("path") or "").split(".")
            if rid == "broken-ref" and seg: broken[seg[-1][:30] if not seg[-1].isdigit() else "(list index)"] += 1
            elif rid == "(typography property)" and seg: typo_props[seg[-1][:30] if not seg[-1].isdigit() else "(list index / string split)"] += 1
            elif rid == "token-like-ignored" and seg: ignored[seg[0][:30]] += 1
            elif rid == "unknown-key" and seg: unknown[seg[0][:30]] += 1
            elif rid == "orphaned-tokens" and seg: orphan_names[seg[-1][:30]] += 1
    contrast_files += had_contrast
res = {"unique_files": dict(n),
       "files_with_rule_pct": {s: [[k, round(100 * c / n[s], 1)] for k, c in rule[s].most_common(16)] for s in rule},
       "warnings_per_file": {s: {"zero_pct": round(100 * float(np.mean(np.array(v) == 0)), 1), "p50_p75_p90_p99": np.quantile(v, [.5, .75, .9, .99]).tolist()} for s, v in wpf.items()},
       "message_templates": {k: v.most_common(4) for k, v in templ.items()},
       "contrast_ratio": {"files": contrast_files, "failing_pairs": len(contrast_vals), "ratio_p10_25_50_75_90": np.quantile(contrast_vals, [.1, .25, .5, .75, .9]).round(2).tolist() if contrast_vals else None,
                          "share_between_3_and_4.5_pct": round(100 * float(np.mean((np.array(contrast_vals) >= 3) & (np.array(contrast_vals) < 4.5))), 1) if contrast_vals else None,
                          "share_below_2_pct": round(100 * float(np.mean(np.array(contrast_vals) < 2)), 1) if contrast_vals else None,
                          "by_component_kind_pct": [[k, round(100 * c / sum(contrast_comp.values()), 1)] for k, c in contrast_comp.most_common()]},
       "broken_ref_last_segment_top": broken.most_common(15), "unknown_typography_props_top": typo_props.most_common(12), "token_like_ignored_top": ignored.most_common(15), "unknown_key_top": unknown.most_common(10), "orphaned_colour_names_top": orphan_names.most_common(25)}
safe_file_path(out_path).write_text(json.dumps(res, indent=1), encoding="utf-8")
for k, v in res.items(): print("##", k, json.dumps(v)[:2200], "\n")
