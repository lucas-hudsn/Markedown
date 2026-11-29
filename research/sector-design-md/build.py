#!/usr/bin/env python3
"""Map company DESIGN.md files in the DesignSpecs dataset to ChatGPT business sectors.

Run from the repo root:  python3 research/sector-design-md/build.py [path/to/DesignSpecs/dataset/files.jsonl]
The dataset (https://arxiv.org/abs/2611.17713, academic use only) is not part of this repo; by default it is
looked for in ../DesignSpecs next to the repo.
Writes companies.csv, sectors.json and README.md next to this script, and the file the onboarding app reads:
onboarding/data/sector-design-patterns.json (all 21 sectors, also the ones with no company).
Sector assignments are hand-made (see MAP below), one family per company.
"""
import collections, colorsys, csv, json, os, re, statistics, sys, yaml

ROOT = os.path.dirname(os.path.abspath(__file__))
PROJ = os.path.abspath(os.path.join(ROOT, "..", ".."))
FILES = sys.argv[1] if len(sys.argv) > 1 else os.path.join(PROJ, "..", "DesignSpecs/dataset/files.jsonl")
TAX = os.path.join(PROJ, "onboarding/data/chatgpt_business_taxonomy.json")
APP_JSON = os.path.join(PROJ, "onboarding/data/sector-design-patterns.json")


def coverage(decent):
    """How far the numbers for a sector or family can be trusted as a default."""
    return "strong" if decent >= 50 else "thin" if decent >= 10 else "anecdotal" if decent >= 1 else "none"

