#!/bin/bash
# Reruns the benchmarks behind research/spark/03-spark-models.md, in the order they were run on 28 Nov 2026.
# Run on the Spark itself (Ollama on localhost:11434). About 35 minutes of model time.
#
#   OUT=/tmp/model-lab ./run_all.sh
#
# Needs a Python 3.11+ with pymupdf, pillow and jsonschema:  uv venv && uv pip install pymupdf pillow jsonschema
# Optional inputs that are NOT in this repo (third-party documents; skipped when unset):
#   ZAL_FACTSHEET  a PDF with a hand answer key (we used Zalando's Q3 2026 fact sheet)
#   ZAL_KEY        its answer key (research/onboarding-test/answer-key-q3-2026-fact-sheet-p1.json)
#   LEGACY         research/onboarding-test/run_test.py (its region ids are the ones the key uses)
#   REAL_CASES     a colour-case file like cases-example.json for further brands
#   VOICE_SOURCES  extra "--source NAME=PATH" arguments for bench_text_voice.py
#   SPECS_JSONL    DesignSpecs/dataset/contents.jsonl for the embedding benchmark
set -u
E="$(cd "$(dirname "$0")" && pwd)"
OUT="${OUT:-/tmp/model-lab}"
PY="${PY:-python3}"
EX="$E/../../../../onboarding/data/examples/example-document.pdf"
P1="--page $EX:1:$E/keys/example-p1.json"
P2="--page $EX:2:$E/keys/example-p2.json"
B="$PY $E/bench_regions.py --out $OUT/grid"
mkdir -p "$OUT"

# 0. does think:false work?
$PY "$E/probe_thinking.py" --models qwen3-vl:8b qwen3-vl:32b gemma4:12b qwen3.5:9b qwen3.8:27b nemotron-3-nano:4b | tee "$OUT/probe-thinking.txt"

# 1. region labelling grid (slim schema, 720 px)
$B --models gemma4:12b $P1 $P2 --styles som coords text --repeats 3 --cold
$B --models qwen3-vl:8b $P1 $P2 --styles som coords --repeats 3 --think prefill --cold
$B --models qwen3-vl:32b $P1 $P2 --styles som --repeats 3 --think prefill --cold
$B --models qwen3-vl:32b $P1 $P2 --styles coords --repeats 1 --think prefill
$B --models qwen2.5vl:7b $P1 $P2 --styles som coords --repeats 1 --cold
if [ -n "${ZAL_FACTSHEET:-}" ]; then
  PZ="--page $ZAL_FACTSHEET:1:$ZAL_KEY --legacy-extractor $LEGACY"
  $B --models gemma4:12b $PZ --styles som coords text --repeats 3
  $B --models qwen3-vl:8b $PZ --styles som coords --repeats 2 --think prefill
  $B --models qwen3-vl:32b $PZ --styles som --repeats 1 --think prefill
  $B --models qwen3.5:9b $PZ --styles text --repeats 1 --tag textonly
fi

# 2. resolution, schema shape, thinking, text-only models, throughput
$B --models gemma4:12b $P1 $P2 --styles som coords --widths 1024 1440 --repeats 1 --tag res
$B --models qwen3-vl:8b $P1 $P2 --styles som coords --widths 1024 1440 --repeats 1 --think prefill --tag res
$B --models qwen3-vl:32b $P2 --styles som --widths 1024 --repeats 1 --think prefill --tag res
$B --models gemma4:12b $P1 $P2 --styles coords --schema full keyed --repeats 1 --tag schema
$B --models qwen3-vl:8b $P2 --styles coords --schema full keyed --repeats 1 --think prefill --tag schema
$B --models qwen3-vl:32b $P2 --styles coords --schema keyed --repeats 1 --think prefill --tag schema
$B --models gemma4:12b $P2 --styles coords --think omit --repeats 1 --tag think --cap-mult 4
$B --models qwen3-vl:8b $P2 --styles som --think false --repeats 2 --tag think-default-cap
$B --models qwen3-vl:8b $P2 --styles som --think false --repeats 1 --tag think-big-cap --cap-mult 7 --timeout 200
$B --models qwen3.5:9b $P1 $P2 --styles text --repeats 3 --tag textonly
$B --models nemotron-3-nano:4b $P1 $P2 --styles text --repeats 1 --tag textonly
$B --models qwen3.8:27b $P1 $P2 --styles text --repeats 1 --tag textonly
# escalation: the big model is asked only about the regions the two small models disagreed on
$B --models qwen3-vl:32b $P1 --styles coords --only r1,r4,r15,r18 --repeats 1 --think prefill --tag escalate
$B --models qwen3-vl:32b $P2 --styles coords --only r1,r2,r3,r4,r7,r24 --repeats 1 --think prefill --tag escalate
$PY "$E/bench_throughput.py" --model gemma4:12b --pdf "$EX" --page 2 --n 4 | tee -a "$OUT/throughput.jsonl"

# 3. the page-type call the app makes today
$PY "$E/probe_page_label.py" --pdf "$EX" --models gemma4:12b qwen3-vl:8b --repeats 3 --expect brand-guideline offer | tee "$OUT/pagelabel.jsonl"
$PY "$E/probe_page_label.py" --pdf "$EX" --models gemma4:12b --widths 1024 1440 --repeats 1 --expect brand-guideline offer | tee -a "$OUT/pagelabel.jsonl"

# 4. colour roles
for CASES in "$E/cases-example.json" ${REAL_CASES:-}; do
  $PY "$E/bench_colour_roles.py" --cases "$CASES" --out "$OUT/col" --text-models qwen3.5:9b gemma4:12b nemotron-3-nano:4b \
      --vision-models gemma4:12b qwen3-vl:8b --repeats 3
  $PY "$E/bench_colour_roles.py" --cases "$CASES" --out "$OUT/col" --text-models qwen3.8:27b --vision-models qwen3-vl:32b --repeats 1
done

# 5. voice and text rules
SRC="--source example-p1=$EX:1 --source example-p2=$EX:2,control ${VOICE_SOURCES:-}"
$PY "$E/bench_text_voice.py" --out "$OUT/voice" --models qwen3.5:9b gemma4:12b --repeats 2 $SRC
$PY "$E/bench_text_voice.py" --out "$OUT/voice" --models qwen3.8:27b --repeats 1 $SRC

# 6. embeddings
if [ -n "${SPECS_JSONL:-}" ]; then
  $PY "$E/bench_embed.py" --jsonl "$SPECS_JSONL" --docs 48 --lines 512 --out "$OUT/embed.jsonl"
  $PY "$E/bench_embed.py" --jsonl "$SPECS_JSONL" --docs 16 --lines 64 --num-ctx 32768 --out "$OUT/embed.jsonl"
fi

# tables
$PY "$E/summarize.py" regions "$OUT/grid/regions.jsonl" --by tag model think style width schema
$PY "$E/summarize.py" cascade "$OUT/grid/regions.jsonl" --small gemma4:12b qwen3-vl:8b --big qwen3-vl:32b --style coords
$PY "$E/summarize.py" colours "$OUT/col/colours.jsonl"
$PY "$E/summarize.py" voice "$OUT/voice/voice.jsonl"
