# Unbrick

**Hardware Refurbishment Sourcing, Multimodal Triage & Unit-Economics Engine**

Unbrick is an invite-only hardware arbitrage and repair operations platform that turns raw multi-marketplace broken electronics listings into risk-adjusted expected-value (`+EV`) buy signals, binding maximum safe bids, and iFixit-grounded repair workflows—running on a `$0/month` free-tier architecture.

---

## Architecture (`$0/month` 3-Plane Design)

```text
┌─────────────────────────────────────────────────────────────────────────┐
│ 1. Control & Workbench UI (Vercel Hobby · Next.js 16.5 App Router)      │
│  • /deals (Live +EV feed & client-side Guardrails recalculation)        │
│  • ⌘K Quick-Paste (FB Marketplace / OfferUp / GovDeals + WebP canvas)  │
│  • /bench & /bench/[repairId] (PWA offline IndexedDB steps + Copilot)   │
│  • /analytics (Realized P&L, channel margin, live calibration scatter)  │
├─────────────────────────────────────────────────────────────────────────┤
│ 2. State, Auth & Storage (Supabase Free · Postgres + RLS + Storage)     │
│  • Invite-only Before-User-Created hook + locked Read-Only Demo user    │
│  • Private `bench-photos` bucket (owner-only RLS)                       │
│  • Shared `comp_cache` (7–21d) & `ifixit_guide_cache` (30d)             │
├─────────────────────────────────────────────────────────────────────────┤
│ 3. Scheduled Sourcing & ML Plane (GitHub Actions + Modal Starter)       │
│  • Hourly cron (`worker/ingest_runner.py`) + Supabase heartbeat         │
│  • eBay Browse (`conditionIds:{7000}`), ShopGoodwill, GSA Auctions      │
│  • Modal FastAPI (`worker/modal_inference.py`): ONNX + XGBoost + LGBM   │
└─────────────────────────────────────────────────────────────────────────┘
```

---

## 3-Stage Hybrid ML & Unit-Economics Pipeline

1. **Stage 1 — Fast Garbage Filter (`distilbert-base-uncased` INT8 ONNX)**
   - Batch-scores Pass 1 listing titles/descriptions on Modal CPU (`onnxruntime==1.19.2`, `tokenizers`, zero `torch`/`transformers` in inference container) to drop accessories, empty boxes, board-level traps, and activation locks before expensive LLM/API calls.
2. **Stage 2 — Multimodal Hardware Triage (`gemini-3.5-flash-lite` + Prompt B/C/D)**
   - Strict schema-enforced inspection (`ThinkingLevel.MINIMAL`, max 3 photos, text before images) extracting canonical SKU keys, `tier_1_modular` vs `tier_2_board_level`, `visual_red_flags`, `hard_disqualifiers`, and pre-buy seller questions.
   - Clean `tier_1_modular` candidates unlock **iFixit API 2.0** guide attribution and **SoldComps** market valuation (with Best-Offer outlier filtering, 10% trim, canonical SKU deduplication, pre-budget gating, and a `<= 5` credit circuit breaker).
3. **Stage 3 — Calibrated Tabular Pricing & Deterministic `+EV` (`xgboost` + `lightgbm` CQR)**
   - Predicts repair success probability (`p_fix`) and conformalized exit price intervals (`P20 / P50 / P80` ratio to working median), feeding an isomorphic TypeScript/Python unit-economics engine (`src/lib/economics/engine.ts` / `worker/economics.py`):
     - Two-branch `+EV` with sunk-parts rule (`p_fix * profitIfFixed + (1 - p_fix) * profitIfFailed`)
     - 4 binding `maxSafeBid` constraints (`budget`, `cost_ratio`, `salvage_floor`, `min_ev`)
     - Exact 2026 fee parity across `ebay`, `ebay_store_pc`, `jawa`, `swappa`, and `local_cash`

---

## Observed Offline ML Evaluation (`ml/reports/`)