# family -> company slugs (slug = folder name in the source collection)
MAP = {
"Software and digital products": """adobe airtable asana cal clay cursor dropbox expo figma framer github gitlab heptabase intercom
 linear.app linear linear-app loom lovable mailchimp mintlify miro n8n notion opencode.ai opencode-ai posthog raycast replicate
 resend retool sanity sentry slack squarespace superhuman supabase typeform vercel warp webflow zapier zendesk zoom voltagent
 composio claude claude-ai openai perplexity mistral.ai cohere deepseek minimax ollama together.ai together-ai x.ai x-ai
 elevenlabs runwayml deepl wrtn liner upstage scatterlab returnzero corca sionic neosapience supertone gaudiolab pozalabs nota
 squeezebits selectstar maum-ai makinarocks ikala appier hubspot salesforce servicenow pega palantir celonis sansan kintone
 cybozu chatwork nulab jandi typed kdan ragic wps protopie studio imweb cafe24 shopline 91app omnichat channeltalk sendbird
 solapi twilio stibee bigin datarize hackle beusable wisetracker airbridge igaworks dable buzzvil base stores shopify portaly
 kcd payhere ichef spoqa modusign caddi gogolook piccollage sparkful tellingme zepeto snapchat discord reddit meta pinterest
 line kakao naver weibo xiaohongshu zhihu douyin teamblind dcard hatena mixi google microsoft ecosia wetransfer stormboard
 hyperconnect gaudiy weverse dmm onestore miricanvas 42dot medibloc firstory classum classting patternfly surveycake""",
"IT and computer services": """cloudflare aws-cloudscape nhncloud sakura-internet ibm hashicorp databricks datadog elastic mongodb
 clickhouse oracle sap friendliai lablup moreh nhn pepabo""",
"Data and information services": "speeda danawa",
"Media and publishing": """bbc ft theguardian theverge wired udn newspicks smartnews note vocus pixnet postype velog zenn qiita
 spindle aljazeera patreon naverwebtoon kakaopage lezhin ridi millie pixiv storytel blinkist cookpad icook""",
"Broadcast and production": """netflix abema tving wavve watcha laftel dailymotion bilibili twitch soop 17live spoon spotify melon
 genie flo kkbox epidemicsound pinkfong""",
"Telecommunications and connectivity": "au softbank sktelecom lguplus chunghwa taiwanmobile vodafone",
"Games and interactive entertainment": """nintendo krafton nexon ncsoft kakaogames devsisters shiftup rayark bahamut playstation
 sega pubg-esports 1win""",
"Film, cinema and production": "cgv megabox",
"Museums and cultural institutions": "teamlab dali-museum",
"Human resources and employment": """104 cakeresume yourator jobkorea jobplanet jumpit saramin wanted wantedly remember recruit
 mynavi timee malt crowdworks kmong coconala jobright greeting payfit flex lemonbase shiftee smarthr workday""",
"Marketing, design and creative": "goodpatch bito sandoll",
"Banking and payments": """adyen alipay cashapp easywallet esunbank fubon cathay hana ing ipassmoney jkopay kakaobank kakaopay
 kb-kookmin kbank kbpay klarna mastercard mercury monzo n26 naverpay payco paypal paypay plaid portone qonto ramp revolut
 richart satispay shinhanbank shinhancard hyundaicard smartbank starling stripe sumup taishinbank toss tossbank vipps wise
 wooribank moin openpoint spendesk banksalad""",
"Accounting and tax": "3o3 freee money-forward loglass pennylane layerx intuit moze",
"Lending and credit": "finda 8percent peoplefund",
"Investing and wealth": """avanza bithumb binance bitpanda coinbase coinone kraken maicoin upbit xrex robinhood toss-securities
 fugle folio qraft quotabook nerdwallet wadiz tumblbug""",
"Insurance": "alan",
"Apparel and accessories": """29cm ably asos brandi farfetch hm musinsa mustit kream nike queenit trenbe uniqlo vinted wconcept
 zalando zara zigzag zozotown iicombined billy-reid jenny-bird linjer otiumberg quince-fine-jew-2 queensmith vincero modoker""",
"General retail": """11st coupang gmarket lotteon ssg momoshop pchome rakuten taobao otto cjonstyle mercari bunjang karrot idus
 pinkoi grip walmart mydealz muji""",
"Grocery and food retail": "kurly ocado sainsburys instacart familymart-tw toogoodtogo gousto",
"Health, beauty and specialty retail": "oliveyoung hwahae greenvines poya attn-grace momentous",
"Electronics, appliances and office retail": """apple samsung sony panasonic huawei hp dell acer dji coolblue cuboai aoc asus
 benq be-quiet clx-gaming ecovacs epomaker falcon-northwest framework lenovo lululook matrix-lab mycharge nitecore novelkeys
 omnicharge origin-pc rapidx roborock romoss system76 toshiba ugreen-cables-a-2 velocity-micro vertagear viewsonic
 woodcessories xentris xtorm zowie atdec inkjets-com neural-dsp kreafunk no-2 aarke-water-fi-2 aga alfa-forni asko avanti
 balmuda-microwav-2 blackstone blendtec blomberg bluestar breville-microwav-2 chicago-brick-oven dacor danby decent-espresso
 emeril-lagasse frigidaire fulgor-milano gozney hallman hamilton-beach hestan-grills-b-2 hurom instant-pot july-ac kamado-joe
 krups la-cornue la-marzocco-home magimix omega-juicers oster powerxl profitec riccar robot-coupe sodastream speed-queen staber
 sub-zero tiger verona viking vitamix-small-ki-2 windmill-air wolf wolf-gourmet zojirushi beast-health-small-ki-2 soma radtec""",
"Home, furniture and garden retail": """ikea ohouse all-clad caraway our-place eden-brothers jackson-and-perkins
 johnny-s-selected-seeds monrovia nature-hills proven-winners felco fiskars sneeboer spear-and-jackson power-planter
 ego-power-plus pottery-pots veradek campania-international gnome rooted anamese sill barlow-tyrie brown-jordan dedon gloster
 kingsley-bate loll-designs maiden-home-outdoor--2 royal-botania trex-outdoor-furniture yardbird-outdoor--2 outland-living
 soho-home serena-and-lily article bromic-heating breeo""",
"Books, media, gifts and hobbies": """kyobobook eslite readmoo lego booth allposters arpin-philately art-and-fable-puzzle-company
 goliath-games keymaster-games liberty-puzzles looney-labs unstable-games upper-deck what-do-you-meme rifle-paper-co postery
 mindzai collings knaggs-guitars carbide-3d ultimaker""",
"Floral and occasion retail": "bloomandwild",
"Wholesale and distribution": "mcmaster-carr zoro rc-fastener fisher-scientific dealicious",
"Manufacturing": """nvidia furiosaai rebellions spacex serendie lista megger ni-national-instruments red-lion-controls
 neb-new-england-biolabs""",
"Energy and utilities": "octopusenergy",
"Arts, language and enrichment": "duolingo mikan voicetube ringle amazingtalker",
"Vocational and professional training": "class101 hahow inflearn fastcampus codeit teamsparta likelion elice goorm publy",
"Tutoring and test preparation": "qanda mildang studysapuri riiid",
"Wellness and holistic care": "headspace oura asleep",
"Spa and aesthetic care": "gangnamunni",
"Diagnostics and medical support": "lunit vuno humanscape",
"Primary and general care": "doctolib drnow ubie drdiary",
"Hospital and urgent care": "nhs",
"Pet care and services": "petfriends fitpet",
"Alternative lodging": "airbnb stayfolio",
"Travel planning and booking": "yanolja yeogiotte trivago ctrip skyscanner myrealtrip triple",
"Tours and visitor services": "getyourguide kkday funnow frip",
"Event support": "fever accupass",
"Passenger transportation": "uber bolt cabify tada kakaot tmap deutschebahn ns thsr trainline flixbus",
"Public transit": "citymapper",
"Air and sea transportation": "china-airlines evaair jal klm",
"Courier and delivery": "doordash deliveroo baemin yogiyo wolt barogo meituan",
"Vehicle rental and sharing": "socar greencar",
"Vehicle sales": "bmw bmw-m bugatti ferrari lamborghini hyundai kia renault tesla toyota heydealer gogoro",
"Vehicle repair and maintenance": "autopedia",
"Cafe and quick service": "starbucks peet-s",
"Restaurant": "catchtable tabling",
"Government and civic administration": "govuk uswds krds digital-agency-jp",
"Real estate sales and brokerage": "591 zigbang dabang hogangnono",
"Laundry and garment care": "laundrygo",
"Domestic and lifestyle support": "soomgo thumbtack",
"Coaching and matchmaking": "pairs nrise",
"Outdoor recreation": "komoot",
"Water recreation": "red-paddle-co",
}
EXTRA = set("""1win aljazeera binance bmw-m bugatti claude-ai dali-museum jobright mydealz nerdwallet playstation pubg-esports
 sap sega shopify vodafone walmart oracle together-ai x-ai opencode-ai linear linear-app stormboard""".split())
