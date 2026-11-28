"""Pass 1: one feature row per unique DESIGN.md content (sha256).

Usage: python -I 01_features.py <dataset_dir> <scratch_dir> [tailwind4_colors.js]
Writes <scratch>/features.jsonl and <scratch>/files_slim.jsonl. Both stay OUTSIDE the repo
(they hold derived dataset content: names, palettes, sketches).
"""
import collections
import hashlib
import json
import re
import sys
import zlib

sys.path.insert(0, __file__.rsplit("/", 1)[0])
import dslib  # noqa: E402

DATA, SCRATCH = sys.argv[1].rstrip("/"), sys.argv[2].rstrip("/")
TW4 = sys.argv[3] if len(sys.argv) > 3 else None
DEFAULTS = dslib.default_table(TW4)

H_RE = re.compile(r"^(#{1,3})\s+(.+?)\s*#*\s*$", re.M)
CODE_RE = re.compile(r"```.*?```", re.S)
TABLE_RE = re.compile(r"^\s*\|.*$", re.M)
WORD_RE = re.compile(r"[a-zà-ÿЀ-ӿ぀-ヿ一-鿿']+")
URL_RE = re.compile(r"https?://[^\s)>\]\"'`,]+")
DODONT_RE = re.compile(r"^#{2,3}\s+.*do['’]?s?\b.*don['’]?t", re.I | re.M)

M3_ROLES = {
    "surface-dim", "surface-bright", "surface-container-lowest", "surface-container-low",
    "surface-container", "surface-container-high", "surface-container-highest", "on-surface-variant",
    "inverse-surface", "inverse-on-surface", "outline-variant", "surface-tint", "on-primary-container",
    "inverse-primary", "on-secondary-container", "tertiary-container", "on-tertiary-container",
    "error-container", "on-error-container", "primary-fixed", "primary-fixed-dim", "on-primary-fixed",
    "on-primary-fixed-variant", "secondary-fixed", "secondary-fixed-dim", "on-secondary-fixed",
    "on-secondary-fixed-variant", "tertiary-fixed", "tertiary-fixed-dim", "on-tertiary-fixed",
    "on-tertiary-fixed-variant", "surface-variant",
}

FINGERPRINTS = {
    "stitch": r"\bstitch\b",
    "generated_by": r"\b(auto[- ]?generated|generated (by|with|from|using)|created (by|with) (claude|chatgpt|codex|gemini|cursor|stitch|ai)|extracted (by|with|from|using)|reverse[- ]engineered)\b",
    "awesome_design_md": r"awesome-design-md|getdesign\.md|voltagent|awesome-design-skills|design-md-chrome",
    "inspired_by": r"\binspired by\b|\bin the style of\b|-inspired\b|\bdesign language of\b",
    "agent_prompt_guide": r"^#{1,3}\s+.*agent prompt guide",
    "tailwind_mention": r"\btailwind\b",
    "shadcn_mention": r"\bshadcn\b",
    "css_file_mention": r"\b(globals?\.css|tailwind\.config\.[jt]s|index\.css|styles?\.css|tokens\.css|theme\.css|variables\.css|app\.css)\b",
    "figma_mention": r"\bfigma\b",
    "creative_north_star": r"creative north star",
    "h1_design_system_colon": r"^#\s+design system:\s",
    "placeholder": r"\b(lorem ipsum|your brand|your product|\[brand name\]|\{\{.*?\}\}|example\.com|acme)\b",
}
FP_RE = {k: re.compile(v, re.I | re.M) for k, v in FINGERPRINTS.items()}

PRIMARY_EXACT = ["primary", "brand", "brand-primary", "primary-500", "primary.500", "primary.default",
                 "primary-default", "primary-600", "accent", "brand-500", "brand.primary", "primary.base",
                 "primary-base", "primary.main", "primary-main", "brand-accent", "accent-primary"]


