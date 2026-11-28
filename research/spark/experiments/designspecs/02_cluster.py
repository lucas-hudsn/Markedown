"""Pass 2: near-duplicate clustering of unique contents.

Usage: python -I 02_cluster.py <scratch_dir>
Reads features.jsonl, writes clusters.json {sha: {"c50": id, "c80": id}} to scratch.

Method: bottom-64 sketch of 4-word prose shingles (numbers and hex values masked, see
01_features.sketch). Candidate pairs share >= 2 of their 12 smallest shingle hashes; Jaccard is
then estimated from the two bottom-64 sketches. Union-find at J >= 0.5 ("same lineage": a file
plus its edited copies/versions) and J >= 0.8 ("near-identical"). Files with fewer than 8 prose
words have no sketch; they are merged only by identical (name, palette).
"""
import collections
import itertools
import json
import os
import sys
from pathlib import Path

SCRATCH = sys.argv[1].rstrip("/")
K = 64


def _safe_child(base_dir: str, filename: str) -> Path:
    base = Path(base_dir).resolve()
    target = (base / os.path.basename(filename)).resolve()
    if not target.is_relative_to(base):
        raise ValueError(f"Path escapes base directory: {filename!r}")
    return target


with _safe_child(SCRATCH, "features.jsonl").open(encoding="utf-8") as _fh:
    F = [json.loads(line) for line in _fh]
idx = {f["sha256"]: i for i, f in enumerate(F)}


class UF:
    def __init__(self, n):
        self.p = list(range(n))

    def find(self, x):
        while self.p[x] != x:
            self.p[x] = self.p[self.p[x]]
            x = self.p[x]
        return x

    def union(self, a, b):
        a, b = self.find(a), self.find(b)
        if a != b:
            self.p[max(a, b)] = min(a, b)


def jaccard(a, b):
    """Bottom-k Jaccard estimate from two sorted sketches."""
    k = min(K, len(a), len(b))
    if k == 0:
        return 0.0
    sa, sb = set(a), set(b)
    union_k = sorted(sa | sb)[:k]
    return sum(1 for x in union_k if x in sa and x in sb) / k


buckets = collections.defaultdict(list)
for i, f in enumerate(F):
    for h in f["sketch"][:12]:
        buckets[h].append(i)

pair_hits = collections.Counter()
skipped = 0
for h, members in buckets.items():
    if len(members) < 2:
        continue
    if len(members) > 1500:  # boilerplate shingle shared by a whole generator family
        skipped += 1
        continue
    for a, b in itertools.combinations(members, 2):
        pair_hits[(a, b)] += 1

uf50, uf80 = UF(len(F)), UF(len(F))
n_cand = n50 = n80 = 0
for (a, b), hits in pair_hits.items():
    if hits < 2:
        continue
    n_cand += 1
    j = jaccard(F[a]["sketch"], F[b]["sketch"])
    if j >= 0.5:
        uf50.union(a, b)
        n50 += 1
    if j >= 0.8:
        uf80.union(a, b)
        n80 += 1

# identical (name, palette) => same system even when the prose was rewritten or translated
by_np = collections.defaultdict(list)
for i, f in enumerate(F):
    if f["name"] and f["palette_hash"] and f["n_palette_unique"] >= 5:
        by_np[(f["name"].strip().lower(), f["palette_hash"])].append(i)
n_np = 0
for members in by_np.values():
    for m in members[1:]:
        if uf50.find(m) != uf50.find(members[0]):
            n_np += 1
        uf50.union(members[0], m)

out = {f["sha256"]: {"c50": uf50.find(i), "c80": uf80.find(i)} for i, f in enumerate(F)}
_safe_child(SCRATCH, "clusters.json").write_text(json.dumps(out), encoding="utf-8")
c50 = collections.Counter(v["c50"] for v in out.values())
c80 = collections.Counter(v["c80"] for v in out.values())
print(json.dumps({
    "unique_contents": len(F),
    "no_sketch": sum(1 for f in F if not f["sketch"]),
    "skipped_boilerplate_buckets": skipped,
    "candidate_pairs": n_cand, "pairs_j50": n50, "pairs_j80": n80,
    "merges_by_name_palette": n_np,
    "clusters_j80": len(c80), "clusters_j50_plus_name_palette": len(c50),
    "largest_c50": c50.most_common(10),
    "c50_size_hist": sorted(collections.Counter(min(v, 20) for v in c50.values()).items()),
}, indent=1))
