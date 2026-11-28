#!/usr/bin/env bash
# Unified Markedown Demo Launcher — boots all 3 tracks behind one streamlined app at http://localhost:8000
# Usage:
#   ./start.sh              # Start Engine (:8000), Onboarding (:3100), and Platform (:3200)
#   ./start.sh --install    # Install missing node_modules automatically before starting
#   ./start.sh --engine-only # Start only the Unified App + Agentic Engine (:8000)

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
AUTO_INSTALL=0
ENGINE_ONLY=0

for arg in "$@"; do
  case "$arg" in
    --install) AUTO_INSTALL=1 ;;
    --engine-only) ENGINE_ONLY=1 ;;
    -h|--help)
      echo "Usage: ./start.sh [--install] [--engine-only]"
      echo "  --install      Run npm install in onboarding/ and platform/ if node_modules are missing"
      echo "  --engine-only  Start only the Unified App & Agentic Engine on http://localhost:8000"
      exit 0
      ;;
  esac
done

PIDS=()

cleanup() {
  echo ""
  echo "Stopping Markedown services..."
  for pid in "${PIDS[@]:-}"; do
    if kill -0 "$pid" 2>/dev/null; then
      kill "$pid" 2>/dev/null || true
    fi
  done
  wait 2>/dev/null || true
  echo "All Markedown services stopped."
}

trap cleanup INT TERM EXIT

# 1. Verify Python venv for presentation engine
PYTHON_BIN="$ROOT_DIR/.venv/bin/python"
UVICORN_BIN="$ROOT_DIR/.venv/bin/uvicorn"
if [[ ! -x "$UVICORN_BIN" ]]; then
  echo "Error: Python virtualenv not found at $ROOT_DIR/.venv"
  echo "Create it with: python3 -m venv .venv && .venv/bin/pip install -r presentation/requirements.txt"
  exit 1
fi

# 2. Check / install Node dependencies for onboarding & platform
if [[ "$ENGINE_ONLY" -eq 0 ]]; then
  for app_dir in onboarding platform; do
    if [[ ! -d "$ROOT_DIR/$app_dir/node_modules" ]]; then
      if [[ "$AUTO_INSTALL" -eq 1 ]]; then
        echo "Installing dependencies in $app_dir/..."
        npm --prefix "$ROOT_DIR/$app_dir" install
      else
        echo "Warning: $app_dir/node_modules not found. Run './start.sh --install' or 'npm --prefix $app_dir install'."
      fi
    fi
  done
fi

echo "================================================================"
echo "  Starting Markedown Unified Platform"
echo "================================================================"

# Track 3 + Unified App Shell (port 8000)
echo "[engine   :8000] Launching FastAPI Unified App & Agentic Engine..."
(
  cd "$ROOT_DIR/presentation"
  ONBOARDING_URL="http://localhost:3100" \
  PLATFORM_URL="http://localhost:3200" \
  "$UVICORN_BIN" src.api.server:app --host 127.0.0.1 --port 8000
) &
PIDS+=($!)

if [[ "$ENGINE_ONLY" -eq 0 ]]; then
  # Track 1: Sebastian's Voice Onboarding (port 3100)
  if [[ -d "$ROOT_DIR/onboarding/node_modules" ]]; then
    echo "[onboard  :3100] Launching Voice-Guided Onboarding..."
    (
      cd "$ROOT_DIR/onboarding"
      MASTER_BRAND_PATH="../data/master_brand.json" \
      AGENT_ENGINE_URL="http://127.0.0.1:8000" \
      npm run dev
    ) &
    PIDS+=($!)
  else
    echo "[onboard  :3100] Skipped (node_modules missing — run ./start.sh --install)"
  fi

  # Track 2: Ivan's Brand Platform & Copilot (port 3200)
  if [[ -d "$ROOT_DIR/platform/node_modules" ]]; then
    echo "[platform :3200] Launching Interactive Brand Platform & Copilot..."
    (
      cd "$ROOT_DIR/platform"
      npm run dev
    ) &
    PIDS+=($!)
  else
    echo "[platform :3200] Skipped (node_modules missing — run ./start.sh --install)"
  fi
fi

# Wait briefly for Engine readiness
for _ in $(seq 1 30); do
  if curl -sf "http://127.0.0.1:8000/api/health" >/dev/null 2>&1; then
    break
  fi
  sleep 0.4
done

echo ""
echo "================================================================"
echo "  Markedown Unified Demo is ready!"
echo "  Open ONE URL:  http://localhost:8000"
echo ""
echo "  Connected tracks:"
echo "    - Unified Hub & Creation Studio : http://localhost:8000"
echo "    - Track 1 · Onboarding          : http://localhost:3100"
echo "    - Track 2 · Brand Platform      : http://localhost:3200"
echo "  Press Ctrl+C to stop all services cleanly."
echo "================================================================"
echo ""

wait
