"""H5: is nearest-neighbour retrieval by palette + font class coherent, and how much of the Do's & Don'ts prose is boilerplate?

Usage: python -I utility_h5_retrieval.py <dataset_dir> <cache_dir> <out.json> <local_notes.txt> <master_brand.json> [<master_brand.json> ...]

<out.json> holds aggregates only (safe for the repo). <local_notes.txt> holds neighbour descriptions and bullets for
reading on this machine; it is dataset content and must stay outside the repository.
"""
import collections, json, math, os, re, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from sklearn.feature_extraction.text import TfidfVectorizer
from dslib import safe_dir_file, safe_file_path
from utility_common import font_class, hex_colors, is_m3, load, norm_hex, oklch, repo_groups, rgb, _lin

ds, cache, out_path, notes_path = sys.argv[1:5]
brand_paths = sys.argv[5:]
repo_name = {}
with safe_dir_file(ds, "repositories.jsonl").open() as fh:
    for line in fh:
        r = json.loads(line); repo_name[r["repo_id"]] = (r["full_name"], r.get("license_spdx_id"), (r.get("description") or "")[:160])


def oklab(h):
    L, C, H = oklch(h)
    return np.array([L, C * math.cos(math.radians(H)), C * math.sin(math.radians(H))])


SYN = {"primary": ["primary", "brand"], "secondary": ["secondary"], "accent": ["accent", "tertiary"],
       "background": ["background", "canvas", "bg", "paper", "surface"], "text": ["on-surface", "on-background", "ink", "text", "foreground", "text-primary"]}
W = {"primary": 3.0, "background": 2.0, "accent": 2.0, "secondary": 1.0, "text": 1.0}
HEAD = ("headline-lg", "h1", "display", "display-lg", "headline", "title", "heading", "headline-md")
BODY = ("body-md", "body", "body-base", "body-lg")


def entry(r):
    cols = hex_colors(r)
    core = {k: next((cols[n] for n in v if n in cols), None) for k, v in SYN.items()}
    if not core["primary"] or not core["background"]: return None
    typo = {k.lower(): v for k, v in r["typography"].items() if isinstance(v, dict)}
    hf = next((typo[k].get("fontFamily") for k in HEAD if k in typo), None); bf = next((typo[k].get("fontFamily") for k in BODY if k in typo), None)
    return {"core": {k: oklab(v) for k, v in core.items() if v}, "hex": core, "head": font_class(hf), "body": font_class(bf)}


def dist(q, e):
    """Weighted mean OKLab distance over the roles both sides have; the brand accent may match accent or secondary."""
    num = den = 0.0
    for role, w in W.items():
        if role not in q["core"]: continue
        cands = [e["core"][k] for k in ((role,) if role not in ("accent", "secondary") else ("accent", "secondary")) if k in e["core"]]
        d = min((float(np.linalg.norm(q["core"][role] - c)) for c in cands), default=0.25)   # missing role = fixed penalty
        num += w * d; den += w
    pen = 0.03 * (q["head"] is not None and e["head"] is not None and q["head"] != e["head"]) + 0.03 * (q["body"] is not None and e["body"] is not None and q["body"] != e["body"])
    return num / den + pen


raw = list(load(cache))
grp = repo_groups(raw)
corpus = []
for r in raw:
    e = entry(r)
    if e:
        e.update(sha=r["sha"], g=grp[r["sha"]], m3=is_m3(hex_colors(r)), name=r["name"], desc=r["description"], dd=r["dd"], repos=r["repos"], clean=not r["warn"])
        corpus.append(e)
print("corpus entries with primary + background:", len(corpus))

# ------------------------------------------------------------ boilerplate in Do's & Don'ts (one file per repo group)
def norm_bullet(b):
    b = b.lower()
    b = re.sub(r"\*\*|__|`", "", b)
    b = re.sub(r"^\s*(do not|don't|don’t|do|never|always|avoid)\b[:\s-]*", lambda m: m.group(1).replace("’", "'") + " ", b)
    b = re.sub(r"#[0-9a-f]{3,8}\b", "<hex>", b)
    b = re.sub(r"\{[^}]+\}", "<tok>", b)
    b = re.sub(r"\d+(\.\d+)?\s?(px|rem|em|pt|%|ms|:1)?", "<n>", b)
    return " ".join(b.split()).strip(" .")

