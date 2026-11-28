"""Q2: famous third-party brands described in the corpus, and how well independent files agree.

Usage: python -I 04_brands.py <dataset_dir> <scratch_dir>
Writes <scratch>/brand_hits.json (sha -> brand, tier) and prints aggregate JSON.

Tiers of evidence that a file describes a third-party brand:
  T1 path  : the file's parent directory is a brand slug (catalogue layout .../<brand>/DESIGN.md)
  T2 name  : front-matter `name` (or H1) is the brand, optionally followed by a generic suffix
             ("Stripe", "linear-design-analysis", "Apple-inspired design system")
  T3 prose : "inspired by <brand>" / "<brand>-style" in description or the first 1,500 body chars.
             T3 is a derivative look for the repo's own product, not a description of the brand,
             and is reported separately and excluded from the agreement measurement.
"""
import collections
import itertools
import json
import re
import statistics
import sys

sys.path.insert(0, __file__.rsplit("/", 1)[0])
import dslib  # noqa: E402

DATA, SCRATCH = sys.argv[1].rstrip("/"), sys.argv[2].rstrip("/")

# canonical brand -> regex alternatives (lower case). Public brand names only.
BRANDS = {
    "stripe": "stripe", "airbnb": "airbnb", "linear": r"linear(?:\.app)?", "vercel": "vercel",
    "apple": "apple", "spotify": "spotify", "notion": "notion", "figma": "figma", "framer": "framer",
    "cursor": "cursor", "claude": r"claude|anthropic", "cohere": "cohere", "cal.com": r"cal(?:\.com)?",
    "airtable": "airtable", "clay": "clay", "ibm": r"ibm(?: carbon)?", "resend": "resend",
    "revolut": "revolut", "coinbase": "coinbase", "bmw": r"bmw(?:-m| m)?", "ferrari": "ferrari",
    "intercom": "intercom", "mongodb": "mongodb", "nvidia": "nvidia", "clickhouse": "clickhouse",
    "composio": "composio", "hashicorp": "hashicorp", "mintlify": "mintlify", "nike": "nike",
    "bugatti": "bugatti", "expo": "expo", "binance": "binance", "ollama": "ollama", "miro": "miro",
    "pinterest": "pinterest", "replicate": "replicate", "posthog": "posthog", "minimax": "minimax",
    "opencode": r"opencode(?:\.ai)?", "renault": "renault", "meta": "meta", "playstation": "playstation",
    "mistral": r"mistral(?:\.ai| ai)?", "shopify": "shopify", "sentry": "sentry", "wise": "wise",
    "superhuman": "superhuman", "slack": "slack", "warp": "warp", "uber": "uber",
    "voltagent": "voltagent", "webflow": "webflow", "wired": "wired", "zapier": "zapier",
    "together.ai": r"together(?:\.ai| ai)", "x.ai": r"x\.ai|xai", "vodafone": "vodafone",
    "spacex": "spacex", "hp": "hp", "dell": r"dell(?:-1996)?", "nintendo": r"nintendo(?:-2001)?",
    "tesla": "tesla", "lamborghini": "lamborghini", "mastercard": "mastercard",
    "starbucks": "starbucks", "the verge": r"the ?verge", "kraken": "kraken", "lovable": "lovable",
    "raycast": "raycast", "runway": r"runway(?:ml)?", "sanity": "sanity", "supabase": "supabase",
    "zed": "zed", "elevenlabs": "elevenlabs", "github": "github", "google": "google",
    "microsoft": "microsoft", "amazon": "amazon", "netflix": "netflix", "twitter": r"twitter",
    "facebook": "facebook", "instagram": "instagram", "discord": "discord",
    "openai": r"openai|chatgpt", "duolingo": "duolingo", "dropbox": "dropbox",
    "atlassian": r"atlassian|jira", "salesforce": "salesforce", "adobe": "adobe", "tiktok": "tiktok",
    "youtube": "youtube", "twitch": "twitch", "reddit": "reddit", "paypal": "paypal",
    "robinhood": "robinhood", "ikea": "ikea", "samsung": "samsung", "sony": "sony",
    "perplexity": "perplexity", "hugging face": r"hugging ?face", "railway": "railway",
    "netlify": "netlify", "porsche": "porsche", "mercedes": r"mercedes(?:-benz)?", "audi": "audi",
    "lego": "lego", "bloomberg": "bloomberg", "new york times": r"new york times|nyt(?:imes)?",
    "medium": "medium", "substack": "substack", "arc": r"arc(?: browser)?", "loom": "loom",
    "gumroad": "gumroad", "typeform": "typeform", "klarna": "klarna", "monzo": "monzo",
    "teenage engineering": "teenage engineering", "braun": "braun", "tailwind ui": r"tailwind ?ui",
    "telegram": "telegram", "whatsapp": "whatsapp", "linkedin": "linkedin", "obsidian app": r"obsidian\.md",
    "asana": "asana", "trello": "trello", "monday": r"monday\.com", "hubspot": "hubspot",
    "zoom": "zoom", "canva": "canva", "mailchimp": "mailchimp", "square": r"square(?:space)?",
    "wikipedia": "wikipedia", "bbc": "bbc", "the guardian": r"(?:the )?guardian", "disney": "disney",
    "coca-cola": r"coca[- ]?cola", "mcdonalds": r"mcdonald'?s", "walmart": "walmart",
    "booking.com": r"booking\.com", "toss": "toss", "kakao": "kakao", "naver": "naver",
    "line": r"line(?: app)?", "coupang": "coupang", "baemin": r"baemin|woowa",
    "wechat": "wechat", "alibaba": "alibaba", "xiaomi": "xiaomi", "bytedance": "bytedance",
}
# words that are too generic to accept from a bare `name` without a clone suffix or a T1 path
AMBIGUOUS = {"linear", "notion", "clay", "meta", "wise", "expo", "cal.com", "warp", "zed", "slack",
             "uber", "cursor", "claude", "hp", "miro", "resend", "replicate", "intercom", "sentry",
             "apple", "square", "line", "arc", "medium", "loom", "zoom", "railway", "wired", "dell",
             "sanity", "kraken", "runway", "lovable", "minimax", "composio", "google", "amazon",
             "braun", "audi", "sony", "lego", "toss", "monday", "framer", "figma", "stripe", "vercel"}
