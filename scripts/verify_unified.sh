#!/usr/bin/env bash
# Unified 3-track verification gate for Markedown overnight/unified-studio
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

echo "================================================================"
echo "  [1/3] Presentation Engine (Ruff + Pytest + DESIGN.md + v2 Parity)"
echo "================================================================"
.venv/bin/ruff check --select E,F,W,I --ignore E501 presentation/src presentation/tests
(cd presentation && ../.venv/bin/pytest -q)

PYTHONPATH=presentation .venv/bin/python -c "
from pathlib import Path
from src.context.brand_store import load_brand
from src.design_tools.design_md import compile_design_md, lint_design_md

fixtures = [
    Path('onboarding/data/examples/example-master_brand.json'),
    Path('onboarding/local-examples/telli/output/master_brand.json'),
    Path('presentation/data/sample_master_brand.json'),
    Path('presentation/data/telli_master_brand.json'),
]
checked = 0
for p in fixtures:
    if p.exists():
        b = load_brand(p)
        r = lint_design_md(compile_design_md(b), b)
        assert r.valid, f'DESIGN.md lint failed for {p}: {r.issues}'
        print(f'  OK {p} -> brand_id={b.brand_id}, score={r.score}')
        checked += 1
assert checked > 0, 'No brand fixtures found!'
"

echo "================================================================"
echo "  [2/3] Onboarding Track (Typecheck + Tests + Color + Build)"
echo "================================================================"
npm --prefix onboarding run typecheck
npm --prefix onboarding test
npm --prefix onboarding run check:color
npm --prefix onboarding run build

echo "================================================================"
echo "  [3/3] Platform Track (Typecheck + Tests + Build)"
echo "================================================================"
npm --prefix platform run typecheck
npm --prefix platform test
npm --prefix platform run build

echo "================================================================"
echo "  ALL 3 TRACKS PASSED VERIFICATION"
echo "================================================================"
