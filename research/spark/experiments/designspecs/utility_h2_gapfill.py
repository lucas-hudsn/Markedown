"""H2: can what onboarding measures predict the fields it cannot measure, better than one global default?

Usage: python -I utility_h2_gapfill.py <dataset_dir> <cache_dir> <out.json>

Inputs (all measurable by the pipeline): primary L/C/hue, primary neutral?, dark background?, heading and body font class,
body size, number of colours, sector/use-case keywords from name + description + repo description/topics.
Targets: default corner radius, spacing base unit, body font size, body line-height, h1/body ratio, adjacent type-scale ratio.
Compared against the train-fold global mode (classification) or median (regression). 5-fold GroupKFold by repository group,
one file per repository group (so a 240-copy template counts once).
"""
import collections, json, math, os, re, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from sklearn.ensemble import HistGradientBoostingClassifier, HistGradientBoostingRegressor
from sklearn.model_selection import GroupKFold
from dslib import safe_dir_file, safe_file_path
from utility_common import font_class, hex_colors, is_m3, load, oklch, px, repo_groups, FRAMEWORK_PRIMARIES

ds, cache, out_path = sys.argv[1:4]
repos = {}
with safe_dir_file(ds, "repositories.jsonl").open() as fh:
    for line in fh:
        r = json.loads(line)
        repos[r["repo_id"]] = ((r.get("description") or "") + " " + " ".join(r.get("topics") or []))[:400]

CATS = {  # same idea as research/designspecs/analyze.py, shortened
    "marketing": r"\blanding|marketing site|homepage|agency|website\b|hero section",
    "dashboard": r"\bdashboard|admin|analytics|crm\b|\berp\b|internal tool|console\b|monitoring",
    "mobile": r"\bmobile|ios\b|android|flutter|react native|swiftui",
    "commerce": r"e-?commerce|\bshop|store\b|retail|checkout|marketplace|fashion",
    "portfolio": r"portfolio|personal (site|website|brand)|\bresume\b|\bcv\b",
    "editorial": r"\bblog|editorial|magazine|news\b|publication|journal|writing",
    "ai": r"\bai\b|\bllm|chatbot|\bchat\b|agent|copilot|assistant",
    "finance": r"fintech|finance|financial|bank|crypto|trading|wallet|payment|invoice|accounting",
    "health": r"health|medical|clinic|wellness|fitness|patient|therapy",
    "education": r"education|learning|course|student|school|exam|quiz|tutor",
    "game": r"\bgame|gaming|music|video|stream|movie|entertainment",
    "devtool": r"developer tool|dev ?tool|\bcli\b|terminal|\bide\b|code editor|devtools|api\b",
    "hospitality": r"travel|hotel|booking|restaurant|food|recipe|cafe|coffee|hospitality",
    "realestate": r"real estate|property|properties|rental|housing|immobilien",
    "saas": r"productivity|task|todo|calendar|project management|kanban|workspace|saas",
    "luxury": r"luxury|premium|elegant|boutique|jewel|couture",
    "playful": r"playful|kids|children|fun\b|friendly|cute",
    "brutalist": r"brutalis|terminal|retro|pixel|cyberpunk|neon",
}
CAT_RE = {k: re.compile(v, re.I) for k, v in CATS.items()}
BODY_KEYS = ("body-md", "body", "body-base", "body-lg", "text-body", "paragraph", "body-regular", "base")
HEAD_KEYS = ("headline-lg", "h1", "headline-xl", "heading-1", "display", "display-lg", "title-lg", "heading-xl", "display-md")


def lh_ratio(v, size):
    m = re.match(r"^([\d.]+)\s*(px|rem|em|%)?$", str(v).strip())
    if not m or not size: return None
    x = float(m.group(1)); u = m.group(2)
    r = x if (u is None and x < 4) or u == "em" else x / 100 if u == "%" else x * 16 / size if u == "rem" else x / size
    return r if 0.9 <= r <= 2.5 else None