SUFFIX = (r"(?:[\s\-_:—–|/]*(?:\(?(?:inspired|style|styled|design|clone|analysis|like|theme|ui|system|"
          r"brand|web|website|app|marketing|landing|homepage|dashboard|design\.md|com|dark|light|"
          r"redesign|replica|reference|tokens?|language|md|kit|aesthetic|look)\)?[\s\-_:—–|/]*)+)")
ALT = "|".join(f"(?P<b{i}>{rx})" for i, rx in enumerate(BRANDS.values()))
KEYS = list(BRANDS)
NAME_RX = re.compile(rf"^(?:the )?(?:{ALT})(?:\.com|\.app|\.ai|\.io)?(?P<suf>{SUFFIX})?$", re.I)
PROSE_RX = re.compile(
    rf"(?:inspired by|in the style of|design language of|modell?ed (?:on|after)|based on|borrow\w* from|"
    rf"reminiscent of|clone of|replica of)\s+(?:the\s+)?(?:{ALT})\b|\b(?:{ALT.replace('?P<b', '?P<c')})"
    rf"(?:\.com|\.app)?[- ](?:inspired|style[d]?|like|esque)\b", re.I)
SLUG_RX = re.compile(rf"^(?:{ALT})(?:\.com|\.app|\.ai|\.io)?$", re.I)


CATALOGUE_DIR = re.compile(r"awesome|design-mds?/|brand|catalog|inspiration|references?/|examples/|vendor", re.I)


def which(m, prefix="b"):
    for k, v in m.groupdict().items():
        if v and k[0] in ("b", "c") and k[1:].isdigit():
            return KEYS[int(k[1:])]
    return None


F = {}
with dslib.safe_dir_file(SCRATCH, "features.jsonl").open(encoding="utf-8") as _fh:
    for line in _fh:
        f = json.loads(line)
        F[f["sha256"]] = f
