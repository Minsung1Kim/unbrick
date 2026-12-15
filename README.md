# Unbrick

**Hardware refurbishment sourcing, multimodal fault triage, and deterministic unit-economics underwriting — built on a `$0/month` production stack.**

Unbrick turns noisy multi-marketplace broken electronics listings (`eBay`, `ShopGoodwill`, `GSA Auctions`, `FB Marketplace`, `OfferUp`, `GovDeals`) into calibrated expected-value (`+EV`) buy decisions, binding maximum safe bids, and iFixit-grounded repair bench workflows.

[![Live Demo](https://img.shields.io/badge/Live%20Demo-unbrick--flame.vercel.app-3B5BDB?style=flat-square)](https://unbrick-flame.vercel.app)
[![Next.js 16](https://img.shields.io/badge/Next.js-16.5%20App%20Router-0F172A?style=flat-square)](https://nextjs.org/)
[![Supabase](https://img.shields.io/badge/Supabase-Postgres%20%2B%20RLS%20%2B%20Storage-059669?style=flat-square)](https://supabase.com/)
[![Modal ML](https://img.shields.io/badge/Modal-ONNX%20%2B%20XGBoost%20%2B%20LGBM-5C7CFA?style=flat-square)](https://modal.com/)

> **Live Recruiter Demo:** Open **[https://unbrick-flame.vercel.app](https://unbrick-flame.vercel.app)** and click **"Enter Recruiter Demo Mode"** — zero sign-up required. Explore 18 multi-category deals, live Guardrail `+EV` recalculation, 8 repair bench logs with iFixit Copilot transcripts, and closed-loop ML calibration telemetry (read-only).

![Unbrick Deal Feed & Unit-Economics Inspector](docs/screenshots/deals-light.png)

---

## Visual Tour

<table>
  <tr>
    <td width="50%" valign="top">
      <a href="docs/screenshots/deals-dark.png">
        <img src="docs/screenshots/deals-dark.png" alt="Midnight Slate Dark Mode Deal Feed" width="100%" />
      </a>
      <br />
      <sub><strong>Deal Feed (Midnight Slate Dark Mode):</strong> Priority-ranked sourcing queue with live cost-ratio bars, salvage-floor dots, category icons, and responsive unclipped verdict badges.</sub>
    </td>
    <td width="50%" valign="top">
      <a href="docs/screenshots/login-split.png">
        <img src="docs/screenshots/login-split.png" alt="Split-Screen Sign In and Recruiter Preview" width="100%" />
      </a>
      <br />
      <sub><strong>Split-Screen Entry:</strong> Invite-only Supabase auth + one-click Read-Only Recruiter Demo Mode next to an architectural summary of the 3-stage pipeline.</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <a href="docs/screenshots/analytics.png">
        <img src="docs/screenshots/analytics.png" alt="Realized P&amp;L and ML Calibration Dashboard" width="100%" />
      </a>
      <br />
      <sub><strong>Realized P&amp;L &amp; Calibration:</strong> Closed-repair ledger (<code>+$784.10</code> net, <code>$104.55/hr</code>), channel margin BarList, Stage 1–3 funnel, and interactive predicted vs. actual calibration scatter plot.</sub>
    </td>
    <td width="50%" valign="top" align="center">
      <a href="docs/screenshots/bench-mobile.png">
        <img src="docs/screenshots/bench-mobile.png" alt="Mobile PWA Repair Bench" width="240" />
      </a>
      <br />
      <sub><strong>Mobile PWA Bench (390×844):</strong> Sticky step progress bar, official iFixit tool links, 48px touch checkboxes with IndexedDB offline queue sync, and multimodal Repair Copilot.</sub>
    </td>
  </tr>
</table>

---

## Architecture (`$0/month` 3-Plane Design)

Unbrick separates UI delivery, transactional state, and ML/scraping workloads across three free-tier planes to avoid Vercel Hobby serverless timeouts, CPU-hour caps, and cold-bundle bloat.

```mermaid
flowchart LR
  subgraph UI["1. Control & Workbench Plane (Vercel Hobby · Next.js 16.5)"]
    FE["/deals · /watchlists · /bench · /analytics"]
    QP["Ctrl+K Quick-Paste (WebP <= 768px)"]
    ECON_TS["Isomorphic Unit-Economics Engine (TS)"]
    FE --> ECON_TS
    QP --> FE
  end

  subgraph DB["2. State, Auth & Storage Plane (Supabase Free)"]
    PG[("Postgres + RLS Policies")]
    AUTH["Invite-Only Hook + Demo Profile"]
    ST["Private bench-photos Bucket"]
    CACHE["comp_cache (7-21d) & ifixit_guide_cache (30d)"]
  end

  subgraph WORKER["3. Sourcing & ML Plane (GitHub Actions + Modal Starter)"]
    CRON["Hourly Cron & Heartbeat (worker/ingest_runner.py)"]
    MKT["eBay Browse · ShopGoodwill · GSA Auctions"]
    GEM["Gemini 3.5 Flash-Lite (Stage 2) & 3.8 Flash (Copilot)"]
    MODAL["Modal FastAPI (worker/modal_inference.py)\nStage 1 INT8 ONNX · Stage 3 XGB + LGBM"]
    ECON_PY["Parity Unit-Economics Engine (Python)"]
    CRON --> MKT
    CRON --> MODAL
    CRON --> GEM
    CRON --> ECON_PY
  end

  FE <-->|"SSR + @supabase/ssr"| PG
  FE <-->|"Auth + Cookies"| AUTH
  FE <-->|"Signed Photo Uploads"| ST
  CRON <-->|"service_role + Keepalive"| PG
  CRON <-->|"Cache-First Lookups"| CACHE
  FE -.->|"Quick-Paste / Live Slice"| MODAL
  FE -.->|"Stage 2 / Copilot / Resale Copy"| GEM
```

---

## `$0/month` Engineering Guardrails

| Constraint | Engineering Solution | Implementation |
|---|---|---|
| **Vercel Hobby CPU & Image Quotas** (`4` CPU-hrs/mo, `5,000` transforms) | External marketplace thumbnails render via standard `<img>` (`SafeListingImage`), never `next/image`; hourly multi-source polling runs in GitHub Actions `ubuntu-slim`. | [safe-listing-image.tsx](src/components/deals/safe-listing-image.tsx), [hourly-ingest.yml](.github/workflows/hourly-ingest.yml) |
| **SoldComps `100 req/mo` API Cap** | Canonical SKU normalization (`_8gb`/`_black` stripped) deduplicates cache hits; `comp_cache` holds `7d` TTL (`21d` when remaining `<= 15`); circuit breaker halts calls at `<= 5`; pre-budget + Tier-1 gates run first; Best-Offer outlier discount (`0.88x`) + 10% trim. | [soldcomps.ts](src/lib/integrations/soldcomps.ts), [ingest_runner.py](worker/ingest_runner.py) |
| **Modal Starter `1 GB` Slim Container** | Zero `torch`, `transformers`, or `scikit-learn` in Modal. Stage 1 runs quantized `onnxruntime` + `tokenizers`; Stage 3 runs `xgboost` + `lightgbm` with pure-JSON calibration params. | [modal_inference.py](worker/modal_inference.py), [features.py](ml/features.py) |
| **Supabase Free 7-Day Pause** | Dedicated `--heartbeat` step runs every hour in CI via lightweight `profiles` read before multi-source polling. | [hourly-ingest.yml](.github/workflows/hourly-ingest.yml) |
| **iFixit API 2.0 ToS Compliance** | Mandatory `Authorization: Bearer` + `filter=guide`, `30d` runtime cache, canonical tool/guide links in UI, and automated pytest checks verifying zero iFixit prose enters `ml/` datasets or `model_predictions`. | [ifixit.ts](src/lib/integrations/ifixit.ts), [test_ml_pipeline.py](ml/tests/test_ml_pipeline.py) |

---

## 3-Stage Hybrid ML Pipeline & Evaluation

1. **Stage 1 — Fast Garbage Filter (`distilbert-base-uncased` INT8 ONNX)**
   - Pre-filters Pass 1 search summaries before Pass 2 detail hydration or Gemini calls to drop accessories, empty boxes, MDM/iCloud locks, and board-level traps.
2. **Stage 2 — Multimodal Hardware Triage (`gemini-3.5-flash-lite`) & Bench Copilot (`gemini-3.8-flash`)**
   - Uses `ThinkingLevel.MINIMAL` (`thinkingBudget: 0`), strict Zod-validated JSON schemas, up to 3 listing photos (ordered text-before-images), `visual_red_flags`, `hard_disqualifiers`, and pre-buy seller verification questions.
   - Only clean `tier_1_modular` candidates with zero `hard_disqualifiers` unlock SoldComps and iFixit API lookups.
3. **Stage 3 — Calibrated Tabular Pricing (`XGBClassifier` + `LGBMRegressor` CQR)**
   - Predicts repair success probability (`p_fix`) and conformalized exit price quantiles (`P20 / P50 / P80` ratio to working market median), automatically resolved back to `model_predictions` when repairs close on `/bench`.

### Observed Offline Benchmarks (`ml/reports/`)

| Stage / Model | Exported Artifact | Split | Observed Metrics (`stage1_eval.json` / `stage3_eval.json`) |
|---|---|---|---|
| **Stage 1: DistilBERT INT8** | `models/distilbert_int8/model_quantized.onnx` (`64.29 MB`) | `544` train / `150` val / `250` gold test | **`97.3%` `PASS_CANDIDATE` Recall @ `0.30`** (`7.6%` filter rate), `94.59%` recall @ `0.464` tuned (`12.4%` filter), `0.7667` Gold ROC-AUC, `0.3241` Macro-F1, `223.98 ms` P50 / `298.25 ms` P95 CPU latency |
| **Stage 3A: Fix Probability (`XGBClassifier`)** | `models/stage3/fix_prob_xgb.json` | `288` train / `72` val | **`0.8285` ROC-AUC**, `0.1428` raw Brier (`0.1063` 10-bin ECE, `used_platt: false`), `0.625` Precision@10% |
| **Stage 3B: Exit Quantiles (`LGBMRegressor` + CQR)** | `models/stage3/exit_ratio_p{20,50,80}.txt` | `1,201` train / `301` val (`1,502` real SoldComps transactions) | **`13.89%` P50 MAPE** (`0.1344` MAE ratio), **`78.74%` CQR P20–P80 Coverage** (`52.82%` raw → `78.74%` calibrated with `exit_cqr_margin = 0.0832`) |

> **Honest Stage 1 v0 Note:** The initial `544`-row seed dataset skews toward `PASS_CANDIDATE` listings, prioritizing near-complete recall (`97.3%`) with conservative filtering (`7.6%–12.4%`). Collecting rejected operator outcomes (`JUNK_ACCESSORY`, `HARD_LOCK_OR_LIQUID`) feeds directly into expanding Stage 1 negative coverage.

---

## Deterministic Financial & Risk Engine

Implemented isomorphically in [src/lib/economics/engine.ts](src/lib/economics/engine.ts) and [worker/economics.py](worker/economics.py) so client-side Guardrails sliders, Next.js Server Actions, and GitHub Actions workers stay 100% deterministic:

- **Two-Branch `+EV` with Sunk-Parts Rule:** Parts cost (`C_parts`) is incurred on both the working exit branch (`p_fix`) and the failed part-out branch (`1 - p_fix`), giving `EV = p_fix * profitIfFixed + (1 - p_fix) * profitIfFailed`.
- **Worst-Case Salvage Floor:** Requires net part-out value (after `13.6%` eBay FVF on tax-grossed salvage, `$0.40/parcel`, and category salvage shipping) to cover acquisition cost (`ask + inboundShipping`).
- **4 Binding Max-Safe-Bid Caps:** Computes the tightest ceiling across `Buy-In Budget`, `Max Cost Ratio` (default `40%`), `Salvage Floor`, and `Min +EV Floor`, surfacing the exact `bindingConstraint` in the UI.
- **2026 Fee Schedule Parity:** Supports `ebay` (`13.6%` on tax-grossed total + `$0.40` order fee), `ebay_store_pc` (`7.35%` up to `$2,500`, `2.35%` above), `jawa` (`12%`), `swappa` (`3%` seller + PayPal `3.49%` + `$0.49`), and `local_cash` (`$0` fee / `$0` outbound ship).

**Worked Benchmarks (locked by Vitest & pytest parity suites):**
- **Lenovo ThinkPad T14 Gen 2 (`ebay`):** Ask `$68` + `$14` ship + `$42` screen (`1.25h`, `p_fix = 0.84`, `$320` working median) → **`+$97.04` EV**, **`$77.63/hr`**, **`$72.00` Max Safe Bid** (`cost_ratio` binding).
- **ASUS ROG Strix RTX 3080 (`jawa`):** Ask `$110` + `$14` ship + `$35` fans (`1.50h`, `p_fix = 0.76`, `$410` working median) → **`+$125.12` EV**, **`$83.41/hr`**, **`$115.00` Max Safe Bid** (`cost_ratio` binding).

---

## Repo Structure & Local Verification

```text
unbrick/
├── src/
│   ├── app/                  # Next.js 16 App Router pages, Server Actions, API routes, PWA manifest
│   ├── components/           # Slate Mist & Sapphire UI (Deals, Bench, Watchlists, Analytics, Quick-Paste)
│   └── lib/                  # Isomorphic economics engine, Supabase clients, integrations, pipeline
├── ml/                       # Feature contract, seed collector, DistilBERT INT8 ONNX & XGB/LGBM trainers
├── worker/                   # Modal FastAPI inference service, Python economics parity & hourly cron worker
├── supabase/
│   ├── migrations/           # Ordered Postgres schemas, RLS policies & bench-photos storage bucket
│   └── seed_demo.sql         # Idempotent Read-Only Recruiter Demo seed
└── .github/workflows/        # Hourly multi-source ingestion + Supabase keepalive heartbeat
```

### Local Setup & Verification

1. Copy `.env.example` to `.env.local` and populate your own development keys (`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `GEMINI_API_KEY`, `IFIXIT_API_KEY`, `SOLDCOMPS_API_KEY`, and optional `EBAY_CLIENT_ID`, `EBAY_CLIENT_SECRET`, `GSA_API_KEY`, `MODAL_ENDPOINT_URL`, `UNBRICK_API_SECRET`).
2. Apply Supabase migrations in order (`supabase/migrations/0001` through `0005`), then run `supabase/seed_demo.sql` to populate the read-only demo workspace.
3. Run the verification suites locally (all external APIs are mocked in tests):

```bash
npm install
npm run dev

# TypeScript & Next.js verification
npm test
npm run typecheck
npm run lint
npm run build

# Python ML & Modal worker parity tests
.\.venv\Scripts\python.exe -m pytest ml/tests/test_ml_pipeline.py worker/tests/test_worker.py -v
```
