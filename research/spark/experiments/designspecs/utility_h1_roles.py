"""H1: can colour VALUES alone predict colour ROLES better than a hand-written heuristic?

Usage: python -I utility_h1_roles.py <cache_dir> <out.json>

Per file: one colour per canonical role (synonym map below), names hidden, order shuffled. Features are value-only and
relative to the colours of the same file. Four methods: the brief's baseline, hand-written rules, a 72-number prior table
(what a priors.json could hold) and gradient boosting. 5-fold GroupKFold; a group = files that share a repository OR the same (primary, background) pair,
so copied templates and brand clones never straddle train and test. One record per exact core-palette signature.
Strata: all / m3 (Material-3 generator role set) / authored (not m3) / authored without framework-default or mass-copied primaries.
"""
import collections, json, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from scipy.optimize import linear_sum_assignment
from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.model_selection import GroupKFold
from utility_common import FRAMEWORK_PRIMARIES, contrast, hex_colors, hue_diff, is_m3, load, oklch, quantiles, safe_file_path

cache, out_path = sys.argv[1:3]
ROLES = ["primary", "secondary", "accent", "background", "surface", "text", "text-muted", "border", "error"]
SYN = {  # canonical role -> names in priority order
    "primary": ["primary", "brand", "brand-primary", "primary-500", "primary-600"],
    "secondary": ["secondary", "brand-secondary"],
    "accent": ["accent", "tertiary", "brand-accent"],
    "background": ["background", "canvas", "bg", "paper", "page", "base"],
    "surface": ["surface", "card", "surface-card", "panel", "surface-1"],
    "text": ["on-surface", "on-background", "ink", "text", "foreground", "text-primary", "body"],
    "text-muted": ["on-surface-variant", "muted", "text-muted", "text-secondary", "ink-muted", "muted-foreground", "ink-soft", "mute"],
    "border": ["outline", "border", "hairline", "line", "rule", "divider", "outline-variant"],
    "error": ["error", "danger", "destructive"],
}
NEUTRAL_C = 0.035  # same threshold as onboarding/src/lib/color.ts isNeutral


def core(cols):
    out = {}
    for role, names in SYN.items():
        for n in names:
            if n in cols:
                out[role] = cols[n]
                break
    return out


# ---------------------------------------------------------------- load + strata
recs = []
prim_repos = collections.defaultdict(set)
for r in load(cache):
    cols = hex_colors(r)
    c = core(cols)
    if "primary" in c:
        for rp in r["repos"]:
            prim_repos[c["primary"]].add(rp)
    if len(c) >= 4 and "primary" in c and ("background" in c or "surface" in c):
        recs.append({"sha": r["sha"], "repos": r["repos"], "core": c, "all": cols, "m3": is_m3(cols), "clean": not r["warn"]})
n_raw = len(recs)
seen = set(); ded = []
for r in recs:
    sig = tuple(sorted(r["core"].items()))
    if sig not in seen:
        seen.add(sig); ded.append(r)
recs = ded
for r in recs:
    p = r["core"]["primary"]
    r["default"] = p in FRAMEWORK_PRIMARIES or len(prim_repos[p]) >= 10   # framework default or mass-copied template/brand clone

# groups: union-find over repos and the (primary, background) pair
parent = {}
def find(x):
    while parent.setdefault(x, x) != x:
        parent[x] = parent[parent[x]]; x = parent[x]
    return x
for r in recs:
    keys = [f"r{i}" for i in r["repos"]] + [f"p{r['core']['primary']}|{r['core'].get('background', r['core'].get('surface'))}"]
    a = find(keys[0])
    for k in keys[1:]:
        parent[find(k)] = a
gid = {}
for r in recs:
    r["g"] = gid.setdefault(find(f"p{r['core']['primary']}|{r['core'].get('background', r['core'].get('surface'))}"), len(gid))


# ---------------------------------------------------------------- features
def geometry(hexes):
    lch = [oklch(h) for h in hexes]
    L = np.array([x[0] for x in lch]); C = np.array([x[1] for x in lch]); H = np.array([x[2] for x in lch])
    return L, C, H


