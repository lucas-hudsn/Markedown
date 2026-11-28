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
import random
import re
import subprocess
import sys

DATA, SCRATCH = sys.argv[1].rstrip("/"), sys.argv[2].rstrip("/")
random.seed(42)
UA = "Mozilla/5.0 (research liveness check)"


def status(url):
    if not url.startswith("http"):
        url = "https://" + url
    try:
        return subprocess.run(["curl", "-s", "-o", "/dev/null", "-L", "-m", "8", "-A", UA, "-w", "%{http_code}", url],
                              capture_output=True, text=True, timeout=12).stdout.strip()
    except Exception:
        return "ERR"


# (a)
urls = json.load(open(f"{SCRATCH}/samples_urls.json"))[:40]
print("dataset URLs:", dict(collections.Counter(status(x["url"]) for x in urls)))

# (b)
repos = {}
for l in open(f"{DATA}/repositories.jsonl"):
    r = json.loads(l)
    repos[r["repo_id"]] = r["full_name"]
ef, d = set(), set()
for l in open(f"{SCRATCH}/file_classes.jsonl"):
    x = json.loads(l)
    if x["cls"][0] in "EF":
        ef.add(x["repo_id"])
    elif x["cls"][0] == "D":
        d.add(x["repo_id"])
d -= ef
sample = [("EF", r) for r in random.sample(sorted(ef), 60)] + [("D", r) for r in random.sample(sorted(d), 40)]
out = []
for grp, rid in sample:
    p = subprocess.run(["gh", "api", "repos/" + repos[rid], "--jq",
                        "{homepage:.homepage,has_pages:.has_pages}"], capture_output=True, text=True, timeout=20)
    if p.returncode == 0:
        out.append({"grp": grp, "repo": repos[rid], "status": "ok", **json.loads(p.stdout)})
    else:
        out.append({"grp": grp, "repo": repos[rid], "status": "gone"})
json.dump(out, open(f"{SCRATCH}/homepage_sample.json", "w"), indent=0)
for g in ("EF", "D"):
    ok = [o for o in out if o["grp"] == g and o["status"] == "ok"]
    print(g, "sampled", sum(o["grp"] == g for o in out), "still public", len(ok),
          "homepage", sum(bool(o.get("homepage")) for o in ok),
          "homepage or pages", sum(bool(o.get("homepage")) or bool(o.get("has_pages")) for o in ok))

# (c)
hp = [o["homepage"] for o in out if o.get("homepage")]
print("homepage URLs:", dict(collections.Counter(status(u) for u in hp)),
      "deploy-host", sum(bool(re.search(r"vercel\.app|netlify\.app|github\.io|pages\.dev|web\.app", u)) for u in hp), "of", len(hp))
