"""H3: how do real files derive companion tokens? Output: rules with their support.

Usage: python -I utility_h3_derive.py <cache_dir> <out.json>

Counts are over one file per exact value-signature of the tokens involved, split into m3 (Material-3 generator role set)
and authored (everything else). Aggregates only.
"""
import collections, json, os, re, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from utility_common import contrast, hex_colors, hue_diff, is_m3, load, oklch, px, quantiles, repo_groups

cache, out_path = sys.argv[1:3]
raw = list(load(cache))
grp = repo_groups(raw)
recs = []
for r in raw:
    cols = hex_colors(r)
    recs.append((r, cols, "m3" if is_m3(cols) else "authored"))
# sections 4 and 5 ask "what do people pick", so they count ONE file per repository group and stratum
# (sections 1-3 ask "how is B derived from A" and count each distinct value pair once)
_seen_g = set(); per_group = []
for r, cols, s in recs:
    k = (grp[r["sha"]], s)
    if k not in _seen_g:
        _seen_g.add(k); per_group.append((r, cols, s))
res = {}
q = lambda v: quantiles(v) if len(v) >= 20 else None


def first(cols, names):
    return next((cols[n] for n in names if n in cols), None)


def pct(a, n):
    return round(100 * a / max(1, n), 1)


# ------------------------------------------------------------ 1. on-colour from its base colour
def on_rule(base_names, on_names, label):
    out = {}
    for stratum in ("m3", "authored"):
        seen = set(); c = collections.Counter(); crs = []
        for r, cols, s in recs:
            b, o = first(cols, base_names), first(cols, on_names)
            if s != stratum or not b or not o or (b, o) in seen: continue
            seen.add((b, o))
            Lo, Co, Ho = oklch(o); Lb, Cb, Hb = oklch(b)
            cr = contrast(b, o); crs.append(cr)
            cw, ck = contrast(b, "#FFFFFF"), contrast(b, "#000000")
            c["n"] += 1
            c["pure_white"] += o == "#FFFFFF"; c["pure_black"] += o == "#000000"
            c["near_white_L>0.93"] += Lo > 0.93; c["near_black_L<0.3"] += Lo < 0.3
            c["tinted_with_base_hue"] += (Co >= 0.02 and Cb >= 0.035 and hue_diff(Ho, Hb) < 30)
            c["contrast_ge_4.5"] += cr >= 4.5; c["contrast_ge_3"] += cr >= 3; c["contrast_ge_7"] += cr >= 7
            pick_max = "w" if cw >= ck else "k"                      # rule A: whichever of white/black contrasts more
            pick_white_first = "w" if cw >= 4.5 else "k"             # rule B: white if it passes AA, else black
            actual = "w" if Lo > 0.6 else "k"
            c["ruleA_max_contrast_agrees"] += pick_max == actual
            c["ruleB_white_if_AA_agrees"] += pick_white_first == actual
            c["white_chosen_although_fails_4.5"] += (actual == "w" and cw < 4.5)
        if c["n"] >= 30:
            out[stratum] = {"n_pairs": c["n"], **{k: pct(v, c["n"]) for k, v in c.items() if k != "n"}, "contrast_p10_25_50_75_90": q(crs)}
    res[label] = out

on_rule(["primary"], ["on-primary", "primary-foreground", "on-accent"], "on_primary_from_primary")
on_rule(["secondary"], ["on-secondary", "secondary-foreground"], "on_secondary_from_secondary")
on_rule(["error", "danger", "destructive"], ["on-error", "on-danger", "destructive-foreground"], "on_error_from_error")
on_rule(["background", "canvas", "bg", "paper"], ["on-background", "ink", "text", "foreground", "on-surface", "text-primary"], "text_from_background")