def feats(hexes):
    """Value-only features for each colour of a set, relative to the set (no names, no order)."""
    L, C, H = geometry(hexes)
    n = len(hexes)
    li, di, ci = int(L.argmax()), int(L.argmin()), int(C.argmax())
    rL = np.argsort(np.argsort(L)) / max(1, n - 1); rC = np.argsort(np.argsort(C)) / max(1, n - 1)
    n_light = int((L > 0.8).sum()); n_dark = int((L < 0.35).sum()); medL = float(np.median(L)); n_chrom = float((C >= NEUTRAL_C).sum())
    X = [[L[i], C[i], np.sin(np.radians(H[i])) * min(1, C[i] / 0.05), np.cos(np.radians(H[i])) * min(1, C[i] / 0.05),
          rL[i], rC[i], contrast(hexes[i], hexes[li]), contrast(hexes[i], hexes[di]),
          float(i == ci), float(C[i] < NEUTRAL_C), L[i] - medL, C[i] / (C.max() + 1e-6),
          hue_diff(H[i], H[ci]) if C[i] >= NEUTRAL_C else -1, n, n_light - n_dark, L.max(), L.min(), n_chrom] for i in range(n)]
    return np.array(X), L, C, H


def table_feats(hexes):
    """The 4 numbers a tiny prior table can hold per colour: position between the file's darkest and lightest colour
    (1 = background side, flipped for dark themes), chroma, chroma relative to the file's maximum, red-hue flag."""
    L, C, H = geometry(hexes)
    span = max(1e-6, L.max() - L.min()); pos = (L - L.min()) / span
    low = C < 0.06
    if (L[low] < 0.35).sum() > (L[low] > 0.8).sum(): pos = 1 - pos
    return np.stack([pos, C, C / (C.max() + 1e-6), ((H >= 10) & (H <= 40) & (C > 0.1)).astype(float)], 1)


def dumb(hexes):
    """Brief's baseline: most chromatic = primary, lightest = background, darkest = text; the rest in a fixed order."""
    L, C, _ = geometry(hexes)
    n = len(hexes); lab = [None] * n
    lab[int(L.argmax())] = "background"
    if n > 1 and lab[int(L.argmin())] is None: lab[int(L.argmin())] = "text"
    rest = [i for i in range(n) if lab[i] is None]
    chrom = sorted([i for i in rest if C[i] >= NEUTRAL_C], key=lambda i: -C[i])
    neut = sorted([i for i in rest if C[i] < NEUTRAL_C], key=lambda i: -L[i])
    for i, role in zip(chrom, ["primary", "secondary", "accent", "error"]): lab[i] = role
    for i, role in zip(neut, ["surface", "border", "text-muted"]): lab[i] = role
    return [x or "other" for x in lab]


def smart(hexes):
    """Hand-written rules without any dataset knowledge: theme detection, red = error, neutrals by distance."""
    L, C, H = geometry(hexes)
    n = len(hexes); lab = [None] * n
    lowc = [i for i in range(n) if C[i] < 0.06]
    dark = sum(L[i] < 0.35 for i in lowc) > sum(L[i] > 0.8 for i in lowc)
    pool = lowc if len(lowc) >= 2 else list(range(n))
    bg = min(pool, key=lambda i: L[i]) if dark else max(pool, key=lambda i: L[i])
    tx = max(pool, key=lambda i: L[i]) if dark else min(pool, key=lambda i: L[i])
    lab[bg] = "background"
    if tx != bg: lab[tx] = "text"
    rest = [i for i in range(n) if lab[i] is None]
    chrom = sorted([i for i in rest if C[i] >= 0.06], key=lambda i: -C[i])
    reds = [i for i in chrom if 10 <= H[i] <= 40 and C[i] > 0.12]
    if reds and len(chrom) >= 3:
        lab[reds[-1]] = "error"; chrom = [i for i in chrom if i != reds[-1]]
    for i, role in zip(chrom, ["primary", "secondary", "accent"]): lab[i] = role
    neut = [i for i in rest if lab[i] is None]
    if neut:
        s = min(neut, key=lambda i: abs(L[i] - L[bg])); lab[s] = "surface"; neut.remove(s)
    if neut:
        t = min(neut, key=lambda i: abs(L[i] - L[tx])); lab[t] = "text-muted"; neut.remove(t)
    if neut:
        b = min(neut, key=lambda i: abs(L[i] - L[bg])); lab[b] = "border"
    return [x or "other" for x in lab]


