# Markedown Overnight Implementation & Improvement Log (`overnight/unified-studio`)

Base branch: `feat/product-workflows` (`608f1bf`, already merged with `origin/main` `3d0ddf0` including ClickHouse `db/init/01_schema.sql`, Docker stack, `GlobalSearch`, `/api/artifacts`, Spark↔Gemini switch, 8-pipeline LangGraph workflows, and uniform 16:9 slide sizing).

## Progress Ledger

| Phase / Round | Status | Commit | Summary & Verification |
| :--- | :--- | :--- | :--- |
| **Phase 0** | Done | `6ae3066` | Created `overnight/unified-studio` from `feat/product-workflows` (`608f1bf`, already merged with `origin/main` `3d0ddf0`), added branch-aware side-branch guard in `.agents/hooks/safety-guard.py`, installed `@clickhouse/client` in `onboarding/` & `platform/`, fixed 7 baseline test import-sort lint issues, created `scripts/verify_unified.sh`. Baseline verified: 123 Python tests + 4 DESIGN.md fixtures (score 100), 96 Onboarding tests + typecheck + color + build, Platform typecheck + build. |
| **Phase 1** | Done | `d2e2de3` | Gemini-default onboarding (`resolveDefaultProvider()`, `gemini-4-neon`/`gemini-4-hydrogen`, hardened integer `enum` & `maxTokens: 4096` schema handling, provider-neutral UX), deterministic OKLCH/CMYK/Pantone/RAL `color-system.ts` & `brand-enrichment.ts`, grounded Gemini `brand-synthesis.ts`, `/api/enrich`, and interactive **Step 5: Identity & Depth** UI card. Verified: Onboarding typecheck + 103/103 tests + check:color + Next.js build + Python `BrandMaster` v2.0 cross-validation. |
| **Phase 2** | Done | *(pending hash)* | Unified ClickHouse data plane: appended `markedown.workflow_runs` table #9 in `db/init/01_schema.sql`, added zero-dep `httpx` `clickhouse_store.py` (15 unit tests) wired into `brand_store.py`, `run_store.py`, `server.py`, `workspace_router.py`, and `start.sh` (`--with-db` + hybrid local fallback), added optional `presentation` service profile in `docker-compose.yml` + `presentation/Dockerfile`, upgraded `platform/` with full `markedown.brand/v2.0` types, lossless `normalizeBrand()`, `computeSixPillarReadiness()`, ClickHouse-offline local fallback, `PATCH /api/brand` `v2Patch` + `:8000` engine sync, and SSRF-safe streaming `/api/engine/[...path]` proxy. Verified: 144 Python tests + Ruff + Platform typecheck & production build. |
| **Phase 3** | In Progress | — | Platform v2 Brand Identity Builder, Copilot v2/Advisor/8-pipeline tools, Cross-Track `BrandAdvisor` UI (`:3100`, `:3200`, `:8000`), and Unified Studio Advisor & Run History |
| **Phase 4** | Pending | — | Unified editorial design system, `?embed=1` double-chrome elimination, non-slide artifact geometry QA & live screenshot inspection |
| **Phase 5+** | Pending | — | Continuous overnight `/goal` improvement rounds |

---