# ------------------------------------------------------------ 2. variants of the primary: container / hover / pressed / light / dark
def delta_rule(base_names, var_names, label):
    out = {}
    for stratum in ("m3", "authored"):
        seen = set(); dL = []; cr = []; dh = []; c = collections.Counter()
        for r, cols, s in recs:
            b, v = first(cols, base_names), first(cols, var_names)
            if s != stratum or not b or not v or (b, v) in seen or b == v: continue
            seen.add((b, v))
            Lb, Cb, Hb = oklch(b); Lv, Cv, Hv = oklch(v)
            if Cb < 0.035: c["base_neutral"] += 1; continue
            dL.append(Lv - Lb); cr.append(Cv / Cb); c["n"] += 1
            c["darker"] += Lv < Lb - 0.005; c["lighter"] += Lv > Lb + 0.005
            if Cv >= 0.02: dh.append(hue_diff(Hb, Hv)); c["same_hue_lt15"] += hue_diff(Hb, Hv) < 15
            c["bg_dark"] += (first(cols, ["background", "canvas", "bg", "surface"]) or "#FFFFFF") and oklch(first(cols, ["background", "canvas", "bg", "surface"]) or "#FFFFFF")[0] < 0.5
        if c["n"] >= 30:
            out[stratum] = {"n_pairs": c["n"], "darker_pct": pct(c["darker"], c["n"]), "lighter_pct": pct(c["lighter"], c["n"]), "same_hue_lt15_pct": pct(c["same_hue_lt15"], c["n"]),
                            "delta_L_p10_25_50_75_90": q(dL), "chroma_ratio_p10_25_50_75_90": q(cr), "abs_delta_L_median": round(float(np.median(np.abs(dL))), 3),
                            "files_with_dark_bg_pct": pct(c["bg_dark"], c["n"])}
    res[label] = out

delta_rule(["primary"], ["primary-container"], "primary_container_from_primary")
delta_rule(["primary"], ["primary-hover", "primary-hovered", "accent-hover"], "primary_hover_from_primary")
delta_rule(["primary"], ["primary-active", "primary-pressed", "primary-press"], "primary_pressed_from_primary")
delta_rule(["primary"], ["primary-dark", "primary-deep", "primary-strong"], "primary_dark_from_primary")
delta_rule(["primary"], ["primary-light", "primary-soft", "primary-subtle", "primary-muted", "primary-tint"], "primary_soft_from_primary")
delta_rule(["primary"], ["primary-disabled"], "primary_disabled_from_primary")
# hover direction depends on the theme: split by background lightness
for theme, test in (("light_bg", lambda L: L >= 0.5), ("dark_bg", lambda L: L < 0.5)):
    seen = set(); dL = []
    for r, cols, s in recs:
        b, v, bg = cols.get("primary"), first(cols, ["primary-hover", "primary-hovered"]), first(cols, ["background", "canvas", "bg", "surface"])
        if s != "authored" or not b or not v or not bg or (b, v) in seen or b == v or oklch(b)[1] < 0.035 or not test(oklch(bg)[0]): continue
        seen.add((b, v)); dL.append(oklch(v)[0] - oklch(b)[0])
    res[f"primary_hover_authored_{theme}"] = {"n_pairs": len(dL), "darker_pct": pct(sum(d < -0.005 for d in dL), len(dL)), "delta_L_p10_25_50_75_90": q(dL)}