ALIAS = {"linear": "linear.app", "linear-app": "linear.app", "claude-ai": "claude", "together-ai": "together.ai",
         "x-ai": "x.ai", "opencode-ai": "opencode.ai"}  # same company under two slugs

PAT = re.compile(r"(?:^|/)(design-md|brand-inspiration|design-systems|examples|catalog|references|design-mds)/([^/]+)/DESIGN\.md$", re.I)
COLLECTION = {"kwakseongjae/oh-my-design": "oh-my-design", "xjli360/awesome-design-md-ecommerce": "awesome-design-md-ecommerce"}


def hexrgb(v):
    m = re.search(r"#([0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b", str(v))
    if not m:
        return None
    h = m.group(1)
    if len(h) == 3:
        h = "".join(c * 2 for c in h)
    return tuple(int(h[i:i + 2], 16) / 255 for i in (0, 2, 4))


def hue_bucket(rgb):
    h, l, s = colorsys.rgb_to_hls(*rgb)
    if s < 0.2 or l < 0.08 or l > 0.94:
        return "black" if l < 0.3 else "white" if l > 0.8 else "grey"
    d = h * 360
    for lim, name in ((15, "red"), (45, "orange"), (70, "yellow"), (165, "green"), (200, "teal"),
                      (255, "blue"), (290, "purple"), (345, "pink"), (361, "red")):
        if d < lim:
            return name