recs = list(load(cache))
grp = repo_groups(recs)
rows = []
seen_groups = set()
for r in recs:
    g = grp[r["sha"]]
    if g in seen_groups: continue          # one file per repository group
    cols = hex_colors(r)
    prim = cols.get("primary") or cols.get("brand") or cols.get("accent")
    bg = cols.get("background") or cols.get("canvas") or cols.get("surface") or cols.get("bg") or cols.get("paper")
    typo = {k.lower(): v for k, v in r["typography"].items() if isinstance(v, dict)}
    body = next((typo[k] for k in BODY_KEYS if k in typo), None) or next((v for k, v in typo.items() if "body" in k), None)
    head = next((typo[k] for k in HEAD_KEYS if k in typo), None)
    if not prim or not bg or not body: continue
    seen_groups.add(g)
    L, C, H = oklch(prim)
    bs = px(body.get("fontSize") or "")
    bs = bs if bs and 8 <= bs <= 32 else None
    hs = px((head or {}).get("fontSize") or "")
    sizes = sorted({s for s in (px(v.get("fontSize") or "") for v in typo.values()) if s and 8 <= s <= 200})
    adj = [b / a for a, b in zip(sizes, sizes[1:])]
    rnd = {k.lower(): px(v) for k, v in r["rounded"].items() if isinstance(v, str)}
    radius = next((rnd[k] for k in ("default", "md", "base", "sm") if rnd.get(k) is not None), None)
    sp = sorted(x for x in (px(v) for v in r["spacing"].values() if isinstance(v, str)) if x and 0 < x <= 128)
    base = None
    if sp:
        ints = [int(round(x)) for x in sp if abs(x - round(x)) < 0.01]
        if len(ints) >= 3:
            base = 8 if sum(i % 8 == 0 for i in ints) / len(ints) >= 0.8 else 4 if sum(i % 4 == 0 for i in ints) / len(ints) >= 0.8 else 0
    text = " ".join([r["name"], r["description"]] + [repos.get(i, "") for i in r["repos"][:2]])
    rows.append({
        "g": g, "m3": is_m3(cols), "default": prim in FRAMEWORK_PRIMARIES,
        "x": [L, C, math.sin(math.radians(H)) * min(1, C / 0.05), math.cos(math.radians(H)) * min(1, C / 0.05), float(C < 0.035),
              float(oklch(bg)[0] < 0.5), oklch(bg)[1],
              {"sans": 0, "serif": 1, "mono": 2}.get(font_class((head or body).get("fontFamily")), 0),
              {"sans": 0, "serif": 1, "mono": 2}.get(font_class(body.get("fontFamily")), 0),
              len(cols)] + [float(bool(rx.search(text))) for rx in CAT_RE.values()],
        "body_px": bs,
        "y": {
            "radius_px": radius if radius is not None and radius < 100 else None,
            "radius_bin": None if radius is None or radius >= 100 else "sharp_0-2" if radius <= 2 else "soft_3-8" if radius <= 8 else "round_9-16" if radius <= 16 else "pill_gt16",
            "spacing_base": base,
            "body_px": bs,
            "body_line_height": lh_ratio(body.get("lineHeight") or "", bs),
            "h1_body_ratio": hs / bs if hs and bs and 1 <= hs / bs <= 8 else None,
            "adjacent_scale_ratio_median": float(np.median(adj)) if len(adj) >= 3 else None,
        },
    })
FEAT = ["primary_L", "primary_C", "primary_hue_sin", "primary_hue_cos", "primary_neutral", "dark_bg", "bg_chroma", "heading_font_class", "body_font_class", "n_colours"] + [f"kw_{k}" for k in CATS]
print("rows (one per repo group):", len(rows), "m3:", sum(r["m3"] for r in rows))


