"""H7: use the corpus as a stress test for the fixed thresholds and assumptions in onboarding/src/lib/analyze.ts.

Usage: python -I utility_h7_calibration.py <dataset_dir> <cache_dir> <out.json>

Each number answers: "in how many real design systems would this assumption be wrong?" Authored files only
(Material-3 generator output is reported separately where it matters). One file per repository group.
"""
import collections, json, math, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from utility_common import _lin, font_class, hex_colors, hue_diff, is_m3, load, oklch, repo_groups, rgb, safe_dir_file, safe_file_path

ds, cache, out_path = sys.argv[1:4]
PERMISSIVE = {"MIT", "Apache-2.0", "BSD-2-Clause", "BSD-3-Clause", "ISC", "CC0-1.0", "Unlicense", "0BSD", "CC-BY-4.0", "MPL-2.0"}
lic = {}
with safe_dir_file(ds, "repositories.jsonl").open(encoding="utf-8") as _fh:
    for line in _fh:
        r = json.loads(line); lic[r["repo_id"]] = r.get("license_spdx_id")


def lab(h):
    r, g, b = (_lin(x) for x in rgb(h))
    X = (0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / 0.95047; Y = 0.2126729 * r + 0.7151522 * g + 0.0721750 * b; Z = (0.0193339 * r + 0.1191920 * g + 0.9503041 * b) / 1.08883
    f = lambda t: t ** (1 / 3) if t > 216 / 24389 else (24389 / 27 * t + 16) / 116
    return 116 * f(Y) - 16, 500 * (f(X) - f(Y)), 200 * (f(Y) - f(Z))


def de00(h1, h2):
    L1, a1, b1 = lab(h1); L2, a2, b2 = lab(h2)
    C1, C2 = math.hypot(a1, b1), math.hypot(a2, b2); Cb = (C1 + C2) / 2
    G = 0.5 * (1 - math.sqrt(Cb ** 7 / (Cb ** 7 + 25 ** 7)))
    a1p, a2p = (1 + G) * a1, (1 + G) * a2
    C1p, C2p = math.hypot(a1p, b1), math.hypot(a2p, b2)
    h1p = math.degrees(math.atan2(b1, a1p)) % 360 if C1p else 0; h2p = math.degrees(math.atan2(b2, a2p)) % 360 if C2p else 0
    dLp, dCp = L2 - L1, C2p - C1p
    dh = 0 if C1p * C2p == 0 else (h2p - h1p + 180) % 360 - 180
    dHp = 2 * math.sqrt(C1p * C2p) * math.sin(math.radians(dh / 2))
    Lbp, Cbp = (L1 + L2) / 2, (C1p + C2p) / 2
    hbp = h1p + h2p if C1p * C2p == 0 else ((h1p + h2p) / 2 if abs(h1p - h2p) <= 180 else ((h1p + h2p + 360) / 2 if h1p + h2p < 360 else (h1p + h2p - 360) / 2))
    T = 1 - 0.17 * math.cos(math.radians(hbp - 30)) + 0.24 * math.cos(math.radians(2 * hbp)) + 0.32 * math.cos(math.radians(3 * hbp + 6)) - 0.20 * math.cos(math.radians(4 * hbp - 63))
    Sl = 1 + 0.015 * (Lbp - 50) ** 2 / math.sqrt(20 + (Lbp - 50) ** 2); Sc = 1 + 0.045 * Cbp; Sh = 1 + 0.015 * Cbp * T
    Rt = -2 * math.sqrt(Cbp ** 7 / (Cbp ** 7 + 25 ** 7)) * math.sin(math.radians(60 * math.exp(-(((hbp - 275) / 25) ** 2))))
    return math.sqrt((dLp / Sl) ** 2 + (dCp / Sc) ** 2 + (dHp / Sh) ** 2 + Rt * (dCp / Sc) * (dHp / Sh))


if abs(de00("#FFFFFF", "#000000") - 100) >= 0.01:
    raise ValueError("CIEDE2000 calibration self-check failed")

raw = list(load(cache)); grp = repo_groups(raw)
seen = set(); rows = []
for r in raw:
    cols = hex_colors(r); s = "m3" if is_m3(cols) else "authored"
    if (grp[r["sha"]], s) in seen: continue
    seen.add((grp[r["sha"]], s)); rows.append((r, cols, s))
A = [(r, c) for r, c, s in rows if s == "authored"]
first = lambda c, names: next((c[n] for n in names if n in c), None)
BG = ["background", "canvas", "bg", "paper"]; TX = ["on-surface", "on-background", "ink", "text", "foreground", "text-primary"]; SF = ["surface", "card", "surface-card"]
pct = lambda a, n: round(100 * a / max(1, n), 1)
c = collections.Counter(); de_bs = []; de_ps = []; mono = collections.Counter(); n_typo = 0
for r, cols in A:
    p = cols.get("primary"); bg = first(cols, BG); tx = first(cols, TX); sf = first(cols, SF); sec = cols.get("secondary"); acc = cols.get("accent") or cols.get("tertiary")
    if p:
        c["has_primary"] += 1
        Lp, Cp, Hp = oklch(p)
        c["primary_neutral_C<0.035"] += Cp < 0.035
        c["has_secondary"] += bool(sec); c["has_accent_or_tertiary"] += bool(acc); c["has_neither_secondary_nor_accent"] += not sec and not acc
        if sec:
            Ls, Cs, Hs = oklch(sec)
            c["secondary_n"] += 1; c["secondary_neutral"] += Cs < 0.035
            if Cs >= 0.035 and Cp >= 0.035:
                c["sec_chromatic_n"] += 1; d = de00(p, sec); de_ps.append(d)
                c["primary_secondary_same_hue_family(<25deg,dE<40)"] += hue_diff(Hp, Hs) < 25 and d < 40
                c["primary_secondary_dE00<5"] += d < 5
    if bg:
        c["has_bg"] += 1; Lb = oklch(bg)[0]
        c["bg_dark_L<0.5"] += Lb < 0.5
        if Lb >= 0.5: c["light_bg_n"] += 1; c["light_bg_below_L0.9"] += Lb < 0.9
        if tx and Lb >= 0.5:
            c["light_text_n"] += 1; Lt, Ct, _ = oklch(tx)
            c["text_L>=0.62"] += Lt >= 0.62; c["text_chromatic_C>=0.035"] += Ct >= 0.035
        if sf and sf != bg:
            c["bg_surface_distinct_n"] += 1; d = de00(bg, sf); de_bs.append(d)
            c["bg_surface_dE00<1.2"] += d < 1.2; c["bg_surface_dE00<2"] += d < 2; c["bg_surface_dE00<5"] += d < 5
        if sf: c["bg_and_surface_n"] += 1; c["bg_equals_surface"] += sf == bg
    typo = {k.lower(): v for k, v in r["typography"].items() if isinstance(v, dict)}
    if typo:
        n_typo += 1
        fams = [str(v.get("fontFamily") or "").split(",")[0].strip().strip("'\"") for v in typo.values()]
        m = {f for f in fams if f and font_class(f) == "mono"}
        c["has_mono_family"] += bool(m)
        for f in m: mono[f.lower()] += 1
        c["serif_heading"] += any(font_class(v.get("fontFamily")) == "serif" for k, v in typo.items() if any(t in k for t in ("display", "headline", "h1", "title", "heading")))

res = {"authored_repo_groups": len(A),
       "analyze_ts_assumptions": {
           "isNeutral C<0.035 keeps greys out of the primary/accent naming": {"n_files_with_primary": c["has_primary"], "primary_is_neutral_pct": pct(c["primary_neutral_C<0.035"], c["has_primary"]),
                                                                              "note": "a black or grey primary can never be named primary by the chromatic path"},
           "text is a dark neutral (L<0.62), background a light neutral (L>=0.9)": {"n_files_with_background": c["has_bg"], "dark_background_pct": pct(c["bg_dark_L<0.5"], c["has_bg"]),
                                                                                  "light_backgrounds_below_L0.9_pct": pct(c["light_bg_below_L0.9"], c["light_bg_n"]),
                                                                                  "text_on_light_bg_with_L>=0.62_pct": pct(c["text_L>=0.62"], c["light_text_n"]), "text_on_light_bg_chromatic_pct": pct(c["text_chromatic_C>=0.035"], c["light_text_n"])},
           "neutrals merge below dE00 2 (surface is found at dE00 >= 1.2 from background)": {"n_files_with_distinct_background_and_surface": c["bg_surface_distinct_n"], "background_equals_surface_pct": pct(c["bg_equals_surface"], c["bg_and_surface_n"]),
                                                                                           "distinct_but_dE00<1.2_pct": pct(c["bg_surface_dE00<1.2"], c["bg_surface_distinct_n"]), "distinct_but_dE00<2_pct": pct(c["bg_surface_dE00<2"], c["bg_surface_distinct_n"]),
                                                                                           "distinct_but_dE00<5_pct": pct(c["bg_surface_dE00<5"], c["bg_surface_distinct_n"]), "dE00_p10_25_50_75_90": np.quantile(de_bs, [.1, .25, .5, .75, .9]).round(2).tolist()},
           "colours in one hue family (<25 deg, dE00<40) are rivals for ONE role": {"n_files_chromatic_primary_and_secondary": c["sec_chromatic_n"], "primary_and_secondary_in_same_family_pct": pct(c["primary_secondary_same_hue_family(<25deg,dE<40)"], c["sec_chromatic_n"]),
                                                                                  "primary_secondary_dE00<5_pct": pct(c["primary_secondary_dE00<5"], c["sec_chromatic_n"]), "dE00_p10_25_50_75_90": np.quantile(de_ps, [.1, .25, .5, .75, .9]).round(1).tolist()},
           "role names by rank: primary, accent, secondary": {"files_with_primary": c["has_primary"], "also_secondary_pct": pct(c["has_secondary"], c["has_primary"]), "also_accent_or_tertiary_pct": pct(c["has_accent_or_tertiary"], c["has_primary"]),
                                                               "neither_pct": pct(c["has_neither_secondary_nor_accent"], c["has_primary"]), "secondary_is_neutral_pct": pct(c["secondary_neutral"], c["secondary_n"])},
       },
       "mono_font": {"n_files_with_typography": n_typo, "files_with_a_mono_family_pct": pct(c["has_mono_family"], n_typo), "top_families_pct_of_files_with_mono": [[k, pct(v, c["has_mono_family"])] for k, v in mono.most_common(8)],
                     "serif_heading_pct": pct(c["serif_heading"], n_typo)}}

# how many files could serve as test brands (fetched from their own repositories under their own licence)?
fx = collections.Counter()
for r, cols, s in rows:
    ok = "primary" in cols and first(cols, BG + SF) and r["typography"]
    perm = any(lic.get(i) in PERMISSIVE for i in r["repos"])
    fx[f"{s}: usable (primary + background + typography)"] += bool(ok)
    fx[f"{s}: usable + permissive repo licence"] += bool(ok and perm)
    fx[f"{s}: usable + permissive + lint-clean"] += bool(ok and perm and not r["warn"])
    if ok and perm and s == "authored":
        Lb = oklch(first(cols, BG + SF))[0]; Cp = oklch(cols["primary"])[1]
        fx["authored permissive: dark theme"] += Lb < 0.5; fx["authored permissive: neutral primary"] += Cp < 0.035
        fx["authored permissive: has Do's & Don'ts"] += bool(r["dd"])
res["test_brand_pool_repo_groups"] = dict(fx)
safe_file_path(out_path).write_text(json.dumps(res, indent=1), encoding="utf-8")
print(json.dumps(res, indent=1))