def features(y):
    f = {}
    col = y.get("colors") if isinstance(y.get("colors"), dict) else {}
    flat = {str(k).lower(): hexrgb(v) for k, v in col.items()}
    flat = {k: v for k, v in flat.items() if v}
    brand = None
    for key in ("brand", "brand-primary", "primary", "accent", "brand-accent", "interactive", "link"):
        if key in flat and hue_bucket(flat[key]) not in ("black", "white", "grey"):
            brand = flat[key]; break
    if brand is None:
        brand = next((v for v in flat.values() if hue_bucket(v) not in ("black", "white", "grey")), None)
    f["brand_hue"] = hue_bucket(brand) if brand else "none (monochrome)"
    f["brand_hex"] = "#%02x%02x%02x" % tuple(round(c * 255) for c in brand) if brand else ""
    bg = next((flat[k] for k in ("canvas", "background", "surface", "bg", "page") if k in flat), None)
    f["dark_canvas"] = None if bg is None else (0.2126 * bg[0] + 0.7152 * bg[1] + 0.0722 * bg[2]) < 0.25
    fams = collections.Counter()
    typ = y.get("typography") if isinstance(y.get("typography"), dict) else {}
    for v in typ.values():
        if isinstance(v, dict) and v.get("fontFamily"):
            fams[str(v["fontFamily"]).split(",")[0].strip(" '\"")] += 1
    f["font"] = fams.most_common(1)[0][0] if fams else ""
    radii = []
    rd = y.get("rounded") if isinstance(y.get("rounded"), dict) else {}
    for k, v in rd.items():
        m = re.match(r"^\s*(\d+(?:\.\d+)?)\s*(px)?\s*$", str(v))
        if m and float(m.group(1)) < 100 and str(k).lower() not in ("none", "full", "pill"):
            radii.append(float(m.group(1)))
    f["radius_px"] = statistics.median(radii) if radii else None
    f["n_colors"] = len(col)
    return f


