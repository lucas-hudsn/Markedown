"""Benchmark: does sending several labelling requests at once raise pages per minute?

Sends the same region-labelling request N times, first one after another, then all at once, and
reports pages per minute for each. If Ollama serves one request per model at a time
(OLLAMA_NUM_PARALLEL=1), the two numbers are the same.

Usage
  python bench_throughput.py --model gemma4:12b --pdf ../../../../onboarding/data/examples/example-document.pdf \
      --page 2 --n 4 [--style coords] [--think false|prefill]
"""

from __future__ import annotations

import argparse
import json
import time
from concurrent.futures import ThreadPoolExecutor

import pymupdf

import bench_regions
import lab


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--model", required=True)
    ap.add_argument("--pdf", required=True)
    ap.add_argument("--page", type=int, default=1)
    ap.add_argument("--n", type=int, default=4)
    ap.add_argument("--style", default="coords", choices=["som", "coords", "text"])
    ap.add_argument("--think", default="false", choices=["false", "prefill"])
    a = ap.parse_args()
    page = pymupdf.open(a.pdf)[a.page - 1]
    regions = lab.extract_regions(page)
    ids = [r["id"] for r in regions]
    image = None if a.style == "text" else [lab.render(page, 720, regions if a.style == "som" else None)[0]]
    prompt = bench_regions.build_prompt(a.style, "slim", regions)
    schema = bench_regions.build_schema("slim", ids)
    prefill = lab.NO_THINK_PREFILL if a.think == "prefill" else None

    def one(_):
        return lab.ollama_chat(a.model, prompt, system=lab.SYSTEM, images=image, schema=schema, think=False,
                               num_predict=20 * len(ids) + 80, prefill=prefill)

    one(0)  # warm up
    for label, workers in (("one after another", 1), (f"{a.n} at once", a.n)):
        t = time.time()
        with ThreadPoolExecutor(workers) as ex:
            res = list(ex.map(one, range(a.n)))
        total = time.time() - t
        print(json.dumps({"model": a.model, "mode": label, "requests": a.n, "total_s": round(total, 1),
                          "pages_per_min": round(a.n / total * 60, 1), "failures": sum(1 for r in res if r["failure"]),
                          "per_call_wall_s": [r["wall_s"] for r in res], "tok_per_s": [r["tok_per_s"] for r in res]}), flush=True)


if __name__ == "__main__":
    main()