CL = json.loads(dslib.safe_dir_file(SCRATCH, "clusters.json").read_text(encoding="utf-8"))
repos = {}
with dslib.safe_dir_file(DATA, "repositories.jsonl").open(encoding="utf-8") as _fh:
    for line in _fh:
        r = json.loads(line)
        repos[r["repo_id"]] = r
files_by_sha = collections.defaultdict(list)
with dslib.safe_dir_file(SCRATCH, "files_slim.jsonl").open(encoding="utf-8") as _fh:
    for line in _fh:
        r = json.loads(line)
        files_by_sha[r["sha256"]].append(r)

# ---- T3 needs the start of the body: one streaming pass over contents
overview = {}
with dslib.safe_dir_file(DATA, "contents.jsonl").open(encoding="utf-8") as _fh:
    for line in _fh:
        r = json.loads(line)
        _, body = dslib.split_front_matter(r["content"])
        overview[r["sha256"]] = body[:1500]

hits = {}
tier_counts = collections.Counter()
for sha, f in F.items():
    brand = tier = None
    # T1: any file instance sits in a brand-slug directory two or more levels deep
    slug_votes = collections.Counter()
    for fl in files_by_sha[sha]:
        parts = fl["path"].split("/")
        if len(parts) >= 3:
            m = SLUG_RX.match(parts[-2])
            if m:
                slug_votes[which(m)] += 1
    if slug_votes:
        cand_brand = slug_votes.most_common(1)[0][0]
        # the directory may be named after a tool ("figma/", "claude/"): require the brand to be
        # named in name, H1, description or the first 300 body characters as well
        head = " ".join(x for x in (f["name"], f["h1"], f["description"], overview[sha][:300]) if x)
        in_catalogue = any(CATALOGUE_DIR.search(fl["path"]) for fl in files_by_sha[sha])
        if in_catalogue or re.search(rf"(?<![a-z0-9])(?:{BRANDS[cand_brand]})(?![a-z0-9])", head, re.I):
            brand, tier = cand_brand, "T1"
    if not brand:
        for cand in (f["name"], f["h1"]):
            if not cand:
                continue
            m = NAME_RX.match(cand.strip().strip("`*\"'"))
            if m:
                b = which(m)
                if b in AMBIGUOUS and not m.group("suf"):
                    # bare ambiguous word: accept only if the description names it as a company look
                    d = (f["description"] or "") + " " + overview[sha][:600]
                    if not re.search(r"inspired|analysis of|extracted from|website|\.com|brand", d, re.I):
                        continue
                brand, tier = b, "T2"
                break
    if not brand:
        m = PROSE_RX.search((f["description"] or "") + "\n" + overview[sha])
        if m:
            brand, tier = which(m), "T3"
    if brand:
        # own-brand exclusion: the repo belongs to the brand itself
        own = any(re.search(rf"(^|[/\-_.]){re.escape(brand.split('.')[0])}($|[/\-_.])",
                            repos[fl["repo_id"]]["full_name"].split("/")[0], re.I)
                  for fl in files_by_sha[sha])
        hits[sha] = {"brand": brand, "tier": tier, "own_org": own}
        tier_counts[tier] += 1

dslib.safe_dir_file(SCRATCH, "brand_hits.json").write_text(json.dumps(hits), encoding="utf-8")

# ---------------------------------------------------------------- aggregates
res = {"unique_contents_by_tier": dict(tier_counts)}
file_tier = collections.Counter()
brand_files = collections.Counter()
brand_repos = collections.defaultdict(set)
brand_shas = collections.defaultdict(set)
for sha, h in hits.items():
    file_tier[h["tier"]] += len(files_by_sha[sha])
    if h["tier"] in ("T1", "T2") and not h["own_org"]:
        brand_files[h["brand"]] += len(files_by_sha[sha])
        brand_shas[h["brand"]].add(sha)
        for fl in files_by_sha[sha]:
            brand_repos[h["brand"]].add(fl["repo_id"])
