"""Probe: does a model honour `think:false`, and where do its tokens go?

For each model and each setting it sends one tiny question (text only, optional JSON schema) and
reports how many characters came back as `thinking` and as `content`, the token count and the time.
A model that spends its whole token budget on hidden thinking looks like "empty answer after a long
wait" to a caller that only reads `content`.

Usage: python probe_thinking.py --models qwen3-vl:8b gemma4:12b [--num-predict 300]
"""

from __future__ import annotations

import argparse
import json
import time
import urllib.request

import lab

SCHEMA = {"type": "object", "properties": {"answer": {"type": "string", "enum": ["red", "green", "blue"]}},
          "required": ["answer"]}
QUESTION = "Which of these is the colour of a clear daytime sky: red, green or blue? Answer as JSON with the key `answer`."


def non_stream(model, think, schema, num_predict, user=QUESTION):
    payload = {"model": model, "stream": False, "messages": [{"role": "user", "content": user}],
               "options": {"temperature": 0, "num_ctx": 8192, "num_predict": num_predict}}
    if schema:
        payload["format"] = SCHEMA
    if think is not None:
        payload["think"] = think
    t = time.time()
    req = urllib.request.Request(lab.OLLAMA + "/api/chat", json.dumps(payload).encode(), {"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=180) as r:
        d = json.loads(r.read())
    m = d.get("message", {})
    return {"wall_s": round(time.time() - t, 2), "thinking_chars": len(m.get("thinking", "") or ""),
            "text": m.get("content", ""), "eval_tokens": d.get("eval_count"), "done_reason": d.get("done_reason")}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--models", nargs="+", required=True)
    ap.add_argument("--num-predict", type=int, default=300)
    a = ap.parse_args()
    for model in a.models:
        lab.ollama_chat(model, "Say ok.", think=None, num_predict=5)  # load
        for label, think, schema, suffix, stream in [
            ("think:false + schema, stream", False, True, "", True),
            ("think:false + schema, no stream", False, True, "", False),
            ("think:false, no schema", False, False, "", True),
            ("think omitted + schema", None, True, "", True),
            ("think:true + schema", True, True, "", True),
            ("think:false + schema + /no_think", False, True, " /no_think", True),
        ]:
            if stream:
                r = lab.ollama_chat(model, QUESTION + suffix, schema=SCHEMA if schema else None, think=think,
                                    num_predict=a.num_predict)
            else:
                r = non_stream(model, think, schema, a.num_predict)
            print(f'{model:28} {label:34} wall={r["wall_s"]:6.2f}s thinking_chars={r["thinking_chars"]:5} '
                  f'eval_tokens={r["eval_tokens"]} done={r.get("done_reason")} content={r["text"].strip()[:60]!r}', flush=True)


if __name__ == "__main__":
    main()