# ------------------------------------------------------------ 3. neutrals: are greys tinted with the brand hue?
def neutral_rule(names, label):
    out = {}
    for stratum in ("m3", "authored"):
        seen = set(); c = collections.Counter(); Cs = []; Ls = []
        for r, cols, s in recs:
            v, p = first(cols, names), cols.get("primary")
            if s != stratum or not v or not p or (v, p) in seen: continue
            seen.add((v, p))
            L, C, H = oklch(v); Lp, Cp, Hp = oklch(p)
            c["n"] += 1; Cs.append(C); Ls.append(L)
            c["pure_grey_C<0.004"] += C < 0.004; c["tinted_0.004-0.035"] += 0.004 <= C < 0.035; c["coloured_C>=0.035"] += C >= 0.035
            if C >= 0.004 and Cp >= 0.035:
                c["tinted_n"] += 1; c["tint_matches_primary_hue_lt30"] += hue_diff(H, Hp) < 30
                c["tint_warm_h20-110"] += 20 <= H <= 110; c["tint_cool_h200-290"] += 200 <= H <= 290
        if c["n"] >= 30:
            out[stratum] = {"n": c["n"], "pure_grey_pct": pct(c["pure_grey_C<0.004"], c["n"]), "tinted_pct": pct(c["tinted_0.004-0.035"], c["n"]), "coloured_pct": pct(c["coloured_C>=0.035"], c["n"]),
                            "of_tinted_with_chromatic_primary": {"n": c["tinted_n"], "matches_primary_hue_pct": pct(c["tint_matches_primary_hue_lt30"], c["tinted_n"]), "warm_pct": pct(c["tint_warm_h20-110"], c["tinted_n"]), "cool_pct": pct(c["tint_cool_h200-290"], c["tinted_n"])},
                            "L_p10_25_50_75_90": q(Ls), "C_p10_25_50_75_90": q(Cs)}
    res[label] = out

neutral_rule(["background", "canvas", "bg", "paper"], "neutral_background")
neutral_rule(["surface", "card", "surface-card"], "neutral_surface")
neutral_rule(["on-surface", "on-background", "ink", "text", "foreground", "text-primary"], "neutral_text")
neutral_rule(["on-surface-variant", "muted", "text-muted", "text-secondary", "ink-muted", "muted-foreground"], "neutral_text_muted")
neutral_rule(["outline", "border", "hairline", "line", "outline-variant"], "neutral_border")

# secondary text and border placed between text and background
for label, names in (("text_muted_position", ["on-surface-variant", "muted", "text-muted", "text-secondary", "ink-muted", "muted-foreground"]), ("border_position", ["outline-variant", "border", "hairline", "line", "outline"]), ("surface_position", ["surface", "card", "surface-card"])):
    out = {}
    for stratum in ("m3", "authored"):
        seen = set(); t = []; cr = []; dLbg = []
        for r, cols, s in recs:
            v = first(cols, names); bg = first(cols, ["background", "canvas", "bg", "paper"]); tx = first(cols, ["on-background", "on-surface", "ink", "text", "foreground", "text-primary"])
            if s != stratum or not v or not bg or not tx or (v, bg, tx) in seen: continue
            Lv, Lb, Lt = oklch(v)[0], oklch(bg)[0], oklch(tx)[0]
            if abs(Lb - Lt) < 0.3: continue
            seen.add((v, bg, tx)); t.append((Lv - Lt) / (Lb - Lt)); cr.append(contrast(v, bg)); dLbg.append(abs(Lv - Lb))
        if len(t) >= 30:
            out[stratum] = {"n": len(t), "position_0text_1background_p10_25_50_75_90": q(t), "contrast_vs_background_p10_25_50_75_90": q(cr),
                            "contrast_ge_4.5_pct": pct(sum(c >= 4.5 for c in cr), len(cr)), "contrast_ge_3_pct": pct(sum(c >= 3 for c in cr), len(cr)), "abs_delta_L_vs_background_median": round(float(np.median(dLbg)), 3)}
    res[label] = out

