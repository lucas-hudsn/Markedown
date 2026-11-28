"""Benchmark: embedding speed of qwen3-embedding:0.6b on the Spark. Speed and dimension only; no index is built.

Two workloads:
  docs   whole markdown documents (e.g. the DESIGN.md specs in DesignSpecs/dataset/contents.jsonl)
  lines  short text lines (the text lines of a document), cut from the same documents

Usage
  python bench_embed.py --jsonl /path/to/contents.jsonl --field content --docs 48 --lines 512 \
      [--model qwen3-embedding:0.6b] [--num-ctx 8192]
"""

from __future__ import annotations

import argparse
import json
import os
import statistics
import time
from pathlib import Path

import lab


def _safe_cli_path(raw: str) -> Path:
    p = Path(raw)
    if ".." in p.parts:
        raise ValueError(f"Parent traversal not allowed: {raw!r}")
    resolved = p.resolve()
    parent = resolved.parent.resolve()
    checked = (parent / os.path.basename(resolved.name)).resolve()
    if not checked.is_relative_to(parent):
        raise ValueError(f"Invalid path: {raw!r}")
    return checked


def embed(model, inputs, num_ctx=None):
    payload = {"model": model, "input": inputs, "truncate": True, "keep_alive": "10m"}
    if num_ctx:
        payload["options"] = {"num_ctx": num_ctx}
    t = time.time()
    d = lab.ollama_post_json("/api/embed", payload, timeout_s=600)
    return time.time() - t, d


def run(model, texts, batch, num_ctx, label):
    walls, tokens, dim = [], 0, None
    t0 = time.time()
    for i in range(0, len(texts), batch):
        w, d = embed(model, texts[i:i + batch], num_ctx)
        walls.append(w)
        tokens += d.get("prompt_eval_count", 0)
        dim = len(d["embeddings"][0])
    total = time.time() - t0
    chars = sum(len(t) for t in texts)
    row = {"workload": label, "n": len(texts), "batch": batch, "num_ctx": num_ctx or "default", "dim": dim,
           "mean_chars": round(chars / len(texts)), "tokens": tokens, "mean_tokens": round(tokens / len(texts)),
           "total_s": round(total, 2), "items_per_s": round(len(texts) / total, 1), "tokens_per_s": round(tokens / total),
           "p50_call_s": round(statistics.median(walls), 3)}
    print(json.dumps(row), flush=True)
    return row


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--jsonl", required=True)
    ap.add_argument("--field", default="content")
    ap.add_argument("--model", default="qwen3-embedding:0.6b")
    ap.add_argument("--docs", type=int, default=48)
    ap.add_argument("--lines", type=int, default=512)
    ap.add_argument("--num-ctx", type=int, default=None)
    ap.add_argument("--out", default=None)
    a = ap.parse_args()
    docs = []
    with _safe_cli_path(a.jsonl).open(encoding="utf-8") as f:
        for line in f:
            docs.append(json.loads(line)[a.field])
            if len(docs) >= a.docs:
                break
    lines = []
    for d in docs:
        for l in d.splitlines():
            l = l.strip()
            if 20 <= len(l) <= 200:
                lines.append(l)
    lines = lines[:: max(1, len(lines) // a.lines)][: a.lines]
    t, d = embed(a.model, ["warm up"], a.num_ctx)
    print(json.dumps({"load_call_s": round(t, 2), "load_s": round(d.get("load_duration", 0) / 1e9, 2), "dim": len(d["embeddings"][0])}))
    rows = [run(a.model, lines[:32], 1, a.num_ctx, "lines"),
            run(a.model, lines, 64, a.num_ctx, "lines"),
            run(a.model, docs[:8], 1, a.num_ctx, "docs"),
            run(a.model, docs, 8, a.num_ctx, "docs"),
            run(a.model, [x[:2000] for x in docs], 8, a.num_ctx, "docs-first-2000-chars")]
    if a.out:
        with _safe_cli_path(a.out).open("a", encoding="utf-8") as f:
            for r in rows:
                f.write(json.dumps(r) + "\n")


if __name__ == "__main__":
    main()