SPECIFIC = re.compile(r"#[0-9a-fA-F]{3,8}\b|\{[a-z]+\.[^}]+\}|`[^`]+`|\b\d+(\.\d+)?\s?(px|rem|pt)\b")
TOPICS = {  # what a rule is about (a bullet can hit several)
    "colour usage / accent sparingly": r"accent|sparingly|primary colou?r|brand colou?r|palette|\bhue\b|colou?r for|as a (background|fill)",
    "contrast / accessibility": r"contrast|wcag|accessib|colou?r alone|focus (ring|state|indicator)|screen reader|keyboard|touch target|\baa\b",
    "typography": r"font|typeface|typograph|serif|weight|uppercase|all[- ]caps|letter[- ]spacing|tracking|line[- ]height|italic|headline|heading",
    "spacing / layout / grid": r"spacing|whitespace|white space|padding|margin|grid|gutter|density|align|layout|breakpoint",
    "shape / radius": r"radius|rounded|corner|pill|sharp",
    "elevation / shadow / border": r"shadow|elevation|border|hairline|outline|divider|depth",
    "gradient / glass / decoration": r"gradient|glassmorph|blur|glow|decorat|ornament|texture",
    "motion": r"animat|motion|transition|easing|duration",
    "imagery / icons / logo": r"icon|illustration|image|photo|imagery|logo|emoji|screenshot",
    "components / buttons": r"button|\bcta\b|card|input|modal|badge|chip|nav|table",
    "dark / light mode": r"dark mode|light mode|dark theme|light theme|pure black|pure white|#000|#fff",
    "voice / copy": r"\bcopy\b|tone|voice|wording|jargon|sentence|microcopy|label text",
}
TR = {k: re.compile(v, re.I) for k, v in TOPICS.items()}
grp_all = grp
seen_g = set(); bullets = []          # (stratum, group, raw, norm)
files_dd = collections.Counter(); files_all = collections.Counter()
topic_files = collections.Counter(); topic_bullets = collections.Counter(); kind = collections.Counter()
for r in raw:                         # every parsed file counts here, not only those with a primary + background
    s = "m3" if is_m3(hex_colors(r)) else "authored"
    g = grp_all[r["sha"]]
    if (g, s) in seen_g: continue
    seen_g.add((g, s)); files_all[s] += 1
    if r["dd"]:
        files_dd[s] += 1
        hit = set()
        for b in r["dd"]:
            bullets.append((s, g, b, norm_bullet(b)))
            if s == "authored":
                ts = [k for k, rx in TR.items() if rx.search(b)]
                topic_bullets.update(ts or ["(none of these)"]); hit.update(ts)
                kind["don't/never/avoid" if re.match(r"^\W*(\*\*)?\s*(don.?t|do not|never|avoid|no\b)", b, re.I) else "do/always/use"] += 1
        if s == "authored": topic_files.update(hit)
boiler = {}
for s in ("m3", "authored"):
    bs = [b for b in bullets if b[0] == s]
    if not bs: continue
    by_norm = collections.defaultdict(set)
    for _, g, _, nb in bs: by_norm[nb].add(g)
    counts = sorted(((len(v), k) for k, v in by_norm.items()), reverse=True)
    top200 = [k for _, k in counts[:200]]
    n = len(bs)
    exact_top = sum(1 for b in bs if b[3] in set(top200))
    repeated = sum(1 for b in bs if len(by_norm[b[3]]) >= 2)
    rep10 = sum(1 for b in bs if len(by_norm[b[3]]) >= 10)
    # near-duplicates of the top-200 list: word TF-IDF cosine >= 0.75
    vec = TfidfVectorizer(ngram_range=(1, 2), min_df=1, sublinear_tf=True).fit([b[3] for b in bs])
    T = vec.transform(top200); near = 0; sims = []
    uniq = list(by_norm); U = vec.transform(uniq)
    mx = np.zeros(len(uniq))
    for i in range(0, len(uniq), 4000):
        mx[i:i + 4000] = (U[i:i + 4000] @ T.T).max(axis=1).toarray().ravel()
    near_by = dict(zip(uniq, mx))
    near = sum(1 for b in bs if near_by[b[3]] >= 0.75); near6 = sum(1 for b in bs if near_by[b[3]] >= 0.6)
    spec = sum(1 for b in bs if SPECIFIC.search(b[2]))
    words = [len(b[2].split()) for b in bs]
    boiler[s] = {"repo_groups": files_all[s], "repo_groups_with_dos_donts_pct": round(100 * files_dd[s] / files_all[s], 1), "bullets": n,
                 "distinct_normalised_bullets": len(by_norm), "bullets_per_file_median": float(np.median(list(collections.Counter(b[1] for b in bs).values()))),
                 "bullets_seen_in_ge2_repo_groups_pct": round(100 * repeated / n, 1), "bullets_seen_in_ge10_repo_groups_pct": round(100 * rep10 / n, 1),
                 "bullets_exactly_in_top200_pct": round(100 * exact_top / n, 1), "bullets_near_top200_cos075_pct": round(100 * near / n, 1), "bullets_near_top200_cos060_pct": round(100 * near6 / n, 1),
                 "top200_min_repo_groups": counts[min(199, len(counts) - 1)][0], "top1_repo_groups": counts[0][0], "top10_repo_groups": [c for c, _ in counts[:10]],
                 "bullets_naming_a_concrete_token_or_value_pct": round(100 * spec / n, 1), "words_per_bullet_median": float(np.median(words))}
    boiler[s]["_local_top"] = [[c, k] for c, k in counts[:40]]