| Stage / Model | Artifact | Dataset Split | Observed Metrics |
|---|---|---|---|
| **Stage 1: DistilBERT INT8** | `models/distilbert_int8/model_quantized.onnx` (`64.29 MB`) | `544` train / `150` val / `250` gold test | `97.3%` `PASS_CANDIDATE` Recall @ `0.30` (`7.6%` filter rate), `94.59%` recall @ `0.464` tuned (`12.4%` filter), `0.7667` Gold ROC-AUC, `0.3241` Macro-F1, `223.98 ms` P50 / `298.25 ms` P95 CPU latency |
| **Stage 3A: Fix Prob (`XGBClassifier`)** | `models/stage3/fix_prob_xgb.json` | `288` train / `72` val | `0.8285` ROC-AUC, `0.1428` raw Brier (`0.1063` 10-bin ECE, `used_platt: false`), `0.625` Precision@10% |
| **Stage 3B: Exit Ratio (`LGBMRegressor`)** | `models/stage3/exit_ratio_p{20,50,80}.txt` | `1,201` train / `301` val (SoldComps transactions) | `13.89%` P50 MAPE (`0.1344` MAE ratio), **`78.74%` CQR P20–P80 Coverage** (`52.82%` raw → `78.74%` calibrated with `exit_cqr_margin = 0.0832`) |

> **Engineering Note on Stage 1 v0:** The initial `544`-row seed split was skewed toward `PASS_CANDIDATE` listings, resulting in high recall (`97.3%`) with conservative filtering (`7.6%` at `0.30`, `0.3241` macro-F1). Expanding negative training examples (`JUNK_ACCESSORY`, `HARD_LOCK_OR_LIQUID`) from closed operator logs and live eBay rejects is the primary lever to lift Stage 1 filter rates toward 60%+.

---

## iFixit API 2.0 ToS Compliance & Data Isolation

- Every request to `https://www.ifixit.com/api/2.0` uses `Authorization: Bearer $IFIXIT_API_KEY` and `filter=guide`, caching guides for 30 days in `public.ifixit_guide_cache`.
- Cached guide tools, steps, and canonical `guide_url` links are **strictly runtime workbench / Prompt C RAG attribution only**—enforced by automated tests (`ml/tests/test_ml_pipeline.py`) verifying zero iFixit prose enters `ml/` datasets or `model_predictions.feature_snapshot`.

---

## Free-Tier Guardrails & Security

- **Zero `next/image` on external URLs:** All marketplace listing thumbnails use standard `<img>` tags; user uploads are compressed client-side (`<canvas>` WebP `<= 768px`, `< 150 KB`, EXIF stripped).
- **Read-Only Recruiter Demo Mode:** Demo visitors (`00000000-0000-0000-0000-000000000001`) can explore `/deals`, `/watchlists`, `/bench`, `/bench/[repairId]`, and `/analytics` (seeded idempotently via `supabase/seed_demo.sql`), while Supabase RLS policies, Server Actions, and API routes block every write with `401`/`403`.

---

## Local Setup & Verification

1. Copy `.env.example` to `.env.local` and configure Supabase, Gemini (`GEMINI_API_KEY`), iFixit (`IFIXIT_API_KEY`), SoldComps (`SOLDCOMPS_API_KEY`), eBay (`EBAY_CLIENT_ID` / `EBAY_CLIENT_SECRET`), GSA (`GSA_API_KEY`), and Modal (`MODAL_ENDPOINT_URL` / `UNBRICK_API_SECRET`).
2. Apply Supabase migrations in order (`supabase/migrations/0001` through `0004`), then run `supabase/seed_demo.sql` to populate the deterministic demo environment.
3. Run the Next.js app and test suites:

```bash
npm install
npm run dev

# Verification
npm test
npm run typecheck
npm run lint
npm run build

# Python ML & worker tests
.\.venv\Scripts\python.exe -m pytest ml/tests/test_ml_pipeline.py worker/tests/test_worker.py -v
```
