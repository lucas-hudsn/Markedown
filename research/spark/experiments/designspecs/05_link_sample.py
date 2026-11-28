"""Q4 side checks that need the network (small samples only, public metadata).

Usage: python -I 05_link_sample.py <dataset_dir> <scratch_dir>
 (a) liveness of 40 site URLs found in the dataset (samples_urls.json from 03_census.py)
 (b) GitHub `homepage` / `has_pages` for 60 non-Stitch and 40 Stitch-only own-project repos.
     The dataset schema has no homepage field, so this is the only way to estimate it.
     Uses the `gh` CLI (authenticated, read-only GET on public repos); unauthenticated access
     is limited to 60 requests per hour and IP.
 (c) liveness of the homepage URLs found in (b).
Writes homepage_sample.json to scratch and prints counts.
"""
import collections
import json
import os
import random
import re
import shutil
import subprocess
import sys
from pathlib import Path
from urllib.parse import urlparse

DATA, SCRATCH = sys.argv[1].rstrip("/"), sys.argv[2].rstrip("/")
random.seed(42)
UA = "Mozilla/5.0 (research liveness check)"
REPO_SLUG_RE = re.compile(r"^[A-Za-z0-9._-]+/[A-Za-z0-9._-]+$")
CURL_BIN = shutil.which("curl")
GH_BIN = shutil.which("gh")


def _safe_child(base_dir: str, filename: str) -> Path:
    base = Path(base_dir).resolve()
    target = (base / os.path.basename(filename)).resolve()
    if not target.is_relative_to(base):
        raise ValueError(f"Path escapes base directory: {filename!r}")
    return target


def status(url):
    if not url.startswith(("http://", "https://")):
        url = "https://" + url
    parsed = urlparse(url)
    if parsed.scheme not in ("http", "https") or not parsed.netloc or not CURL_BIN:
        return "ERR"
    try:
        return subprocess.run(  # noqa: S603
            [CURL_BIN, "-s", "-o", "/dev/null", "-L", "-m", "8", "-A", UA, "-w", "%{http_code}", "--", url],
            capture_output=True, text=True, timeout=12, check=False,
        ).stdout.strip()
    except Exception:
        return "ERR"


# (a)
urls = json.loads(_safe_child(SCRATCH, "samples_urls.json").read_text(encoding="utf-8"))[:40]
print("dataset URLs:", dict(collections.Counter(status(x["url"]) for x in urls)))

# (b)
repos = {}
with _safe_child(DATA, "repositories.jsonl").open(encoding="utf-8") as _fh:
    for line in _fh:
        r = json.loads(line)
        repos[r["repo_id"]] = r["full_name"]
ef, d = set(), set()
with _safe_child(SCRATCH, "file_classes.jsonl").open(encoding="utf-8") as _fh:
    for line in _fh:
        x = json.loads(line)
        if x["cls"][0] in "EF":
            ef.add(x["repo_id"])
        elif x["cls"][0] == "D":
            d.add(x["repo_id"])
d -= ef
sample = [("EF", r) for r in random.sample(sorted(ef), 60)] + [("D", r) for r in random.sample(sorted(d), 40)]
out = []
for grp, rid in sample:
    repo_slug = repos[rid]
    if not GH_BIN or not REPO_SLUG_RE.fullmatch(repo_slug):
        out.append({"grp": grp, "repo": repo_slug, "status": "invalid"})
        continue
    p = subprocess.run(  # noqa: S603
        [GH_BIN, "api", "repos/" + repo_slug, "--jq", "{homepage:.homepage,has_pages:.has_pages}"],
        capture_output=True, text=True, timeout=20, check=False,
    )
    if p.returncode == 0:
        out.append({"grp": grp, "repo": repo_slug, "status": "ok", **json.loads(p.stdout)})
    else:
        out.append({"grp": grp, "repo": repo_slug, "status": "gone"})
_safe_child(SCRATCH, "homepage_sample.json").write_text(json.dumps(out, indent=0), encoding="utf-8")
for g in ("EF", "D"):
    ok = [o for o in out if o["grp"] == g and o["status"] == "ok"]
    print(g, "sampled", sum(o["grp"] == g for o in out), "still public", len(ok),
          "homepage", sum(bool(o.get("homepage")) for o in ok),
          "homepage or pages", sum(bool(o.get("homepage")) or bool(o.get("has_pages")) for o in ok))

# (c)
hp = [o["homepage"] for o in out if o.get("homepage")]
print("homepage URLs:", dict(collections.Counter(status(u) for u in hp)),
      "deploy-host", sum(bool(re.search(r"vercel\.app|netlify\.app|github\.io|pages\.dev|web\.app", u)) for u in hp), "of", len(hp))