# ------------------------------------------------------------ 4. type scale
lvl = collections.Counter(); lvl_auth = collections.Counter(); sizes_by = collections.defaultdict(list); w_by = collections.defaultdict(list); lh_by = collections.defaultdict(list); ls_by = collections.defaultdict(list)
adj = {"m3": [], "authored": []}; nlev = {"m3": [], "authored": []}; lh_vs_size = collections.defaultdict(list); neg_track = collections.Counter()
seen = []; fam_n = {"m3": collections.Counter(), "authored": collections.Counter()}
for r, cols, s in per_group:
    typo = {k.lower(): v for k, v in r["typography"].items() if isinstance(v, dict)}
    if not typo: continue
    seen.append((s,))
    (lvl if s == "m3" else lvl_auth).update(typo.keys())
    szs = []
    for k, v in typo.items():
        sz = px(v.get("fontSize") or "")
        if not sz or not 6 <= sz <= 200: continue
        szs.append(sz); sizes_by[(s, k)].append(sz)
        try: w_by[(s, k)].append(int(float(v.get("fontWeight"))))
        except (TypeError, ValueError): pass
        m = re.match(r"^([\d.]+)\s*(px|rem|em|%)?$", str(v.get("lineHeight") or "").strip())
        if m:
            x = float(m.group(1)); u = m.group(2)
            lh = x if (u is None and x < 4) or u == "em" else x / 100 if u == "%" else x * 16 / sz if u == "rem" else x / sz
            if 0.8 <= lh <= 2.5:
                lh_by[(s, k)].append(lh)
                lh_vs_size["<=14" if sz <= 14 else "15-18" if sz <= 18 else "19-28" if sz <= 28 else "29-48" if sz <= 48 else ">48"].append(lh)
        t = str(v.get("letterSpacing") or "").strip()
        m = re.match(r"^(-?[\d.]+)\s*(em|px|rem|%)?$", t)
        if m and sz >= 32:
            x = float(m.group(1)); u = m.group(2)
            em = x if u == "em" else x / sz if u in ("px", None) else x * 16 / sz if u == "rem" else x / 100
            neg_track["big_n"] += 1; neg_track["big_negative"] += em < -0.001; ls_by["display>=32"].append(em)
    u = sorted(set(szs))
    if len(u) >= 3:
        adj[s].extend(b / a for a, b in zip(u, u[1:])); nlev[s].append(len(typo))
    fam_n[s][len({str(v.get("fontFamily")).split(",")[0].strip().strip("'\"").lower() for v in typo.values() if v.get("fontFamily")})] += 1

def lvl_table(stratum, counter, top=14):
    n_files = sum(1 for sg in seen if sg[0] == stratum)
    out = []
    for k, c in counter.most_common(top):
        sz = sizes_by[(stratum, k)]; w = w_by[(stratum, k)]; lh = lh_by[(stratum, k)]
        out.append({"name": k, "files_pct": pct(c, n_files), "size_px_mode": collections.Counter(sz).most_common(1)[0][0] if sz else None, "size_px_p25_50_75": quantiles(sz, (0.25, 0.5, 0.75)) if sz else None,
                    "weight_mode": collections.Counter(w).most_common(1)[0][0] if w else None, "line_height_median": round(float(np.median(lh)), 2) if lh else None})
    return {"n_repo_groups_with_typography": n_files, "levels": out}

res["type_scale"] = {
    "m3": lvl_table("m3", lvl), "authored": lvl_table("authored", lvl_auth),
    "adjacent_size_ratio": {s: {"n_steps": len(v), "p10_25_50_75_90": q(v), "share_1.10-1.15": pct(sum(1.10 <= x < 1.15 for x in v), len(v)), "share_1.15-1.22": pct(sum(1.15 <= x < 1.22 for x in v), len(v)),
                                "share_1.22-1.30": pct(sum(1.22 <= x < 1.30 for x in v), len(v)), "share_1.30-1.40": pct(sum(1.30 <= x < 1.40 for x in v), len(v)), "share_ge_1.4": pct(sum(x >= 1.4 for x in v), len(v))} for s, v in adj.items()},
    "levels_per_file_p25_50_75": {s: quantiles(v, (0.25, 0.5, 0.75)) for s, v in nlev.items()},
    "line_height_by_size_px": {k: {"n": len(v), "p25_50_75": quantiles(v, (0.25, 0.5, 0.75))} for k, v in lh_vs_size.items()},
    "negative_tracking_on_sizes_ge_32px_pct": pct(neg_track["big_negative"], neg_track["big_n"]), "tracking_em_ge_32px_p25_50_75": quantiles(ls_by["display>=32"], (0.25, 0.5, 0.75)),
    "font_families_per_file": {s: [[k, pct(c, sum(v.values()))] for k, c in sorted(v.items())[:5]] for s, v in fam_n.items()},
}