def assign(P):
    """One role per colour, each role at most once (Hungarian on -log p)."""
    rr, cc = linear_sum_assignment(-np.log(P + 1e-9))
    pred = [None] * P.shape[0]
    for a, b in zip(rr, cc): pred[a] = ROLES[b]
    return pred


def fit_table(T, y):
    """Per role: median and robust spread of the 3 continuous table features + red-flag rate + prior. 9 x 8 numbers."""
    tab = {}
    for k in range(len(ROLES)):
        t = T[y == k]
        if len(t) < 5: continue
        med = np.median(t[:, :3], 0); q1, q3 = np.quantile(t[:, :3], [.25, .75], 0)
        tab[k] = (med, np.maximum((q3 - q1) / 1.35, [0.04, 0.012, 0.06]), float(np.clip(t[:, 3].mean(), 0.02, 0.98)), len(t) / len(T))
    return tab


def table_proba(tab, T):
    P = np.full((len(T), len(ROLES)), 1e-12)
    for k, (med, sd, red, prior) in tab.items():
        z = (T[:, :3] - med) / sd
        ll = -0.5 * (z ** 2).sum(1) - np.log(sd).sum() + np.where(T[:, 3] > 0.5, np.log(red), np.log(1 - red)) + np.log(prior)
        P[:, k] = np.exp(ll - 20)
    return P / P.sum(1, keepdims=True)


def units(r, rng):
    """Unique colour values of the core roles in random order; a value that carries two roles accepts either."""
    by = collections.defaultdict(list)
    for role, h in r["core"].items(): by[h].append(role)
    hexes = list(by); rng.shuffle(hexes)
    return hexes, [by[h] for h in hexes]


# ---------------------------------------------------------------- experiment A: closed set
METHODS = ("dumb", "smart", "prior_table", "learned")

def run_closed(sub):
    """Value-level accuracy for: brief's baseline / hand rules / 72-number prior table / gradient boosting (the last two + Hungarian)."""
    rng = np.random.default_rng(0)
    rows = []
    for r in sub:
        hexes, rolesets = units(r, rng)
        rows.append((hexes, rolesets, feats(hexes)[0], table_feats(hexes)))
    groups = np.array([r["g"] for r in sub])
    res = {k: collections.Counter() for k in METHODS}
    per_role = {k: collections.Counter() for k in METHODS}; tot_role = collections.Counter()
    conf = collections.Counter()
    for tr, te in GroupKFold(n_splits=5).split(np.zeros(len(sub)), groups=groups):
        Xtr = np.vstack([rows[i][2] for i in tr]); Ttr = np.vstack([rows[i][3] for i in tr])
        ytr = np.concatenate([[ROLES.index(rs[0]) for rs in rows[i][1]] for i in tr])
        clf = HistGradientBoostingClassifier(max_iter=120, learning_rate=0.1, random_state=0).fit(Xtr, ytr)
        tab = fit_table(Ttr, ytr)
        for i in te:
            hexes, rolesets, X, T = rows[i]
            P = np.zeros((len(hexes), len(ROLES))); P[:, clf.classes_] = clf.predict_proba(X)
            preds = {"dumb": dumb(hexes), "smart": smart(hexes), "prior_table": assign(table_proba(tab, T)), "learned": assign(P)}
            pi = next(j for j, rs in enumerate(rolesets) if "primary" in rs)
            for k, p in preds.items():
                ok = [a in rs for a, rs in zip(p, rolesets)]
                res[k]["colours"] += len(ok); res[k]["correct"] += sum(ok); res[k]["files"] += 1
                res[k]["all_correct"] += all(ok); res[k]["primary_correct"] += p[pi] == "primary"
                for rs, o in zip(rolesets, ok):
                    for role in rs: per_role[k][role] += o
            for rs, a in zip(rolesets, preds["learned"]):
                for role in rs: tot_role[role] += 1
                if a not in rs: conf[f"{rs[0]}->{a}"] += 1
    out = {"files": len(sub), "groups": len(set(groups)), "unique_colour_values": res["dumb"]["colours"]}
    for k, c in res.items():
        out[k] = {"colour_acc": round(c["correct"] / c["colours"], 4), "primary_acc": round(c["primary_correct"] / c["files"], 4),
                  "whole_file_acc": round(c["all_correct"] / c["files"], 4)}
    out["per_role_recall"] = {role: {"n": tot_role[role], **{k: round(per_role[k][role] / tot_role[role], 3) for k in METHODS}} for role in ROLES if tot_role[role]}
    out["learned_top_confusions_true->pred"] = conf.most_common(8)
    return out