def evaluate(sub, target, kind, extra_body=False):
    data = [(r["x"] + ([r["body_px"] or 16] if extra_body else []), r["y"][target], r["g"]) for r in sub if r["y"][target] is not None]
    if len(data) < 300: return {"n": len(data)}
    X = np.array([d[0] for d in data], float); g = np.array([hash(d[2]) for d in data])
    if kind == "class":
        raw = [d[1] for d in data]
        top = [k for k, _ in collections.Counter(raw).most_common(8)]
        y = np.array([top.index(v) if v in top else len(top) for v in raw])
        hit = collections.Counter()
        for tr, te in GroupKFold(5).split(X, y, g):
            mode = collections.Counter(y[tr]).most_common(1)[0][0]
            clf = HistGradientBoostingClassifier(max_iter=150, learning_rate=0.06, max_depth=4, random_state=0).fit(X[tr], y[tr])
            hit["n"] += len(te); hit["mode"] += int((y[te] == mode).sum()); hit["model"] += int((clf.predict(X[te]) == y[te]).sum())
        dist = collections.Counter(raw)
        return {"n": len(data), "global_mode_acc": round(hit["mode"] / hit["n"], 4), "conditional_acc": round(hit["model"] / hit["n"], 4),
                "gain_pts": round(100 * (hit["model"] - hit["mode"]) / hit["n"], 1),
                "distribution_top": [[str(k), round(100 * c / len(raw), 1)] for k, c in dist.most_common(8)]}
    y = np.array([d[1] for d in data], float)
    err = collections.Counter()
    for tr, te in GroupKFold(5).split(X, y, g):
        med = np.median(y[tr])
        reg = HistGradientBoostingRegressor(loss="absolute_error", max_iter=150, learning_rate=0.06, max_depth=4, random_state=0).fit(X[tr], y[tr])
        err["n"] += len(te); err["med"] += float(np.abs(y[te] - med).sum()); err["model"] += float(np.abs(reg.predict(X[te]) - y[te]).sum())
    q = np.quantile(y, [0.1, 0.25, 0.5, 0.75, 0.9]).round(3).tolist()
    return {"n": len(data), "global_median_mae": round(err["med"] / err["n"], 4), "conditional_mae": round(err["model"] / err["n"], 4),
            "mae_reduction_pct": round(100 * (1 - err["model"] / max(err["med"], 1e-9)), 1), "p10_25_50_75_90": q}


TARGETS = [("radius_px", "class"), ("radius_bin", "class"), ("spacing_base", "class"), ("body_px", "class"),
           ("body_line_height", "reg"), ("h1_body_ratio", "reg"), ("adjacent_scale_ratio_median", "reg")]
res = {"_features": FEAT, "_setup": "one file per repository group; 5-fold GroupKFold; baseline = train-fold mode / median"}
for name, sub in (("all", rows), ("m3_generated", [r for r in rows if r["m3"]]), ("authored", [r for r in rows if not r["m3"]]),
                  ("authored_no_framework_primary", [r for r in rows if not r["m3"] and not r["default"]])):
    res[name] = {"files": len(sub)}
    for t, kind in TARGETS:
        res[name][t] = evaluate(sub, t, kind, extra_body=t in ("body_line_height", "h1_body_ratio", "adjacent_scale_ratio_median"))
        print(name, t, json.dumps(res[name][t]), flush=True)

# which single measurable feature moves the defaults at all? (authored files; simple conditional tables)
sub = [r for r in rows if not r["m3"]]
tables = {}
def table(label, keyfn, target):
    t = collections.defaultdict(list)
    for r in sub:
        v = r["y"][target]
        if v is not None: t[keyfn(r)].append(v)
    out = {}
    for k, v in sorted(t.items(), key=lambda kv: -len(kv[1])):
        if len(v) >= 40:
            out[str(k)] = {"n": len(v), "median": round(float(np.median(v)), 3), "mode": collections.Counter(v).most_common(1)[0][0] if isinstance(v[0], (str, int)) or float(v[0]).is_integer() else None}
    tables[f"{target} by {label}"] = out
fc = {0: "sans", 1: "serif", 2: "mono"}
for target in ("radius_px", "body_px", "body_line_height", "h1_body_ratio", "spacing_base"):
    table("heading_font_class", lambda r: fc[r["x"][7]], target)
    table("dark_bg", lambda r: bool(r["x"][5]), target)
    table("primary_neutral", lambda r: bool(r["x"][4]), target)
res["conditional_tables_authored"] = tables
for k, v in tables.items(): print(k, json.dumps(v))
kw = {}
for i, k in enumerate(CATS):
    for target in ("radius_px", "h1_body_ratio"):
        v = [r["y"][target] for r in sub if r["x"][10 + i] and r["y"][target] is not None]
        if len(v) >= 40: kw[f"{target} | kw_{k}"] = {"n": len(v), "median": round(float(np.median(v)), 2), "p25": round(float(np.quantile(v, .25)), 2), "p75": round(float(np.quantile(v, .75)), 2)}
res["keyword_tables_authored"] = kw
for k, v in kw.items(): print(k, v)
with safe_file_path(out_path).open("w") as fh:
    json.dump(res, fh, indent=1)