# ------------------------------------------------------------ 5. spacing and radius scales
for group in ("spacing", "rounded"):
    out = {}
    for stratum in ("m3", "authored"):
        seen = set(); c = collections.Counter(); names = collections.Counter(); val_by = collections.defaultdict(list); sets = collections.Counter(); allv = collections.Counter()
        for r, cols, s in per_group:
            d = {k.lower(): px(v) for k, v in r[group].items() if isinstance(v, str)}
            d = {k: v for k, v in d.items() if v is not None}
            if s != stratum or len(d) < 2: continue
            c["n"] += 1; names.update(d.keys())
            for k, v in d.items(): val_by[k].append(v)
            vals = [v for v in d.values() if 0 < v < 500]
            for v in vals: allv[v] += 1
            ints = [v for v in vals if float(v).is_integer()]
            if vals:
                c["all_mult_4"] += all(v % 4 == 0 for v in vals); c["all_mult_8"] += all(v % 8 == 0 for v in vals); c["all_mult_2"] += all(v % 2 == 0 for v in vals)
                c["vals"] += len(vals); c["vals_mult_4"] += sum(v % 4 == 0 for v in vals); c["vals_mult_8"] += sum(v % 8 == 0 for v in vals)
                c["min_is_4"] += min(vals) == 4; c["min_is_8"] += min(vals) == 8; c["min_is_2"] += min(vals) == 2
            core = ("xs", "sm", "md", "lg", "xl") if group == "spacing" else ("sm", "default", "md", "lg", "xl", "full")
            if all(k in d for k in core if k != "default" or group == "rounded"):
                sets["/".join(f"{d[k]:g}" for k in core)] += 1; c["has_core_names"] += 1
        if c["n"] < 30: continue
        out[stratum] = {
            "n_repo_groups": c["n"], "files_all_values_multiple_of_4_pct": pct(c["all_mult_4"], c["n"]), "files_all_values_multiple_of_8_pct": pct(c["all_mult_8"], c["n"]),
            "values_multiple_of_4_pct": pct(c["vals_mult_4"], c["vals"]), "values_multiple_of_8_pct": pct(c["vals_mult_8"], c["vals"]),
            "smallest_step_4_pct": pct(c["min_is_4"], c["n"]), "smallest_step_8_pct": pct(c["min_is_8"], c["n"]), "smallest_step_2_pct": pct(c["min_is_2"], c["n"]),
            "top_names": [[k, pct(v, c["n"]), collections.Counter(val_by[k]).most_common(1)[0][0], quantiles(val_by[k], (0.25, 0.5, 0.75))] for k, v in names.most_common(14)],
            "core_names": "/".join(core), "files_with_all_core_names_pct": pct(c["has_core_names"], c["n"]), "top_core_value_sets": [[k, pct(v, c["has_core_names"])] for k, v in sets.most_common(6)],
            "top_values_px": [[k, pct(v, c["n"])] for k, v in allv.most_common(12)],
        }
    res[f"{group}_scale"] = out

# ------------------------------------------------------------ 6. do the one-parameter rules actually predict? (authored, distinct triples)
def rule_error(names, t_rule, label):
    seen = set(); e_rule = []; e_const = []; Ls = []
    trip = []
    for r, cols, s in recs:
        v = first(cols, names); bg = first(cols, ["background", "canvas", "bg", "paper"]); tx = first(cols, ["on-background", "on-surface", "ink", "text", "foreground", "text-primary"])
        if s != "authored" or not v or not bg or not tx or (v, bg, tx) in seen: continue
        Lv, Lb, Lt = oklch(v)[0], oklch(bg)[0], oklch(tx)[0]
        if abs(Lb - Lt) < 0.3: continue
        seen.add((v, bg, tx)); trip.append((Lv, Lb, Lt))
    med = float(np.median([x[0] for x in trip]))
    for Lv, Lb, Lt in trip:
        e_rule.append(abs(Lt + t_rule * (Lb - Lt) - Lv)); e_const.append(abs(med - Lv))
    res.setdefault("rule_checks_authored", {})[label] = {"n": len(trip), "rule": f"L = L_text + {t_rule} * (L_background - L_text)", "median_abs_L_error_rule": round(float(np.median(e_rule)), 3),
                                                           "median_abs_L_error_constant_median": round(float(np.median(e_const)), 3), "within_0.05_L_rule_pct": pct(sum(e < 0.05 for e in e_rule), len(e_rule)),
                                                           "within_0.05_L_constant_pct": pct(sum(e < 0.05 for e in e_const), len(e_const))}