res["files_by_tier"] = dict(file_tier)
res["own_org_excluded_contents"] = sum(1 for h in hits.values() if h["own_org"])
res["n_brands_T1T2"] = len(brand_files)
res["top_brands_by_files"] = [
    {"brand": b, "files": n, "repos": len(brand_repos[b]), "unique_contents": len(brand_shas[b]),
     "lineages_j50": len({CL[s]["c50"] for s in brand_shas[b]})}
    for b, n in brand_files.most_common(40)]


def norm_font(name):
    """'Sohne-var' == 'sohne', 'Inter Variable' == 'Inter Display' == 'inter', 'Anthropic Sans' == 'anthropicsans'."""
    n = re.sub(r"[\s\-_]*(variable|var|vf|display|text)$", "", name.lower())
    return re.sub(r"[^a-z0-9]", "", n)


def spread(brand):
    """Agreement across lineages (one representative per J>=0.5 cluster: the most-copied content)."""
    by_lin = collections.defaultdict(list)
    for s in brand_shas[brand]:
        by_lin[CL[s]["c50"]].append(s)
    reps = [max(v, key=lambda s: len(files_by_sha[s])) for v in by_lin.values()]
    out = {"brand": brand, "lineages": len(reps), "files": brand_files[brand]}
    prim = [(F[s]["primary"], s) for s in reps if F[s]["primary"]]
    out["with_primary"] = len(prim)
    if len(prim) >= 3:
        c = collections.Counter(p for p, _ in prim)
        modal, n_modal = c.most_common(1)[0]
        mrgb = dslib.to_rgb(modal)
        de = [dslib.delta_e00(mrgb, dslib.to_rgb(p)) for p, _ in prim]
        out["modal_primary"] = modal
        out["modal_share_exact"] = round(n_modal / len(prim), 2)
        out["share_dE_le2"] = round(sum(d <= 2 for d in de) / len(prim), 2)
        out["share_dE_le5"] = round(sum(d <= 5 for d in de) / len(prim), 2)
        out["share_dE_le10"] = round(sum(d <= 10 for d in de) / len(prim), 2)
        out["distinct_primaries"] = len(c)
        out["primaries"] = c.most_common(6)
        pw = [dslib.delta_e00(dslib.to_rgb(a), dslib.to_rgb(b))
              for (a, _), (b, _) in itertools.combinations(prim, 2)]
        out["pairwise_dE_median"] = round(statistics.median(pw), 1)
        out["pairwise_dE_p75"] = round(statistics.quantiles(pw, n=4)[2], 1) if len(pw) >= 4 else None
        # is the modal colour at least somewhere in the palette (role disagreement vs value disagreement)
        present = 0
        for s in reps:
            if any(dslib.delta_e00(mrgb, dslib.to_rgb(h)) <= 3 for h in F[s]["palette"]):
                present += 1
        out["modal_primary_anywhere_in_palette_dE_le3"] = round(present / len(reps), 2)
    fonts = [norm_font(F[s]["font_main"]) for s in reps if F[s]["font_main"]]
    if len(fonts) >= 3:
        c = collections.Counter(fonts)
        out["modal_font"] = c.most_common(1)[0][0]
        out["modal_font_share"] = round(c.most_common(1)[0][1] / len(fonts), 2)
        out["distinct_fonts"] = len(c)
    rad = []
    for s in reps:
        r = F[s]["rounded"]
        v = r.get("md", r.get("default", r.get("base")))
        if v is not None:
            rad.append(v)
    if len(rad) >= 3:
        q = statistics.quantiles(rad, n=4)
        out["radius_md_px"] = {"n": len(rad), "p25": q[0], "median": q[1], "p75": q[2],
                               "min": min(rad), "max": max(rad),
                               "modal_share": round(collections.Counter(rad).most_common(1)[0][1] / len(rad), 2)}
    nc = [F[s]["n_colors"] for s in reps]
    out["n_colors_min_med_max"] = [min(nc), statistics.median(nc), max(nc)]
    return out


ranked = sorted(brand_shas, key=lambda b: -len({CL[s]["c50"] for s in brand_shas[b]}))
res["agreement_top_by_lineages"] = [spread(b) for b in ranked[:15]]
res["t3_inspired_top"] = collections.Counter(
    h["brand"] for h in hits.values() if h["tier"] == "T3").most_common(20)
print(json.dumps(res, indent=1))