res = {"boilerplate": {s: {k: v for k, v in d.items() if not k.startswith("_")} for s, d in boiler.items()}}
nb = sum(1 for b in bullets if b[0] == "authored")
res["rule_topics_authored"] = {"files_with_dos_donts": files_dd["authored"], "bullets": nb, "polarity_pct": {k: round(100 * v / nb, 1) for k, v in kind.items()},
                               "topics": [{"topic": k, "files_pct": round(100 * topic_files[k] / files_dd["authored"], 1), "bullets_pct": round(100 * topic_bullets[k] / nb, 1)} for k in list(TOPICS)],
                               "bullets_matching_no_topic_pct": round(100 * topic_bullets["(none of these)"] / nb, 1)}

# ------------------------------------------------------------ is retrieval coherent in general? neighbours vs random pairs
CATS = {"dashboard": r"dashboard|admin|analytics|console\b|monitoring", "commerce": r"e-?commerce|\bshop|store\b|retail|checkout|fashion", "editorial": r"\bblog|editorial|magazine|news\b|journal",
        "ai": r"\bai\b|\bllm|chatbot|\bchat\b|agent|copilot|assistant", "finance": r"fintech|financ|bank|crypto|trading|wallet|payment|invoice", "health": r"health|medical|clinic|wellness|fitness",
        "education": r"education|learning|course|student|school", "game": r"\bgame|gaming|music|video|stream", "devtool": r"developer|dev ?tool|\bcli\b|terminal|\bide\b|code editor|api\b",
        "hospitality": r"travel|hotel|booking|restaurant|food|recipe|cafe", "luxury": r"luxury|premium|elegant|boutique", "playful": r"playful|kids|children|fun\b|friendly", "portfolio": r"portfolio|personal"}
CR = {k: re.compile(v, re.I) for k, v in CATS.items()}
def cats(e): return {k for k, rx in CR.items() if rx.search(e["name"] + " " + e["desc"])}
auth = [e for e in corpus if not e["m3"] and e["dd"] and len(e["desc"]) > 30]
seen = set(); pool = []
for e in auth:
    if e["g"] not in seen: seen.add(e["g"]); pool.append(e)
rng = np.random.default_rng(0)
vec = TfidfVectorizer(ngram_range=(1, 2), sublinear_tf=True, min_df=2).fit([" ".join(norm_bullet(b) for b in e["dd"]) for e in pool])
def ddvec(e): return vec.transform([" ".join(norm_bullet(b) for b in e["dd"])])
q_idx = rng.choice(len(pool), size=min(400, len(pool)), replace=False)
agg = collections.Counter(); sim_nn = []; sim_rand = []; d_nn = []
for qi in q_idx:
    q = pool[qi]
    cand = [e for e in pool if e["g"] != q["g"] and e["hex"]["primary"] != q["hex"]["primary"]]
    ds_ = np.array([dist(q, e) for e in cand])
    nn = cand[int(ds_.argmin())]; rd = cand[int(rng.integers(len(cand)))]
    d_nn.append(float(ds_.min()))
    cq = cats(q)
    if cq:
        agg["q_with_cat"] += 1; agg["nn_shares_cat"] += bool(cq & cats(nn)); agg["rand_shares_cat"] += bool(cq & cats(rd))
    sim_nn.append(float((ddvec(q) @ ddvec(nn).T).toarray()[0, 0])); sim_rand.append(float((ddvec(q) @ ddvec(rd).T).toarray()[0, 0]))
    agg["same_head_font_class_nn"] += q["head"] == nn["head"]; agg["same_head_font_class_rand"] += q["head"] == rd["head"]