rule_error(["on-surface-variant", "muted", "text-muted", "text-secondary", "ink-muted", "muted-foreground"], 0.38, "secondary_text")
rule_error(["outline-variant", "border", "hairline", "line", "outline"], 0.88, "border")

# ------------------------------------------------------------ 7. the missing middle heading: h2 from h1 and body
for label, (hi, mid, lo) in (("h1/h2/body", ("h1", "h2", "body")), ("headline-lg/md + body-md", ("headline-lg", "headline-md", "body-md")), ("display/headline/body", ("display", "headline", "body"))):
    ts = []; ratio = []; e_geo = []; e_rule = []; e_fixed = []
    for r, cols, s in per_group:
        typo = {k.lower(): v for k, v in r["typography"].items() if isinstance(v, dict)}
        if not all(k in typo for k in (hi, mid, lo)): continue
        a, b, c3 = (px(typo[k].get("fontSize") or "") for k in (hi, mid, lo))
        if not a or not b or not c3 or not (a > b > c3 > 6): continue
        t = np.log(b / c3) / np.log(a / c3); ts.append(t); ratio.append(b / a)
    if len(ts) < 50: continue
    tm = float(np.median(ts)); rm = float(np.median(ratio))
    res.setdefault("middle_heading", {})[label] = {"n_repo_groups": len(ts), "h2_over_h1_p25_50_75": quantiles(ratio, (0.25, 0.5, 0.75)), "log_position_between_body_and_h1_p25_50_75": quantiles(ts, (0.25, 0.5, 0.75)),
                                                    "rule": f"h2 = body * (h1/body)^{tm:.2f}", "within_10pct_of_true_by_rule_pct": pct(sum(abs(t - tm) * 0 == 0 and abs(np.exp((tm - t)) - 1) < 2 for t in ts), len(ts))}
    # honest error: relative error of h2 predicted by the two candidate rules
    errs_pos = []; errs_ratio = []
    for r, cols, s in per_group:
        typo = {k.lower(): v for k, v in r["typography"].items() if isinstance(v, dict)}
        if not all(k in typo for k in (hi, mid, lo)): continue
        a, b, c3 = (px(typo[k].get("fontSize") or "") for k in (hi, mid, lo))
        if not a or not b or not c3 or not (a > b > c3 > 6): continue
        errs_pos.append(abs(c3 * (a / c3) ** tm / b - 1)); errs_ratio.append(abs(a * rm / b - 1))
    d = res["middle_heading"][label]; del d["within_10pct_of_true_by_rule_pct"]
    d["median_rel_error_log_position_rule_pct"] = round(100 * float(np.median(errs_pos)), 1); d["median_rel_error_fixed_ratio_rule_pct"] = round(100 * float(np.median(errs_ratio)), 1)
    d["within_10pct_log_position_rule_pct"] = pct(sum(e < 0.10 for e in errs_pos), len(errs_pos)); d["within_10pct_fixed_ratio_rule_pct"] = pct(sum(e < 0.10 for e in errs_ratio), len(errs_ratio))

from utility_common import safe_file_path as _safe_file_path
_safe_file_path(out_path).write_text(json.dumps(res, indent=1), encoding="utf-8")
for k, v in res.items(): print("##", k, json.dumps(v)[:2600], "\n")