# ---------------------------------------------------------------- experiment B: which chromatic colour is the primary?
def run_pick_primary(sub):
    """Files with >= 2 distinct chromatic colours among primary/secondary/accent: pick the primary. This is the pipeline's
    actual decision (analyze.ts names un-declared hue families primary, accent, secondary by evidence weight)."""
    items = []
    for r in sub:
        trio = {k: r["core"][k] for k in ("primary", "secondary", "accent") if k in r["core"] and oklch(r["core"][k])[1] >= NEUTRAL_C}
        if "primary" not in trio or len(set(trio.values())) < 2 or list(trio.values()).count(trio["primary"]) > 1: continue
        ctx = list(dict.fromkeys(r["core"].values()))
        X, L, C, H = feats(ctx)
        vals = list(dict.fromkeys(trio.values())); idx = [ctx.index(v) for v in vals]
        bg = r["core"].get("background") or r["core"].get("surface")
        items.append((r["g"], vals.index(trio["primary"]), X[idx], C[idx], L[idx], np.array([contrast(v, bg) for v in vals])))
    if len(items) < 150: return {"files": len(items)}
    groups = np.array([x[0] for x in items]); hit = collections.Counter()
    order = np.random.default_rng(0)
    for tr, te in GroupKFold(n_splits=5).split(np.zeros(len(items)), groups=groups):
        Xtr = np.vstack([items[i][2] for i in tr]); ytr = np.concatenate([[int(j == items[i][1]) for j in range(len(items[i][2]))] for i in tr])
        clf = HistGradientBoostingClassifier(max_iter=120, learning_rate=0.08, random_state=0).fit(Xtr, ytr)
        for i in te:
            _, p, X, C, L, CR = items[i]
            hit["n"] += 1; hit["random"] += 1 / len(C)
            hit["most_chromatic"] += int(C.argmax()) == p
            hit["darkest"] += int(L.argmin()) == p
            hit["highest_contrast_on_background"] += int(CR.argmax()) == p
            hit["learned"] += int(clf.predict_proba(X)[:, 1].argmax()) == p
    return {"files": hit["n"], "groups": len(set(groups)), **{k: round(hit[k] / hit["n"], 4) for k in ("random", "most_chromatic", "darkest", "highest_contrast_on_background", "learned")}}