res["retrieval_coherence_authored"] = {
    "pool_repo_groups": len(pool), "queries": len(q_idx), "nn_distance_median": round(float(np.median(d_nn)), 4),
    "queries_with_keyword_category": agg["q_with_cat"], "nn_shares_category_pct": round(100 * agg["nn_shares_cat"] / max(1, agg["q_with_cat"]), 1),
    "random_shares_category_pct": round(100 * agg["rand_shares_cat"] / max(1, agg["q_with_cat"]), 1),
    "dos_donts_tfidf_cosine_nn_mean": round(float(np.mean(sim_nn)), 4), "dos_donts_tfidf_cosine_random_mean": round(float(np.mean(sim_rand)), 4),
    "dos_donts_tfidf_cosine_nn_median": round(float(np.median(sim_nn)), 4), "dos_donts_tfidf_cosine_random_median": round(float(np.median(sim_rand)), 4),
}

# ------------------------------------------------------------ the two example brands
notes = []
res["brands"] = {}
for p in brand_paths:
    with safe_file_path(p).open() as fh:
        mb = json.load(fh)
    v = mb["visuals"]; c = v["colors"]
    q = {"core": {k: oklab(norm_hex(c[src])) for k, src in (("primary", "primary"), ("secondary", "secondary"), ("accent", "accent"), ("background", "background"), ("text", "text_primary")) if c.get(src)},
         "head": font_class(v["typography"]["heading_font"]), "body": font_class(v["typography"]["body_font"])}
    # font_class works on names; unknown names default to sans, Georgia etc. are serif
    seen = set(); scored = []
    for e in sorted(corpus, key=lambda e: dist(q, e)):
        key = (e["g"], e["hex"]["primary"])
        if key in seen or any(e["hex"]["primary"] == x["hex"]["primary"] for x in scored): continue
        seen.add(key); scored.append(e)
        if len(scored) >= 10: break
    all_d = np.array([dist(q, e) for e in corpus])
    out = {"query_roles": sorted(q["core"]), "head_class": q["head"], "body_class": q["body"], "corpus_distance_p1_p10_p50": np.quantile(all_d, [.01, .1, .5]).round(4).tolist(), "neighbours": []}
    notes.append(f"\n===== {mb['identity']['name']} ({p}) =====")
    for e in scored:
        d = dist(q, e); rn = repo_name.get(e["repos"][0], ("?", None, "")) if e["repos"] else ("?", None, "")
        spec = sum(1 for b in e["dd"] if SPECIFIC.search(b))
        out["neighbours"].append({"repo": rn[0], "licence": rn[1], "distance": round(d, 4), "generator": "m3" if e["m3"] else "authored", "lint_clean": e["clean"],
                                  "head_class": e["head"], "body_class": e["body"], "dos_donts_bullets": len(e["dd"]), "bullets_naming_a_token_or_value": spec,
                                  "primary_hue_diff_deg": round(abs((oklch(e["hex"]["primary"])[2] - oklch(norm_hex(c["primary"]))[2] + 180) % 360 - 180), 1)})
        notes.append(f"\n--- d={d:.4f} {rn[0]} [{rn[1]}] m3={e['m3']} name={e['name']!r}\n    repo: {rn[2]}\n    desc: {e['desc'][:300]}\n    hex: {e['hex']}  fonts: {e['head']}/{e['body']}")
        for b in e["dd"][:14]: notes.append("      * " + b[:220])
    res["brands"][mb["identity"]["name"]] = out
notes.append("\n===== top repeated normalised bullets (count = repo groups) =====")
for s, d in boiler.items():
    notes.append(f"\n## {s}")
    for cnt, k in d["_local_top"]: notes.append(f"  {cnt:5d}  {k[:200]}")
safe_file_path(notes_path).write_text("\n".join(notes))
with safe_file_path(out_path).open("w") as fh:
    json.dump(res, fh, indent=1)
print(json.dumps(res["boilerplate"])); print(json.dumps(res["rule_topics_authored"], indent=0)); print(json.dumps(res["retrieval_coherence_authored"], indent=1))
for k, v in res["brands"].items():
    print("##", k, v["query_roles"], v["head_class"], v["body_class"], v["corpus_distance_p1_p10_p50"])
    for nb in v["neighbours"]: print("   ", nb)
