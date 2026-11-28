"""H4: naming vocabulary per token group, counted per repository group and split by generator; value evidence for a synonym map.

Usage: python -I utility_h4_vocab.py <cache_dir> <out.json>

Differs from research/designspecs/p3_vocab.py: (a) one file per repository group, so a template copied into 200 repos
counts 200 times only if 200 unrelated repos adopted it; (b) Material-3 generator output is separated from authored files;
(c) each colour name gets a value profile (lightness position between text and background, chroma) so that a synonym
(e.g. ink -> on-surface) is backed by values, not by the word.
"""
import collections, json, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from utility_common import hex_colors, is_m3, load, oklch, repo_groups

cache, out_path = sys.argv[1:3]
raw = list(load(cache))
grp = repo_groups(raw)
seen = set(); rows = []
for r in raw:
    cols = hex_colors(r); s = "m3" if is_m3(cols) else "authored"
    k = (grp[r["sha"]], s)
    if k in seen: continue
    seen.add(k); rows.append((r, cols, s))
n = collections.Counter(s for _, _, s in rows)
names = {g: {"m3": collections.Counter(), "authored": collections.Counter()} for g in ("colors", "typography", "rounded", "spacing", "components")}
comp_props = collections.Counter(); ncomp = {"m3": [], "authored": []}; ncol = {"m3": [], "authored": []}
for r, cols, s in rows:
    for g in names:
        names[g][s].update({k.lower() for k in r[g]})
    ncomp[s].append(len(r["components"])); ncol[s].append(len(r["colors"]))
    for v in r["components"].values():
        if isinstance(v, dict): comp_props.update(v.keys())

# ---- value profile per authored colour name (light-background files only, so "position" is comparable)
CANON = {"primary": ["primary"], "background": ["background"], "surface": ["surface"], "on-surface": ["on-surface", "on-background"],
         "on-surface-variant": ["on-surface-variant"], "outline": ["outline"], "outline-variant": ["outline-variant"], "error": ["error"], "secondary": ["secondary"], "tertiary": ["tertiary"]}
prof = collections.defaultdict(lambda: {"pos": [], "C": [], "L": [], "eq": collections.Counter(), "n": 0, "with": collections.Counter()})
for r, cols, s in rows:
    bg = next((cols[k] for k in ("background", "canvas", "bg", "paper", "surface") if k in cols), None)
    tx = next((cols[k] for k in ("on-surface", "on-background", "ink", "text", "foreground", "text-primary") if k in cols), None)
    if not bg or not tx: continue
    Lb, Lt = oklch(bg)[0], oklch(tx)[0]
    if Lb < 0.7 or Lb - Lt < 0.4: continue          # light themes only
    for k, v in cols.items():
        L, C, _ = oklch(v)
        p = prof[(s, k)]; p["n"] += 1; p["L"].append(L); p["C"].append(C); p["pos"].append((L - Lt) / (Lb - Lt))
        for k2, v2 in cols.items():
            if k2 != k and v2 == v: p["eq"][k2] += 1


def summary(s, k):
    p = prof[(s, k)]
    return {"n_light_theme_groups": p["n"], "L_median": round(float(np.median(p["L"])), 3), "C_median": round(float(np.median(p["C"])), 3),
            "position_0text_1bg_median": round(float(np.median(p["pos"])), 2), "neutral_share": round(float(np.mean(np.array(p["C"]) < 0.035)), 2),
            "same_value_as_top3": [[a, round(100 * b / p["n"], 1)] for a, b in p["eq"].most_common(3)]}


canon_prof = {c: summary("m3", c) for c in CANON if prof[("m3", c)]["n"] >= 50}
auth = []
for k, c in names["colors"]["authored"].most_common(90):
    if prof[("authored", k)]["n"] < 40: continue
    sm = summary("authored", k)
    # nearest canonical Material role by (position, chroma) profile
    best = min(canon_prof, key=lambda cn: abs(canon_prof[cn]["position_0text_1bg_median"] - sm["position_0text_1bg_median"]) + 4 * abs(canon_prof[cn]["C_median"] - sm["C_median"]))
    auth.append({"name": k, "repo_groups_pct": round(100 * c / n["authored"], 1), **sm, "nearest_m3_role_by_value": best})

res = {
    "_setup": {"repo_groups": dict(n), "counting": "one file per repository group and stratum"},
    "colours_per_file_p25_50_75": {s: np.quantile(v, [.25, .5, .75]).tolist() for s, v in ncol.items()},
    "components_per_file_p25_50_75": {s: np.quantile(v, [.25, .5, .75]).tolist() for s, v in ncomp.items()},
    "files_with_components_pct": {s: round(100 * float(np.mean(np.array(v) > 0)), 1) for s, v in ncomp.items()},
    "top_names": {g: {s: [[k, round(100 * c / n[s], 1)] for k, c in names[g][s].most_common(40 if g in ("colors", "components") else 20)] for s in ("m3", "authored")} for g in names},
    "component_props": [[k, c] for k, c in comp_props.most_common(20)],
    "m3_role_value_profiles_light_theme": canon_prof,
    "authored_colour_name_profiles": auth,
}
from utility_common import safe_file_path as _safe_file_path
_safe_file_path(out_path).write_text(json.dumps(res, indent=1), encoding="utf-8")
print(json.dumps(res["_setup"])); print("colours/file", res["colours_per_file_p25_50_75"], "components/file", res["components_per_file_p25_50_75"], res["files_with_components_pct"])
for g in names:
    for s in ("m3", "authored"):
        print(f"## {g} {s}:", res["top_names"][g][s])
print("## component props", res["component_props"])
print("## m3 role profiles"); [print("  ", k, v) for k, v in canon_prof.items()]
print("## authored name profiles")
for a in auth: print("  ", a["name"], a["repo_groups_pct"], "pos", a["position_0text_1bg_median"], "C", a["C_median"], "neutral", a["neutral_share"], "->", a["nearest_m3_role_by_value"], a["same_value_as_top3"])