# ---------------------------------------------------------------- experiment C: find the primary among ALL colours of the file
def run_open_primary(sub):
    items = []
    for r in sub:
        vals = list(dict.fromkeys(r["all"].values()))
        if len(vals) < 5 or len(vals) > 60: continue
        X, L, C, H = feats(vals)
        bg = r["core"].get("background") or r["core"].get("surface")
        items.append((r["g"], vals.index(r["core"]["primary"]), X, C, L, np.array([contrast(v, bg) for v in vals])))
    if len(items) < 150: return {"files": len(items)}
    groups = np.array([x[0] for x in items]); hit = collections.Counter()
    for tr, te in GroupKFold(n_splits=5).split(np.zeros(len(items)), groups=groups):
        Xtr = np.vstack([items[i][2] for i in tr]); ytr = np.concatenate([[int(j == items[i][1]) for j in range(len(items[i][2]))] for i in tr])
        clf = HistGradientBoostingClassifier(max_iter=120, learning_rate=0.08, random_state=0, class_weight="balanced").fit(Xtr, ytr)
        for i in te:
            _, p, X, C, L, CR = items[i]
            chrom = np.where(C >= NEUTRAL_C)[0]
            hit["n"] += 1; hit["random"] += 1 / len(C); hit["n_colours"] += len(C)
            hit["most_chromatic"] += int(C.argmax()) == p
            hit["darkest_chromatic"] += (len(chrom) > 0 and int(chrom[L[chrom].argmin()]) == p)
            hit["chromatic_with_highest_contrast_on_bg"] += (len(chrom) > 0 and int(chrom[CR[chrom].argmax()]) == p)
            pr = clf.predict_proba(X)[:, 1]
            hit["learned_top1"] += int(pr.argmax()) == p; hit["learned_top3"] += p in np.argsort(-pr)[:3]
    return {"files": hit["n"], "mean_colours_per_file": round(hit["n_colours"] / hit["n"], 1),
            **{k: round(hit[k] / hit["n"], 4) for k in ("random", "most_chromatic", "darkest_chromatic", "chromatic_with_highest_contrast_on_bg", "learned_top1", "learned_top3")}}


# ---------------------------------------------------------------- descriptive priors
def describe(sub):
    d = {}
    for role in ROLES:
        v = [oklch(r["core"][role]) for r in sub if role in r["core"]]
        if len(v) < 30: continue
        d[role] = {"n": len(v), "L_p10_25_50_75_90": quantiles([x[0] for x in v]), "C_p10_25_50_75_90": quantiles([x[1] for x in v]),
                   "neutral_share": round(sum(x[1] < NEUTRAL_C for x in v) / len(v), 3)}
    rel = {}
    for a, b in (("primary", "secondary"), ("primary", "accent"), ("secondary", "accent")):
        hd = []
        for r in sub:
            if a in r["core"] and b in r["core"]:
                x, y = oklch(r["core"][a]), oklch(r["core"][b])
                if x[1] >= 0.06 and y[1] >= 0.06: hd.append(hue_diff(x[2], y[2]))
        if len(hd) >= 30:
            rel[f"{a}_vs_{b}"] = {"n": len(hd), "same_hue_lt15": round(sum(h < 15 for h in hd) / len(hd), 3), "analogous_15_60": round(sum(15 <= h < 60 for h in hd) / len(hd), 3),
                                  "contrasting_60_150": round(sum(60 <= h < 150 for h in hd) / len(hd), 3), "complementary_gt150": round(sum(h >= 150 for h in hd) / len(hd), 3),
                                  "median_deg": round(float(np.median(hd)), 1)}
    cr = [contrast(r["core"]["primary"], r["core"]["background"]) for r in sub if "background" in r["core"]]
    rel["primary_on_background_contrast"] = {"n": len(cr), "p10_25_50_75_90": quantiles(cr), "ge_3": round(sum(c >= 3 for c in cr) / len(cr), 3), "ge_4_5": round(sum(c >= 4.5 for c in cr) / len(cr), 3)}
    pn = [oklch(r["core"]["primary"])[1] < NEUTRAL_C for r in sub]
    rel["primary_is_neutral"] = round(sum(pn) / len(pn), 3)
    dk = [oklch(r["core"]["background"])[0] < 0.5 for r in sub if "background" in r["core"]]
    rel["dark_background"] = round(sum(dk) / max(1, len(dk)), 3)
    # is the primary the most chromatic colour of the whole file?
    mc = []
    for r in sub:
        cs = {h: oklch(h)[1] for h in set(r["all"].values())}
        mc.append(cs[r["core"]["primary"]] >= max(cs.values()) - 1e-9)
    rel["primary_is_most_chromatic_of_all_file_colours"] = round(sum(mc) / len(mc), 3)
    return {"roles": d, "relations": rel}


