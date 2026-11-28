"""Step 0: parse the DesignSpecs dump once into a local cache (the cache stays OUTSIDE the repo).

Usage: python -I utility_parse.py <dataset_dir> <cache_dir>

Writes <cache_dir>/tokens.jsonl: one record per unique file (sha256) with parsed YAML token groups,
the repos it occurs in, linter warning rule ids, section headings and Do's/Don'ts bullets.
The cache holds dataset content (academic-use licence): never copy it into the repository.
"""
import collections, json, os, re, sys
from pathlib import Path
import yaml

ds, cache = sys.argv[1:3]
FM = re.compile(r"\A﻿?---\s*\r?\n(.*?)\r?\n---\s*(?:\r?\n|\Z)", re.S)


def _safe_child(base_dir: str, filename: str) -> Path:
    base = Path(base_dir).resolve()
    target = (base / os.path.basename(filename)).resolve()
    if not target.is_relative_to(base):
        raise ValueError(f"Path escapes base directory: {filename!r}")
    return target


# pass 1: provenance per sha (all repos, linter rules of the first occurrence)
prov = {}
with _safe_child(ds, "files.jsonl").open(encoding="utf-8") as fh:
    for line in fh:
        r = json.loads(line)
        p = prov.get(r["sha256"])
        if p is None:
            p = prov[r["sha256"]] = {"repos": [], "paths": [], "warn": sorted({d.get("rule") or "typography-prop" for d in r["linter_diagnostics"] if d.get("severity") == "warning"}),
                                     "n": 0}
        p["n"] += 1
        if r["repo_id"] not in p["repos"]:
            p["repos"].append(r["repo_id"])
        if len(p["paths"]) < 3:
            p["paths"].append(r["path"])


def strmap(d):
    """Keep scalar leaves as strings; nested dicts one level deep."""
    out = {}
    if not isinstance(d, dict):
        return out
    for k, v in d.items():
        k = str(k)
        if isinstance(v, dict):
            out[k] = {str(a): (str(b) if not isinstance(b, (dict, list)) else None) for a, b in v.items()}
        elif isinstance(v, (str, int, float)):
            out[k] = str(v)
    return out


stats = collections.Counter()
with _safe_child(cache, "tokens.jsonl").open("w", encoding="utf-8") as out, _safe_child(ds, "contents.jsonl").open(encoding="utf-8") as contents_fh:
    for line in contents_fh:
        r = json.loads(line)
        stats["unique"] += 1
        c = r["content"]
        m = FM.match(c)
        if not m:
            stats["no_frontmatter"] += 1
            continue
        try:
            fm = yaml.safe_load(m.group(1))
        except Exception:
            stats["yaml_error"] += 1
            continue
        if not isinstance(fm, dict):
            stats["yaml_not_map"] += 1
            continue
        body = c[m.end():]
        heads = [(mm.start(), re.sub(r"^\d+[.)]?\s*", "", mm.group(1)).strip()) for mm in re.finditer(r"^##\s+(.+?)\s*$", body, re.M)]
        # Do's and Don'ts bullets
        bullets = []
        for i, (pos, h) in enumerate(heads):
            if re.search(r"do.?s\s*(and|&|/)\s*don", h, re.I):
                end = heads[i + 1][0] if i + 1 < len(heads) else len(body)
                bullets = [" ".join(b.split()) for b in re.findall(r"^\s*[-*]\s+(.+)$", body[pos:end], re.M)]
                break
        p = prov.get(r["sha256"], {"repos": [], "paths": [], "warn": [], "n": 0})
        rec = {
            "sha": r["sha256"], "repos": p["repos"], "paths": p["paths"], "n_files": p["n"], "warn": p["warn"],
            "name": str(fm.get("name") or "")[:120], "description": str(fm.get("description") or "")[:400],
            "colors": strmap(fm.get("colors")), "typography": strmap(fm.get("typography")),
            "rounded": strmap(fm.get("rounded")), "spacing": strmap(fm.get("spacing")),
            "components": strmap(fm.get("components")),
            "extra_keys": [str(k) for k in fm if k not in ("name", "description", "version", "colors", "typography", "rounded", "spacing", "components", "omitted")],
            "headings": [h for _, h in heads][:40], "dd": bullets[:60], "body_len": len(body),
        }
        out.write(json.dumps(rec, ensure_ascii=False) + "\n")
        stats["parsed"] += 1
print(dict(stats))