def main():
    tax = json.load(open(TAX))["taxonomy"]
    fam2sec = {}
    for sec, fams in tax.items():
        for fam in fams:
            assert fam not in fam2sec, fam
            fam2sec[fam] = sec
    slug2fam = {}
    for fam, s in MAP.items():
        assert fam in fam2sec, f"unknown family {fam}"
        for slug in s.split():
            assert slug not in slug2fam, f"duplicate {slug}"
            slug2fam[slug] = fam

    best, coll = {}, collections.defaultdict(set)
    for line in open(FILES):
        d = json.loads(line)
        m = PAT.search(d["path"])
        if not m:
            continue
        slug = m.group(2).lower()
        url = d["source_url"] or ""
        src = next((v for k, v in COLLECTION.items() if k in url), "other")
        coll[slug].add(src)
        fm = re.match(r"^---\n(.*?)\n---", d["content"], re.S)
        if not fm:
            continue
        try:
            y = yaml.safe_load(fm.group(1))
        except Exception:
            continue
        if not isinstance(y, dict):
            continue
        body = d["content"][fm.end():]
        groups = [g for g in ("colors", "typography", "spacing", "rounded", "components") if isinstance(y.get(g), dict) and y[g]]
        rec = dict(slug=slug, name=str(y.get("name", "")).strip(), collection=src, source_url=url, sha256=d["sha256"],
                   words=len(body.split()), token_groups=len(groups),
                   n_typography=len(y["typography"]) if isinstance(y.get("typography"), dict) else 0,
                   lint_warnings=sum(x["severity"] == "warning" for x in d["linter_diagnostics"]))
        rec.update(features(y))
        rec["decent"] = rec["n_colors"] >= 4 and rec["n_typography"] >= 1 and rec["words"] >= 400 and rec["token_groups"] >= 3
        key = (src != "other", rec["decent"], rec["words"])
        if slug not in best or key > best[slug]["_k"]:
            rec["_k"] = key
            best[slug] = rec

    rows, seen = [], set()
    for slug, r in sorted(best.items()):
        if not (coll[slug] & set(COLLECTION.values()) or slug in EXTRA):
            continue
        canon = ALIAS.get(slug, slug)
        if slug in ALIAS and canon in best:
            continue  # keep the canonical entry only
        assert slug in slug2fam, f"unmapped {slug}"
        fam = slug2fam[slug]
        r.update(family=fam, sector=fam2sec[fam])
        rows.append(r); seen.add(slug)

    cols = ["sector", "family", "slug", "name", "decent", "brand_hue", "brand_hex", "dark_canvas", "font", "radius_px",
            "n_colors", "n_typography", "token_groups", "words", "lint_warnings", "collection", "source_url", "sha256"]
    rows.sort(key=lambda r: (r["sector"], r["family"], r["slug"]))
    with open(os.path.join(ROOT, "companies.csv"), "w", newline="") as fh:
        w = csv.DictWriter(fh, fieldnames=cols, extrasaction="ignore")
        w.writeheader(); w.writerows(rows)

    def agg(rs):
        dec = [r for r in rs if r["decent"]]
        hues = collections.Counter(r["brand_hue"] for r in dec)
        fonts = collections.Counter(r["font"] for r in dec if r["font"])
        rad = [r["radius_px"] for r in dec if r["radius_px"] is not None]
        canv = [r["dark_canvas"] for r in dec if r["dark_canvas"] is not None]
        return dict(companies=len(rs), decent=len(dec), coverage=coverage(len(dec)),
                    brand_hues=dict(hues.most_common()),
                    top_fonts=dict(fonts.most_common(5)), files_naming_a_font=sum(fonts.values()),
                    median_radius_px=statistics.median(rad) if rad else None,
                    dark_canvas_share=round(sum(canv) / len(canv), 2) if canv else None,
                    median_colors=statistics.median(r["n_colors"] for r in dec) if dec else None,
                    examples=[r["name"] or r["slug"] for r in sorted(dec, key=lambda r: -r["words"])[:8]])

    out = {"meta": {"companies": len(rows), "decent": sum(r["decent"] for r in rows),
                    "decent_rule": "≥4 colours, ≥1 typography token, ≥3 of 5 token groups, ≥400 words of prose",
                    "note": "Files are third-party reconstructions of public websites, not files published by the companies."},
           "sectors": {}}
    bysec = collections.defaultdict(list)
    for r in rows:
        bysec[r["sector"]].append(r)
    for sec in tax:
        rs = bysec.get(sec, [])
        entry = agg(rs)
        fams = collections.defaultdict(list)
        for r in rs:
            fams[r["family"]].append(r)
        entry["families"] = {f: agg(v) for f, v in sorted(fams.items(), key=lambda kv: -len(kv[1]))}
        out["sectors"][sec] = entry
    json.dump(out, open(os.path.join(ROOT, "sectors.json"), "w"), indent=1, ensure_ascii=False)

    app = {"meta": {**out["meta"], "version": "0.1.0", "updated": "2026-11-28",
                    "coverage_levels": "strong: 50+ decent files, thin: 10-49, anecdotal: 1-9, none: 0. Only 'strong' is fit to use as a default.",
                    "source": "research/sector-design-md (build.py) over the DesignSpecs dataset"},
           "sectors": {}}
    for sec in tax:
        e = dict(out["sectors"][sec])
        fam_entries = {}
        for fam in tax[sec]:
            rs = [r for r in bysec.get(sec, []) if r["family"] == fam]
            fe = agg(rs)
            fe["company_list"] = [dict(slug=r["slug"], name=r["name"] or r["slug"], decent=r["decent"], brand_hex=r["brand_hex"],
                                       brand_hue=r["brand_hue"], radius_px=r["radius_px"], source_url=r["source_url"]) for r in rs]
            fam_entries[fam] = fe
        e["families"] = fam_entries
        app["sectors"][sec] = e
    json.dump(app, open(APP_JSON, "w"), indent=1, ensure_ascii=False)

    L = ["# Company DESIGN.md files by ChatGPT business sector", "",
         f"{out['meta']['companies']} companies with a DESIGN.md in the DesignSpecs dataset, each assigned to one family of the "
         f"ChatGPT business taxonomy. {out['meta']['decent']} files pass the quality bar ({out['meta']['decent_rule']}).", "",
         "**Read this first:** these files were written by third parties from the companies' public websites "
         "(collections `oh-my-design`, `awesome-design-md-ecommerce` and VoltAgent `awesome-design-md` copies). "
         "They show what a sector's brands look like, not that the companies use DESIGN.md themselves. "
         "Sector assignment was done by hand, one family per company; conglomerates sit in their main business.", "",
         "Files: [companies.csv](companies.csv) (one row per company, with source link), [sectors.json](sectors.json) "
         "(patterns per sector and family), [build.py](build.py) (regenerates all of them). "
         "The onboarding app reads `onboarding/data/sector-design-patterns.json`, which holds the same patterns for all 21 sectors "
         "and every family, with the companies behind each.", "",
         "## Sector overview", "",
         "Patterns are computed over the decent files only. Brand hue is the hue of the brand/primary colour token.", "",
         "| Sector | Companies | Decent | Coverage | Most common brand hues | Median radius | Dark canvas | Top fonts |",
         "|---|---|---|---|---|---|---|---|"]
    for sec, e in sorted(out["sectors"].items(), key=lambda kv: -kv[1]["companies"]):
        if not e["companies"]:
            L.append(f"| {sec} | 0 | 0 | none | – | – | – | – |")
            continue
        hues = ", ".join(f"{k} {v}" for k, v in list(e["brand_hues"].items())[:3])
        fonts = ", ".join(f"{k} {v}" for k, v in list(e["top_fonts"].items())[:3]) if e["files_naming_a_font"] >= 10 else "too few files name one"
        rad = "–" if e["median_radius_px"] is None else f"{e['median_radius_px']:g} px"
        dk = "–" if e["dark_canvas_share"] is None else f"{round(e['dark_canvas_share'] * 100)} %"
        L.append(f"| {sec} | {e['companies']} | {e['decent']} | {e['coverage']} | {hues} | {rad} | {dk} | {fonts} |")
    empty = [s for s, e in out["sectors"].items() if not e["companies"]]
    L += ["", "Coverage: strong = 50 or more decent files, thin = 10–49, anecdotal = 1–9. Only strong is fit to use as a default.",
          "", "Sectors with no company file: " + "; ".join(empty) + ".", "", "## Companies by sector and family", ""]
    for sec in tax:
        rs = bysec.get(sec)
        if not rs:
            continue
        L += [f"### {sec} ({len(rs)})", ""]
        fams = collections.defaultdict(list)
        for r in rs:
            fams[r["family"]].append(r)
        for fam, v in sorted(fams.items(), key=lambda kv: -len(kv[1])):
            names = ", ".join(f"[{r['name'] or r['slug']}]({r['source_url']})" + ("" if r["decent"] else "°") for r in v)
            L.append(f"- **{fam}** ({len(v)}): {names}")
        L.append("")
    L.append("° = file does not pass the quality bar.")
    open(os.path.join(ROOT, "README.md"), "w").write("\n".join(L) + "\n")
    print(json.dumps(out["meta"], ensure_ascii=False))
    for sec, e in sorted(out["sectors"].items(), key=lambda kv: -kv[1]["companies"]):
        if e["companies"]:
            print(f"{e['companies']:4d} {e['decent']:4d} {e['coverage']:9s} {sec} | hues {list(e['brand_hues'].items())[:4]} | r {e['median_radius_px']} | dark {e['dark_canvas_share']} | fonts {e['files_naming_a_font']} {list(e['top_fonts'].items())[:3]}")


if __name__ == "__main__":
    main()