def pick_primary(flat_rgb):
    low = {k.lower(): v for k, v in flat_rgb.items()}
    for k in PRIMARY_EXACT:
        if k in low:
            return k, low[k]
    for k, v in low.items():
        if ("primary" in k or "brand" in k or k.startswith("accent")) and not re.search(
                r"\bon[-_.]|container|text|fg|foreground|hover|muted|subtle|fixed|inverse|bg|background|surface|border|light|dark|soft|tint", k):
            return k, v
    return None, None


def sketch(body, k=64):
    """Bottom-k sketch of 4-word shingles over prose (numbers and hex masked)."""
    t = CODE_RE.sub(" ", body).lower()
    t = re.sub(r"#[0-9a-f]{3,8}\b", " hx ", t)
    t = re.sub(r"\d+(\.\d+)?", " n ", t)
    words = WORD_RE.findall(t)
    if len(words) < 8:
        return [], len(words)
    hs = set()
    for i in range(len(words) - 3):
        hs.add(zlib.crc32(" ".join(words[i:i + 4]).encode()))
    return sorted(hs)[:k], len(words)


def main():
    n = 0
    with dslib.safe_dir_file(SCRATCH, "features.jsonl").open("w", encoding="utf-8") as out, dslib.safe_dir_file(DATA, "contents.jsonl").open(encoding="utf-8") as contents_fh:
        for line in contents_fh:
            r = json.loads(line)
            text = r["content"]
            fm_text, body = dslib.split_front_matter(text)
            fm, ok = dslib.parse_front_matter(fm_text)
            f = {"sha256": r["sha256"], "bytes": len(text.encode()), "yaml_ok": ok}
            f["name"] = str(fm.get("name"))[:120] if fm.get("name") is not None else None
            f["description"] = str(fm.get("description"))[:300] if fm.get("description") else None
            f["fm_keys"] = [str(k) for k in fm.keys()][:40]

            # ---- colours
            colors = dslib.flatten(fm.get("colors")) if isinstance(fm.get("colors"), dict) else {}
            flat_rgb = {}
            for k, v in colors.items():
                rgb = dslib.to_rgb(v) if isinstance(v, str) else None
                if rgb:
                    flat_rgb[str(k)] = rgb
            f["n_colors"] = len(colors)
            f["n_colors_parsed"] = len(flat_rgb)
            keys_low = {str(k).lower().replace("_", "-") for k in colors}
            f["m3_roles"] = len(keys_low & M3_ROLES)
            f["color_keys_hash"] = hashlib.sha256("|".join(sorted(keys_low)).encode()).hexdigest()[:12] if colors else None
            hexes = [dslib.rgb_hex(v) for v in flat_rgb.values()]
            f["palette_hash"] = hashlib.sha256("|".join(sorted(hexes)).encode()).hexdigest()[:12] if hexes else None
            f["palette"] = sorted(set(hexes))[:120]
            pk, prgb = pick_primary(flat_rgb)
            f["primary_key"] = pk
            f["primary"] = dslib.rgb_hex(prgb) if prgb else None
            f["primary_default"] = DEFAULTS.get(f["primary"]) if prgb else None
            chrom = [h for h, v in zip(hexes, flat_rgb.values()) if dslib.chroma(v) >= 15]
            f["n_chromatic"] = len(set(chrom))
            f["n_chromatic_default"] = len({h for h in chrom if h in DEFAULTS})
            f["n_palette_default"] = len({h for h in hexes if h in DEFAULTS})
            f["n_palette_unique"] = len(set(hexes))

            # ---- typography
            typo = fm.get("typography") if isinstance(fm.get("typography"), dict) else {}
            fams, sizes, levels = collections.Counter(), [], 0
            for k, v in typo.items():
                if isinstance(v, dict):
                    levels += 1
                    fl = dslib.font_list(v.get("fontFamily"))
                    if fl:
                        fams[fl[0]] += 1
                    s = dslib.px(v.get("fontSize"))
                    if s:
                        sizes.append(s)
            f["typo_levels"] = levels
            f["typo_keys_hash"] = hashlib.sha256("|".join(sorted(str(k).lower() for k in typo)).encode()).hexdigest()[:12] if typo else None
            f["fonts"] = [x for x, _ in fams.most_common(6)]
            f["font_main"] = fams.most_common(1)[0][0] if fams else None
            f["n_font_sizes"] = len(set(sizes))

            # ---- rounded / spacing / components
            rounded = fm.get("rounded") if isinstance(fm.get("rounded"), dict) else {}
            rv = {str(k).lower(): dslib.px(v) for k, v in rounded.items()}
            f["rounded"] = {k: v for k, v in rv.items() if v is not None and k in ("sm", "md", "lg", "default", "xl", "base")}
            f["n_rounded"] = len(rounded)
            f["n_spacing"] = len(fm.get("spacing")) if isinstance(fm.get("spacing"), dict) else 0
            comps = fm.get("components") if isinstance(fm.get("components"), dict) else {}
            f["n_components"] = len(comps)

            # ---- body structure
            heads = [(len(m.group(1)), m.group(2).strip().lower()) for m in H_RE.finditer(CODE_RE.sub("", body))]
            h2 = [re.sub(r"^\d+[.)]\s*", "", h) for lvl, h in heads if lvl == 2]
            f["h1"] = next((h for lvl, h in heads if lvl == 1), None)
            f["h2"] = h2[:40]
            f["skeleton_hash"] = hashlib.sha256("|".join(h2).encode()).hexdigest()[:12] if h2 else None
            prose = TABLE_RE.sub(" ", CODE_RE.sub(" ", H_RE.sub(" ", body)))
            f["prose_words"] = len(re.findall(r"\S+", prose))
            m = DODONT_RE.search(body)
            entries = 0
            if m:
                sec = body[m.end():]
                nxt = re.search(r"^#{1,2}\s", sec, re.M)
                sec = sec[:nxt.start()] if nxt else sec
                entries = len(re.findall(r"^\s*(?:[-*+]|\d+\.)\s+\S", sec, re.M))
            f["dodont"] = bool(m)
            f["dodont_entries"] = entries
            f["why_words"] = len(re.findall(r"\b(because|so that|rationale|in order to|ensures?|avoids?|rather than|instead of|never|always|must)\b", prose, re.I))

            # ---- fingerprints, urls
            f["fp"] = {k: len(rx.findall(text)) for k, rx in FP_RE.items() if rx.search(text)}
            urls = []
            for u in URL_RE.findall(text):
                u = u.rstrip(".;:*")
                if u not in urls:
                    urls.append(u)
            f["urls"] = urls[:30]
            fm_urls = {}
            for k, v in dslib.flatten(fm).items():
                if isinstance(v, str) and v.startswith("http") and not k.startswith(("colors", "typography", "components")):
                    fm_urls[k] = v[:300]
            f["fm_urls"] = fm_urls
            f["sketch"], f["sketch_words"] = sketch(body)
            f["lang_cjk"] = len(re.findall(r"[぀-ヿ一-鿿가-힯]", body)) > 50
            out.write(json.dumps(f, ensure_ascii=False) + "\n")
            n += 1
    print("contents", n)

    # ---- slim file index (no content)
    n = 0
    with dslib.safe_dir_file(SCRATCH, "files_slim.jsonl").open("w", encoding="utf-8") as out, dslib.safe_dir_file(DATA, "files.jsonl").open(encoding="utf-8") as files_fh:
        for line in files_fh:
            r = json.loads(line)
            rules = collections.Counter(
                (d.get("rule") or "?") for d in r["linter_diagnostics"] if d["severity"] == "warning")
            out.write(json.dumps({
                "sha256": r["sha256"], "repo_id": r["repo_id"], "path": r["path"],
                "commit_sha": r["commit_sha"], "source_url": r["source_url"], "warn": dict(rules),
            }) + "\n")
            n += 1
    print("files", n)


if __name__ == "__main__":
    main()