strata = {
    "all": recs,
    "m3_generated": [r for r in recs if r["m3"]],
    "authored": [r for r in recs if not r["m3"]],
    "authored_no_defaults": [r for r in recs if not r["m3"] and not r["default"]],
    "authored_no_defaults_clean": [r for r in recs if not r["m3"] and not r["default"] and r["clean"]],
}
res = {"_setup": {"files_with_core_roles": n_raw, "after_exact_core_palette_dedupe": len(recs), "groups": len(gid), "roles": ROLES,
                  "group_rule": "shared repository OR same (primary, background)", "cv": "5-fold GroupKFold",
                  "scoring": "per unique colour value of a file; a value that carries two roles accepts either; colour order shuffled"}}
for name, sub in strata.items():
    print("==", name, len(sub), flush=True)
    res[name] = {"describe": describe(sub)}
    if name == "all": continue
    res[name]["closed_set"] = run_closed(sub)
    print(json.dumps({k: res[name]["closed_set"][k] for k in ("files", "groups") + METHODS}), flush=True)
    res[name]["pick_primary_among_chromatic"] = run_pick_primary(sub)
    print(json.dumps(res[name]["pick_primary_among_chromatic"]), flush=True)
    if not name.startswith("m3"):
        res[name]["find_primary_among_all_file_colours"] = run_open_primary(sub)
        print(json.dumps(res[name]["find_primary_among_all_file_colours"]), flush=True)

# transfer: train on m3 generator output, test on authored_no_defaults (does generator data teach anything about real palettes?)
rng = np.random.default_rng(1)
def xy(sub):
    X, T, y, per = [], [], [], []
    for r in sub:
        hexes, rolesets = units(r, rng)
        X.append(feats(hexes)[0]); T.append(table_feats(hexes)); y.extend(ROLES.index(rs[0]) for rs in rolesets); per.append((hexes, rolesets))
    return np.vstack(X), np.vstack(T), np.array(y), per
Xm, Tm, ym, _ = xy(strata["m3_generated"])
clf = HistGradientBoostingClassifier(max_iter=120, learning_rate=0.1, random_state=0).fit(Xm, ym); tab = fit_table(Tm, ym)
c = collections.Counter()
for r in strata["authored_no_defaults"]:
    hexes, rolesets = units(r, rng)
    P = np.zeros((len(hexes), len(ROLES))); P[:, clf.classes_] = clf.predict_proba(feats(hexes)[0])
    for k, pred in (("learned", assign(P)), ("prior_table", assign(table_proba(tab, table_feats(hexes))))):
        c[k + "_n"] += len(hexes); c[k] += sum(a in rs for a, rs in zip(pred, rolesets))
res["transfer_m3_to_authored_no_defaults"] = {"train_files": len(strata["m3_generated"]), "test_files": len(strata["authored_no_defaults"]),
                                              "learned_colour_acc": round(c["learned"] / c["learned_n"], 4), "prior_table_colour_acc": round(c["prior_table"] / c["prior_table_n"], 4)}
print(res["transfer_m3_to_authored_no_defaults"])

# the prior table itself, fitted on all authored_no_defaults files (aggregates only): this is what would ship
Xa, Ta, ya, _ = xy(strata["authored_no_defaults"])
tab = fit_table(Ta, ya)
res["prior_table_authored_no_defaults"] = {ROLES[k]: {"position_median": round(float(m[0]), 3), "position_sd": round(float(sd[0]), 3), "chroma_median": round(float(m[1]), 3), "chroma_sd": round(float(sd[1]), 3),
                                                      "rel_chroma_median": round(float(m[2]), 3), "rel_chroma_sd": round(float(sd[2]), 3), "red_hue_rate": round(red, 3), "prior": round(prior, 3)} for k, (m, sd, red, prior) in tab.items()}
safe_file_path(out_path).write_text(json.dumps(res, indent=1), encoding="utf-8")
