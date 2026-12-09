"""Seed harvester, silver labeler, SoldComps cohort fetcher, and Stage 3 seed builder.

Usage examples:
  python ml/collect_seed.py --harvest --target-total 1000
  python ml/collect_seed.py --silver-label
  python ml/collect_seed.py --fetch-cohorts --max-cohorts 25
  python ml/collect_seed.py --build-stage3-seed
"""

from __future__ import annotations

import argparse
import base64
import csv
from datetime import datetime, timedelta, timezone
import json
import math
import os
from pathlib import Path
import random
import re
import sys
import time
from typing import Any
from urllib.parse import quote

import httpx
import numpy as np
import pandas as pd
from dotenv import load_dotenv

REPO_ROOT = Path(__file__).resolve().parent.parent
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from ml.features import (  # noqa: E402
    DEVICE_CATEGORIES,
    STAGE1_LABELS,
    STAGE1_LABEL_TO_ID,
    STAGE3_FEATURE_COLUMNS,
    format_stage1_text,
    snapshot_to_stage3_features,
)

DATA_DIR = REPO_ROOT / "ml" / "data"
RAW_LISTINGS_PATH = DATA_DIR / "raw_listings.jsonl"
GOLD_AUDIT_CSV_PATH = DATA_DIR / "gold_audit_sample.csv"
STAGE1_TRAIN_PATH = DATA_DIR / "stage1_train.jsonl"
STAGE1_VAL_PATH = DATA_DIR / "stage1_val.jsonl"
STAGE1_GOLD_TEST_PATH = DATA_DIR / "stage1_gold_test.jsonl"
SOLDCOMPS_COHORTS_PATH = DATA_DIR / "soldcomps_cohorts.jsonl"
STAGE3_FIX_TRAIN_PATH = DATA_DIR / "stage3_fix_train.csv"
STAGE3_EXIT_TRAIN_PATH = DATA_DIR / "stage3_exit_train.csv"

EBAY_LEAF_CATEGORY_MAP: dict[str, list[str]] = {
    "pc_gpu": ["27386"],
    "laptop": ["177", "111422"],
    "phone_tablet": ["9355", "171485"],
    "console": ["139971"],
    "camera": ["31388"],
    "audio": ["14969", "293"],
}

CATEGORY_QUERIES: dict[str, list[str]] = {
    "pc_gpu": ["RTX 3070", "RTX 3080", "GTX 1660", "graphics card parts"],
    "laptop": ["ThinkPad T14", "Dell Latitude", "MacBook Pro parts", "laptop parts"],
    "phone_tablet": ["iPad Pro", "iPhone 13", "Galaxy Tab", "smartphone parts"],
    "console": ["PlayStation 5", "Xbox Series X", "Nintendo Switch", "console parts"],
    "camera": ["Sony Alpha", "Canon EOS", "Nikon DSLR", "digital camera parts"],
    "audio": ["Denon AVR", "Yamaha receiver", "Marantz", "amplifier receiver parts"],
}

JUNK_ACCESSORY_RE = re.compile(
    r"\b(box only|empty box|case only|manual only|parts lot|shell only|remote only|bracket only|stand only|charger only|no device)\b",
    re.IGNORECASE,
)
HARD_LOCK_OR_LIQUID_RE = re.compile(
    r"\b(icloud locked|icloud lock|activation lock|mdm|bios password|computrace|liquid spill|corrosion|water damage|frp lock|google locked)\b",
    re.IGNORECASE,
)
TIER2_BOARD_TRAP_RE = re.compile(
    r"\b(bent pins|code 43|artifacting|green lines|ripped pad|torn pad|no power short|motherboard short|bga|micro-?soldering|snapped pcb)\b",
    re.IGNORECASE,
)
MODULAR_PASS_RE = re.compile(
    r"\b(cracked screen|broken screen|dead battery|won't hold charge|no ssd|no ram|no hdd|fan noise|bad fan|thermal|untested|no charger|missing cord|blown fuse)\b",
    re.IGNORECASE,
)

COMP_JUNK_KEYWORDS = ("parts", "broken", "cracked", "locked", "box only", "as-is")

REPRESENTATIVE_COHORTS: list[dict[str, Any]] = [
    {"sku_key": "laptop::lenovo_thinkpad_t14_gen2", "category": "laptop", "model": "Lenovo ThinkPad T14 Gen 2", "base_median": 320.0},
    {"sku_key": "laptop::lenovo_thinkpad_x1_carbon_gen9", "category": "laptop", "model": "Lenovo ThinkPad X1 Carbon Gen 9", "base_median": 460.0},
    {"sku_key": "laptop::dell_latitude_7420", "category": "laptop", "model": "Dell Latitude 7420", "base_median": 295.0},
    {"sku_key": "laptop::hp_elitebook_840_g8", "category": "laptop", "model": "HP EliteBook 840 G8", "base_median": 310.0},
    {"sku_key": "laptop::apple_macbook_air_m1", "category": "laptop", "model": "Apple MacBook Air M1 A2337", "base_median": 480.0},
    {"sku_key": "pc_gpu::asus_rog_strix_rtx_3080_10gb", "category": "pc_gpu", "model": "ASUS ROG Strix RTX 3080 10GB", "base_median": 410.0},
    {"sku_key": "pc_gpu::evga_rtx_3070_ftw3", "category": "pc_gpu", "model": "EVGA GeForce RTX 3070 FTW3", "base_median": 290.0},
    {"sku_key": "pc_gpu::msi_rtx_3060_ti_gaming_x", "category": "pc_gpu", "model": "MSI RTX 3060 Ti Gaming X", "base_median": 255.0},
    {"sku_key": "pc_gpu::amd_radeon_rx_6800_xt", "category": "pc_gpu", "model": "AMD Radeon RX 6800 XT", "base_median": 360.0},
    {"sku_key": "phone_tablet::apple_ipad_pro_11_m1", "category": "phone_tablet", "model": "Apple iPad Pro 11 M1", "base_median": 470.0},
    {"sku_key": "phone_tablet::apple_ipad_air_5", "category": "phone_tablet", "model": "Apple iPad Air 5th Gen", "base_median": 365.0},
    {"sku_key": "phone_tablet::samsung_galaxy_tab_s8", "category": "phone_tablet", "model": "Samsung Galaxy Tab S8", "base_median": 340.0},
    {"sku_key": "phone_tablet::apple_iphone_13_unlocked", "category": "phone_tablet", "model": "Apple iPhone 13 Unlocked", "base_median": 310.0},
    {"sku_key": "console::sony_ps5_disc", "category": "console", "model": "Sony PlayStation 5 Disc Edition", "base_median": 375.0},
    {"sku_key": "console::microsoft_xbox_series_x", "category": "console", "model": "Microsoft Xbox Series X", "base_median": 340.0},
    {"sku_key": "console::nintendo_switch_oled", "category": "console", "model": "Nintendo Switch OLED", "base_median": 235.0},
    {"sku_key": "console::valve_steam_deck_oled", "category": "console", "model": "Valve Steam Deck OLED", "base_median": 430.0},
    {"sku_key": "camera::sony_alpha_a7_iii", "category": "camera", "model": "Sony Alpha a7 III Body", "base_median": 1050.0},
    {"sku_key": "camera::canon_eos_rp", "category": "camera", "model": "Canon EOS RP Body", "base_median": 640.0},
    {"sku_key": "camera::fujifilm_x_t3", "category": "camera", "model": "Fujifilm X-T3 Body", "base_median": 760.0},
    {"sku_key": "camera::sony_zv_e10", "category": "camera", "model": "Sony ZV-E10 Body", "base_median": 510.0},
    {"sku_key": "audio::denon_avr_s760h", "category": "audio", "model": "Denon AVR-S760H", "base_median": 290.0},
    {"sku_key": "audio::marantz_nr1711", "category": "audio", "model": "Marantz NR1711", "base_median": 420.0},
    {"sku_key": "audio::sony_wh_1000xm5", "category": "audio", "model": "Sony WH-1000XM5", "base_median": 215.0},
    {"sku_key": "audio::yamaha_rx_v6a", "category": "audio", "model": "Yamaha RX-V6A", "base_median": 330.0},
]


def _ensure_data_dir() -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)


def _load_jsonl(path: Path) -> list[dict[str, Any]]:
    if not path.exists():
        return []
    rows: list[dict[str, Any]] = []
    with path.open("r", encoding="utf-8") as handle:
        for line in handle:
            stripped = line.strip()
            if stripped:
                rows.append(json.loads(stripped))
    return rows


def _write_jsonl(path: Path, rows: list[dict[str, Any]]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8") as handle:
        for row in rows:
            handle.write(json.dumps(row, ensure_ascii=False) + "\n")


def _strip_html(raw: str | None) -> str:
    if not raw:
        return ""
    text = re.sub(r"<[^>]+>", " ", raw)
    return re.sub(r"\s+", " ", text).strip()


def silver_label_listing(row: dict[str, Any]) -> tuple[str, str]:
    """Deterministic regex silver labeler returning (stage1_label, label_source)."""
    combined = " ".join(
        str(part or "")
        for part in (
            row.get("title"),
            row.get("condition_label"),
            row.get("description"),
        )
    )
    if JUNK_ACCESSORY_RE.search(combined):
        return "JUNK_ACCESSORY", "regex"
    if HARD_LOCK_OR_LIQUID_RE.search(combined):
        return "HARD_LOCK_OR_LIQUID", "regex"
    if TIER2_BOARD_TRAP_RE.search(combined):
        return "TIER2_BOARD_TRAP", "regex"
    if MODULAR_PASS_RE.search(combined):
        return "PASS_CANDIDATE", "regex"
    return "PASS_CANDIDATE", "heuristic_default"


def filter_and_aggregate_sold_comps(raw_items: list[dict[str, Any]]) -> dict[str, Any]:
    """Python mirror of `src/lib/integrations/soldcomps.ts` BOA + 10% trim logic."""
    dropped_junk = 0
    non_boa: list[float] = []
    boa: list[float] = []

    for item in raw_items:
        title = str(item.get("title") or "").lower()
        if any(kw in title for kw in COMP_JUNK_KEYWORDS):
            dropped_junk += 1
            continue
        sold = float(item.get("soldPrice") or item.get("sold_price") or item.get("price") or 0.0)
        ship = float(item.get("shippingPrice") or item.get("shipping_price") or item.get("shipping") or 0.0)
        landed = sold + ship
        if not math.isfinite(landed) or landed <= 0:
            continue
        is_boa = bool(
            item.get("bestOfferAccepted")
            or item.get("best_offer_accepted")
            or item.get("bestOffer")
        )
        if is_boa:
            boa.append(landed)
        else:
            non_boa.append(landed)

    used_boa_fallback = len(non_boa) < 8
    prices = (
        non_boa + [p * 0.88 for p in boa]
        if used_boa_fallback
        else list(non_boa)
    )
    prices.sort()

    n = len(prices)
    if n == 0:
        return {
            "working_median_price": 0.0,
            "working_p20_price": 0.0,
            "working_p25_price": 0.0,
            "working_p75_price": 0.0,
            "working_p80_price": 0.0,
            "comp_iqr_ratio": 0.0,
            "sample_size": 0,
            "non_boa_count": len(non_boa),
            "boa_count": len(boa),
            "used_boa_fallback": used_boa_fallback,
            "dropped_junk_count": dropped_junk,
        }

    trim = int(math.floor(n * 0.1))
    trimmed = prices[trim : n - trim] if n - 2 * trim >= 1 else prices
    arr = np.asarray(trimmed, dtype=float)
    median = round(float(np.median(arr)), 2)
    p20 = round(float(np.quantile(arr, 0.20)), 2)
    p25 = round(float(np.quantile(arr, 0.25)), 2)
    p75 = round(float(np.quantile(arr, 0.75)), 2)
    p80 = round(float(np.quantile(arr, 0.80)), 2)
    iqr_ratio = round((p75 - p25) / median, 4) if median > 0 else 0.0

    return {
        "working_median_price": median,
        "working_p20_price": p20,
        "working_p25_price": p25,
        "working_p75_price": p75,
        "working_p80_price": p80,
        "comp_iqr_ratio": iqr_ratio,
        "sample_size": len(trimmed),
        "non_boa_count": len(non_boa),
        "boa_count": len(boa),
        "used_boa_fallback": used_boa_fallback,
        "dropped_junk_count": dropped_junk,
    }


def _get_ebay_token(client: httpx.Client) -> str | None:
    cid = (os.getenv("EBAY_CLIENT_ID") or "").strip()
    csec = (os.getenv("EBAY_CLIENT_SECRET") or "").strip()
    if not cid or not csec:
        return None
    basic = base64.b64encode(f"{cid}:{csec}".encode("utf-8")).decode("ascii")
    resp = client.post(
        "https://api.ebay.com/identity/v1/oauth2/token",
        headers={
            "Authorization": f"Basic {basic}",
            "Content-Type": "application/x-www-form-urlencoded",
        },
        content="grant_type=client_credentials&scope=https%3A%2F%2Fapi.ebay.com%2Foauth%2Fapi_scope",
        timeout=15.0,
    )
    resp.raise_for_status()
    return resp.json()["access_token"]


def _harvest_ebay(client: httpx.Client, target_count: int) -> list[dict[str, Any]]:
    token = _get_ebay_token(client)
    if not token or target_count <= 0:
        return []

    collected: list[dict[str, Any]] = []
    per_cat = max(1, math.ceil(target_count / len(DEVICE_CATEGORIES)))
    headers = {
        "Authorization": f"Bearer {token}",
        "X-EBAY-C-MARKETPLACE-ID": "EBAY_US",
        "X-EBAY-C-ENDUSERCTX": "contextualLocation=country%3DUS%2Czip%3D90620",
    }

    for category in DEVICE_CATEGORIES:
        cat_ids = EBAY_LEAF_CATEGORY_MAP[category]
        queries = CATEGORY_QUERIES[category]
        cat_count = 0
        for leaf_id in cat_ids:
            for query in queries:
                if cat_count >= per_cat or len(collected) >= target_count:
                    break
                params = {
                    "q": query,
                    "category_ids": leaf_id,
                    "filter": "price:[5..550],priceCurrency:USD,conditionIds:{7000},buyingOptions:{FIXED_PRICE|AUCTION|BEST_OFFER},itemLocationCountry:US",
                    "sort": "newlyListed",
                    "fieldgroups": "EXTENDED",
                    "limit": str(min(100, per_cat - cat_count)),
                    "offset": "0",
                }
                resp = client.get(
                    "https://api.ebay.com/buy/browse/v1/item_summary/search",
                    params=params,
                    headers=headers,
                    timeout=15.0,
                )
                if resp.status_code != 200:
                    continue
                for item in resp.json().get("itemSummaries", []):
                    price_val = float((item.get("price") or item.get("currentBidPrice") or {}).get("value") or 0.0)
                    ship_opts = item.get("shippingOptions") or []
                    ship_val = 0.0
                    if ship_opts and ship_opts[0].get("shippingCostType") != "FREE":
                        ship_val = float((ship_opts[0].get("shippingCost") or {}).get("value") or 0.0)
                    collected.append(
                        {
                            "source": "ebay",
                            "external_id": item.get("itemId"),
                            "source_url": item.get("itemWebUrl"),
                            "category": category,
                            "title": item.get("title") or "",
                            "condition_label": item.get("condition") or "For parts or not working",
                            "description": _strip_html(item.get("shortDescription")),
                            "buying_format": (item.get("buyingOptions") or ["FIXED_PRICE"])[0],
                            "ask_price": price_val,
                            "inbound_shipping": ship_val,
                            "bid_count": int(item.get("bidCount") or 0),
                            "seller_feedback_score": (item.get("seller") or {}).get("feedbackScore"),
                            "seller_feedback_pct": (item.get("seller") or {}).get("feedbackPercentage"),
                        }
                    )
                    cat_count += 1
                    if len(collected) >= target_count:
                        break
    return collected[:target_count]


def _harvest_shopgoodwill(client: httpx.Client, target_count: int) -> list[dict[str, Any]]:
    if target_count <= 0:
        return []
    collected: list[dict[str, Any]] = []
    last_req = 0.0
    consecutive_blocks = 0

    for category in DEVICE_CATEGORIES:
        if len(collected) >= target_count or consecutive_blocks >= 2:
            break
        for query in CATEGORY_QUERIES[category][:2]:
            if len(collected) >= target_count or consecutive_blocks >= 2:
                break
            elapsed = time.monotonic() - last_req
            if last_req > 0 and elapsed < 1.5:
                time.sleep(1.5 - elapsed)
            last_req = time.monotonic()

            try:
                resp = client.post(
                    "https://buyerapi.shopgoodwill.com/api/Search/ItemListing",
                    json={
                        "isSize": False,
                        "isWeddingCatagory": False,
                        "isMultipleCategoryIds": False,
                        "isFromHeaderSearch": False,
                        "layout": "",
                        "isFromHomePage": False,
                        "searchText": query,
                        "selectedGroup": "",
                        "selectedCategoryIds": "7",
                        "selectedSellerIds": "",
                        "lowPrice": "0",
                        "highPrice": "999999",
                        "searchBuyNowOnly": "",
                        "searchPickupOnly": "false",
                        "searchNoPickupOnly": "false",
                        "searchOneCentShippingOnly": "false",
                        "searchDescriptions": "false",
                        "searchClosedAuctions": "false",
                        "closedAuctionEndingDate": "1/1/1",
                        "closedAuctionDaysBack": "7",
                        "searchCanadaShipping": "false",
                        "searchInternationalShippingOnly": "false",
                        "sortColumn": "1",
                        "page": "1",
                        "pageSize": 40,
                        "sortDescending": "false",
                        "savedSearchId": 0,
                        "useBuyerApi": True,
                        "categoryId": 7,
                        "categoryLevelNo": "1",
                        "partNumber": "",
                        "catIds": "-1,7",
                    },
                    timeout=15.0,
                )
            except httpx.HTTPError:
                continue

            if resp.status_code in (403, 429):
                consecutive_blocks += 1
                time.sleep(2.0 * consecutive_blocks)
                continue
            if resp.status_code != 200:
                continue

            consecutive_blocks = 0
            data = resp.json()
            items = (data.get("searchResults") or {}).get("items") or data.get("items") or []
            for item in items:
                item_id = str(item.get("itemId") or "")
                if not item_id:
                    continue
                collected.append(
                    {
                        "source": "shopgoodwill",
                        "external_id": item_id,
                        "source_url": f"https://shopgoodwill.com/item/{item_id}",
                        "category": category,
                        "title": item.get("title") or "",
                        "condition_label": "As-Is / Goodwill Auction",
                        "description": "",
                        "buying_format": "FIXED_PRICE" if item.get("buyNowPrice") else "AUCTION",
                        "ask_price": float(item.get("currentPrice") or item.get("minimumBid") or 0.0),
                        "inbound_shipping": float(item.get("handlingFee") or 0.0) + float(item.get("shippingPrice") or 12.0),
                        "bid_count": int(item.get("numBids") or 0),
                        "seller_feedback_score": 1000,
                        "seller_feedback_pct": 99.0,
                    }
                )
                if len(collected) >= target_count:
                    break
    return collected[:target_count]


def _harvest_gsa(client: httpx.Client, target_count: int) -> list[dict[str, Any]]:
    api_key = (os.getenv("GSA_API_KEY") or "").strip()
    if not api_key or target_count <= 0:
        return []
    try:
        resp = client.get(
            "https://api.gsa.gov/assets/gsaauctions/v2/auctions",
            headers={"x-api-key": api_key, "Accept": "application/json"},
            timeout=15.0,
        )
        if resp.status_code != 200:
            return []
        payload = resp.json()
    except httpx.HTTPError:
        return []

    electronics_re = re.compile(
        r"\b(laptop|thinkpad|dell|hp|lenovo|macbook|computer|pc|server|gpu|graphics|monitor|camera|sony|canon|nikon|audio|receiver|amplifier|console|tablet|ipad|iphone|electronics|it equipment)\b",
        re.IGNORECASE,
    )
    rows = payload if isinstance(payload, list) else (payload.get("Results") or payload.get("results") or payload.get("items") or [])
    collected: list[dict[str, Any]] = []
    for row in rows:
        title = str(row.get("itemName") or row.get("title") or "").strip()
        if not title:
            continue
        desc = _strip_html(row.get("itemDesc") or row.get("description"))
        combined = f"{title} {desc} {row.get('categoryName') or ''}"
        if not electronics_re.search(combined):
            continue
        ext_id = str(row.get("auctionId") or f"{row.get('saleNo', '')}-{row.get('lotNo', '')}").strip("-")
        collected.append(
            {
                "source": "gsa_auctions",
                "external_id": ext_id or title[:40],
                "source_url": row.get("itemURL") or row.get("url") or "https://gsaauctions.gov",
                "category": "laptop",
                "title": title,
                "condition_label": row.get("categoryName") or "Government Surplus",
                "description": desc,
                "buying_format": "AUCTION",
                "ask_price": float(str(row.get("currentBid") or row.get("highBidAmount") or 0).replace("$", "").replace(",", "") or 0),
                "inbound_shipping": 0.0,
                "bid_count": int(row.get("biddersCount") or 0),
                "seller_feedback_score": 500,
                "seller_feedback_pct": 100.0,
            }
        )
        if len(collected) >= target_count:
            break
    return collected[:target_count]


def run_harvest(target_total: int = 1000) -> Path:
    _ensure_data_dir()
    ebay_target = int(round(target_total * 0.75))
    sgw_target = int(round(target_total * 0.20))
    gsa_target = max(0, target_total - ebay_target - sgw_target)

    with httpx.Client() as client:
        rows = [
            *_harvest_ebay(client, ebay_target),
            *_harvest_shopgoodwill(client, sgw_target),
            *_harvest_gsa(client, gsa_target),
        ]

    deduped: list[dict[str, Any]] = []
    seen: set[tuple[str, str]] = set()
    for row in rows:
        key = (str(row.get("source")), str(row.get("external_id")))
        if key not in seen:
            seen.add(key)
            deduped.append(row)

    _write_jsonl(RAW_LISTINGS_PATH, deduped)
    print(f"Harvested {len(deduped)} unique listings -> {RAW_LISTINGS_PATH}")
    return RAW_LISTINGS_PATH


def _gemini_silver_label(rows: list[dict[str, Any]], batch_size: int = 15) -> dict[int, str]:
    api_key = (os.getenv("GEMINI_API_KEY") or "").strip()
    if not api_key or not rows:
        return {}
    try:
        from google import genai
        from google.genai import types
    except ImportError:
        return {}

    client = genai.Client(api_key=api_key)
    out: dict[int, str] = {}

    system_rules = (
        "Classify each broken/for-parts hardware listing into exactly one Stage-1 label:\n"
        "- PASS_CANDIDATE: Genuine broken/untested hardware likely fixable via modular parts (cracked screen, bad battery, missing RAM/SSD, broken fan, untested no charger, blown fuse).\n"
        "- JUNK_ACCESSORY: Empty boxes, manuals, replacement bezels, screws, cases, cables, remote only, fan shroud only, or small loose parts instead of a full device.\n"
        "- HARD_LOCK_OR_LIQUID: Explicit iCloud/Activation/FRP/MDM/IMEI/BIOS/Computrace lock, or liquid spill/water/corrosion/fire damage.\n"
        "- TIER2_BOARD_TRAP: Explicit GPU artifacting/Code 43/failed reflow, shorted power rail, dead motherboard/logic board, dead APU/Southbridge, bent CPU pins, or ripped PCB pads.\n"
        'Return JSON {"labels": [{"id": 0, "label": "..."}]} matching every id.'
    )

    for start in range(0, len(rows), batch_size):
        chunk = rows[start : start + batch_size]
        lines = []
        for offset, row in enumerate(chunk):
            item_id = start + offset
            formatted = format_stage1_text(
                str(row.get("category") or "laptop"),
                str(row.get("title") or ""),
                str(row.get("condition_label") or ""),
                str(row.get("description") or ""),
            )
            lines.append(f"id={item_id}: {formatted}")

        prompt = system_rules + "\n\nListings:\n" + "\n".join(lines)
        for model_name in ("gemini-3.5-flash-lite", "gemini-3.6-flash"):
            try:
                resp = client.models.generate_content(
                    model=model_name,
                    contents=prompt,
                    config=types.GenerateContentConfig(
                        response_mime_type="application/json",
                        thinking_config=types.ThinkingConfig(thinking_level="MINIMAL"),
                    ),
                )
                parsed = json.loads(resp.text or "{}")
                for entry in parsed.get("labels", []):
                    idx_val = entry.get("id")
                    lbl = entry.get("label")
                    if isinstance(idx_val, int) and lbl in STAGE1_LABELS:
                        out[idx_val] = lbl
                break
            except Exception as exc:
                msg = str(exc)
                if "429" in msg or "503" in msg or "Timeout" in msg:
                    time.sleep(1.5)
                    continue
                break
    return out


def _stratified_sample(rows: list[dict[str, Any]], target_n: int, rng: random.Random) -> list[dict[str, Any]]:
    if len(rows) <= target_n:
        return list(rows)
    buckets: dict[tuple[str, str], list[dict[str, Any]]] = {}
    for row in rows:
        key = (str(row.get("source") or "ebay"), str(row.get("category") or "laptop"))
        buckets.setdefault(key, []).append(row)

    selected: list[dict[str, Any]] = []
    bucket_keys = sorted(buckets.keys())
    for key in bucket_keys:
        rng.shuffle(buckets[key])

    while len(selected) < target_n and any(buckets.values()):
        for key in bucket_keys:
            if buckets[key] and len(selected) < target_n:
                selected.append(buckets[key].pop())
    return selected


def run_silver_label(use_gemini: bool = False, seed: int = 42) -> dict[str, int]:
    _ensure_data_dir()
    raw_rows = _load_jsonl(RAW_LISTINGS_PATH)
    if not raw_rows:
        raise FileNotFoundError(
            f"Missing raw listings at {RAW_LISTINGS_PATH}. Run --harvest first."
        )

    rng = random.Random(seed)
    labeled: list[dict[str, Any]] = []
    ambiguous_indices: list[int] = []

    for idx, row in enumerate(raw_rows):
        label, source_tag = silver_label_listing(row)
        text = format_stage1_text(
            str(row.get("category") or "laptop"),
            str(row.get("title") or ""),
            str(row.get("condition_label") or ""),
            str(row.get("description") or ""),
        )
        entry = {
            **row,
            "text": text,
            "label_name": label,
            "label": STAGE1_LABEL_TO_ID[label],
            "label_source": source_tag,
        }
        labeled.append(entry)
        if source_tag == "heuristic_default":
            ambiguous_indices.append(idx)

    if use_gemini and ambiguous_indices:
        batch_rows = [raw_rows[i] for i in ambiguous_indices]
        gemini_overrides = _gemini_silver_label(batch_rows)
        for offset, label in gemini_overrides.items():
            orig_idx = ambiguous_indices[offset]
            labeled[orig_idx]["label_name"] = label
            labeled[orig_idx]["label"] = STAGE1_LABEL_TO_ID[label]
            labeled[orig_idx]["label_source"] = "gemini"

    gold_test = _stratified_sample(labeled, min(250, max(1, len(labeled) // 3)), rng)
    gold_ids = {f"{r.get('source')}::{r.get('external_id')}::{i}" for i, r in enumerate(labeled) if r in gold_test}
    # Use object identity safely to carve disjoint splits
    gold_obj_ids = {id(r) for r in gold_test}
    remaining = [r for r in labeled if id(r) not in gold_obj_ids]
    val_rows = _stratified_sample(remaining, min(150, max(1, len(remaining) // 4)), rng)
    val_obj_ids = {id(r) for r in val_rows}
    train_rows = [r for r in remaining if id(r) not in val_obj_ids]
    _ = gold_ids

    with GOLD_AUDIT_CSV_PATH.open("w", newline="", encoding="utf-8") as handle:
        writer = csv.DictWriter(
            handle,
            fieldnames=[
                "source",
                "external_id",
                "category",
                "title",
                "condition_label",
                "silver_label",
                "gold_label_override",
                "notes",
            ],
        )
        writer.writeheader()
        for row in gold_test:
            writer.writerow(
                {
                    "source": row.get("source"),
                    "external_id": row.get("external_id"),
                    "category": row.get("category"),
                    "title": row.get("title"),
                    "condition_label": row.get("condition_label"),
                    "silver_label": row.get("label_name"),
                    "gold_label_override": "",
                    "notes": "",
                }
            )

    _write_jsonl(STAGE1_TRAIN_PATH, train_rows)
    _write_jsonl(STAGE1_VAL_PATH, val_rows)
    _write_jsonl(STAGE1_GOLD_TEST_PATH, gold_test)

    counts = {
        "train": len(train_rows),
        "val": len(val_rows),
        "gold_test": len(gold_test),
    }
    print(f"Silver-labeled splits written: {counts}")
    return counts


def _supabase_admin_headers(key: str, extra: dict[str, str] | None = None) -> dict[str, str]:
    headers: dict[str, str] = {"apikey": key}
    if not key.startswith("sb_secret_"):
        headers["Authorization"] = f"Bearer {key}"
    if extra:
        headers.update(extra)
    return headers


def _upsert_comp_cache_supabase(rows: list[dict[str, Any]]) -> None:
    url = (os.getenv("NEXT_PUBLIC_SUPABASE_URL") or "").strip()
    key = (os.getenv("SUPABASE_SERVICE_ROLE_KEY") or "").strip()
    if not url or not key or not rows:
        return
    endpoint = f"{url.rstrip('/')}/rest/v1/comp_cache"
    with httpx.Client() as client:
        resp = client.post(
            endpoint,
            params={"on_conflict": "sku_key"},
            headers=_supabase_admin_headers(
                key,
                {
                    "Content-Type": "application/json",
                    "Prefer": "resolution=merge-duplicates",
                },
            ),
            json=rows,
            timeout=15.0,
        )
        resp.raise_for_status()


def run_fetch_cohorts(max_cohorts: int = 25) -> int:
    _ensure_data_dir()
    api_key = (os.getenv("SOLDCOMPS_API_KEY") or "").strip()
    if not api_key:
        raise RuntimeError("SOLDCOMPS_API_KEY is required when --fetch-cohorts is passed.")

    capped = min(max(1, max_cohorts), 25)
    cohorts = REPRESENTATIVE_COHORTS[:capped]
    archived_rows: list[dict[str, Any]] = []
    cache_upserts: list[dict[str, Any]] = []

    with httpx.Client() as client:
        for cohort in cohorts:
            url = (
                "https://api.sold-comps.com/v1/scrape"
                f"?keyword={quote(cohort['model'])}&ebaySite=ebay.com&itemCondition=used&count=120&includeCompleteListing=true"
            )
            resp = client.get(
                url,
                headers={"Authorization": f"Bearer {api_key}"},
                timeout=20.0,
            )
            remaining_hdr = resp.headers.get("X-Usage-Remaining")
            usage_remaining = int(remaining_hdr) if remaining_hdr and remaining_hdr.isdigit() else None
            usage_reset = resp.headers.get("X-Usage-Reset")

            if resp.status_code == 429 or (usage_remaining is not None and usage_remaining <= 5):
                print(f"Stopping --fetch-cohorts early due to SoldComps quota breaker (remaining={usage_remaining}).")
                break
            if resp.status_code != 200:
                continue

            payload = resp.json()
            raw_items = payload if isinstance(payload, list) else (
                payload.get("results") or payload.get("items") or payload.get("listings") or payload.get("data") or []
            )
            stats = filter_and_aggregate_sold_comps(raw_items)
            now = datetime.now(timezone.utc)
            expires = now + timedelta(days=21)

            archived_rows.append(
                {
                    "sku_key": cohort["sku_key"],
                    "category": cohort["category"],
                    "query_used": cohort["model"],
                    "usage_remaining": usage_remaining,
                    "usage_reset": usage_reset,
                    "stats": stats,
                    "raw_items": raw_items[:120],
                }
            )
            cache_upserts.append(
                {
                    "sku_key": cohort["sku_key"],
                    "category": cohort["category"],
                    "query_used": cohort["model"],
                    "sample_size": stats["sample_size"],
                    "non_boa_count": stats["non_boa_count"],
                    "working_median_price": stats["working_median_price"],
                    "working_p25_price": stats["working_p25_price"],
                    "working_p75_price": stats["working_p75_price"],
                    "part_out_floor_est": None,
                    "raw_comp_stats": {
                        "usageRemaining": usage_remaining,
                        "usageReset": usage_reset,
                        "droppedJunkCount": stats["dropped_junk_count"],
                        "usedBoaFallback": stats["used_boa_fallback"],
                        "workingP20Price": stats["working_p20_price"],
                        "workingP80Price": stats["working_p80_price"],
                        "compIqrRatio": stats["comp_iqr_ratio"],
                        "boaCount": stats["boa_count"],
                        "ttlDays": 21,
                    },
                    "source_provider": "soldcomps",
                    "fetched_at": now.isoformat(),
                    "expires_at": expires.isoformat(),
                }
            )

    _write_jsonl(SOLDCOMPS_COHORTS_PATH, archived_rows)
    _upsert_comp_cache_supabase(cache_upserts)
    print(f"Fetched and archived {len(archived_rows)} SoldComps cohorts -> {SOLDCOMPS_COHORTS_PATH}")
    return len(archived_rows)


def _fetch_realized_supabase_rows() -> list[dict[str, Any]]:
    url = (os.getenv("NEXT_PUBLIC_SUPABASE_URL") or "").strip()
    key = (os.getenv("SUPABASE_SERVICE_ROLE_KEY") or "").strip()
    if not url or not key:
        return []
    try:
        with httpx.Client() as client:
            resp = client.get(
                f"{url.rstrip('/')}/rest/v1/model_predictions",
                params={
                    "select": "model_name,feature_snapshot,actual_value,is_bootstrap_prior",
                    "actual_value": "not.is.null",
                    "limit": "500",
                },
                headers=_supabase_admin_headers(key),
                timeout=10.0,
            )
            if resp.status_code != 200:
                return []
            return resp.json()
    except httpx.HTTPError:
        return []


def _build_real_exit_rows_from_cohorts(
    cohorts: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    """Extracts real completed eBay sold transactions archived in soldcomps_cohorts.jsonl."""
    exit_rows: list[dict[str, Any]] = []

    open_box_re = re.compile(r"\b(open box|mint|like new|brand new|sealed|excellent)\b", re.IGNORECASE)
    fair_wear_re = re.compile(r"\b(fair|wear|scuff|scratch|dent|read|no ssd|no os|no ram|no charger|no remote)\b", re.IGNORECASE)

    for cohort in cohorts:
        stats = cohort.get("stats") or {}
        working_median = float(stats.get("working_median_price") or 0.0)
        if working_median <= 0:
            continue

        iqr_ratio = float(stats.get("comp_iqr_ratio") or 0.15)
        p25 = float(stats.get("working_p25_price") or round(working_median * (1.0 - iqr_ratio * 0.5), 2))
        p75 = float(stats.get("working_p75_price") or round(working_median * (1.0 + iqr_ratio * 0.5), 2))
        raw_items = cohort.get("raw_items") or []

        valid_non_boa: list[tuple[dict[str, Any], float]] = []
        valid_boa: list[tuple[dict[str, Any], float]] = []

        for item in raw_items:
            title = str(item.get("title") or "").strip()
            title_lower = title.lower()
            if not title or any(kw in title_lower for kw in COMP_JUNK_KEYWORDS):
                continue

            sold = float(item.get("soldPrice") or item.get("sold_price") or item.get("price") or 0.0)
            ship = float(item.get("shippingPrice") or item.get("shipping_price") or item.get("shipping") or 0.0)
            landed = sold + ship
            if not math.isfinite(landed) or landed <= 0:
                continue

            is_boa = bool(
                item.get("bestOfferAccepted")
                or item.get("best_offer_accepted")
                or item.get("bestOffer")
            )
            if is_boa:
                valid_boa.append((item, landed))
            else:
                valid_non_boa.append((item, landed))

        use_boa_fallback = len(valid_non_boa) < 8
        selected: list[tuple[dict[str, Any], float, bool]] = [
            (item, landed, False) for item, landed in valid_non_boa
        ]
        if use_boa_fallback:
            selected.extend(
                (item, landed * 0.88, True) for item, landed in valid_boa
            )

        for item, effective_landed, is_boa in selected:
            y_ratio = effective_landed / working_median
            if y_ratio < 0.60 or y_ratio > 1.40:
                continue

            title = str(item.get("title") or "")
            is_mint = bool(open_box_re.search(title))
            is_fair = bool(fair_wear_re.search(title))

            raw_format = str(item.get("buyingFormat") or "").lower()
            if is_boa:
                buying_format = "BEST_OFFER"
            elif "auction" in raw_format:
                buying_format = "AUCTION"
            else:
                buying_format = "FIXED_PRICE"

            if is_mint and not is_fair:
                fault_code = "other_modular"
                parts_cost = 0.0
                repair_hours = 0.5
                llm_confidence = 0.94
                has_power_cord = True
                powers_on = True
            elif is_fair:
                fault_code = (
                    "missing_storage_ram"
                    if any(tok in title.lower() for tok in ("no ssd", "no ram", "no os"))
                    else "cosmetic_hinge_bezel"
                )
                parts_cost = round(working_median * 0.08, 2)
                repair_hours = 1.0
                llm_confidence = 0.80
                has_power_cord = "no charger" not in title.lower()
                powers_on = True
            else:
                fault_code = "other_modular"
                parts_cost = round(working_median * 0.03, 2)
                repair_hours = 0.75
                llm_confidence = 0.88
                has_power_cord = True
                powers_on = True

            snapshot = {
                "category": cohort["category"],
                "normalized_sku_key": cohort["sku_key"],
                "source": "ebay",
                "buying_format": buying_format,
                "predicted_fault_code": fault_code,
                "repair_tier": "tier_1_modular",
                "ask_price": round(working_median * 0.28, 2),
                "inbound_shipping": 14.0,
                "working_median_price": working_median,
                "working_p25_price": p25,
                "working_p75_price": p75,
                "comp_iqr_ratio": iqr_ratio,
                "seller_feedback_score": item.get("sellerFeedbackScore") or 50,
                "seller_feedback_pct": item.get("sellerPositivePercent") or 98.5,
                "returns_accepted": False,
                "visual_red_flags": {
                    "missing_screws": False,
                    "pry_marks": False,
                    "liquid_damage": False,
                    "prior_repair_attempt": False,
                },
                "has_power_cord": has_power_cord,
                "powers_on_evidence": powers_on,
                "photo_count": 4,
                "llm_confidence": llm_confidence,
                "est_parts_cost_total": parts_cost,
                "est_repair_hours": repair_hours,
            }
            feat = snapshot_to_stage3_features(snapshot)
            exit_rows.append(
                {
                    **feat,
                    "y_ratio": round(y_ratio, 4),
                    "sample_weight": 1.0,
                    "is_bootstrap_prior": False,
                }
            )

    return exit_rows


def run_build_stage3_seed(seed: int = 42, target_fix_rows: int = 360) -> tuple[Path, Path]:
    """Builds Stage 3 tabular seed CSVs (real SoldComps transactions for exit + priors for fix)."""
    _ensure_data_dir()
    rng = random.Random(seed)
    np_rng = np.random.default_rng(seed)

    cohorts = _load_jsonl(SOLDCOMPS_COHORTS_PATH)
    cohort_stats_by_sku = {
        c["sku_key"]: c["stats"]
        for c in cohorts
        if c.get("stats", {}).get("working_median_price", 0) > 0
    }

    fault_prior_probs: dict[str, float] = {
        "cracked_screen": 0.86,
        "dead_battery": 0.90,
        "missing_storage_ram": 0.92,
        "cooling_fan_thermal": 0.84,
        "charging_port_modular": 0.78,
        "keyboard_trackpad": 0.85,
        "optical_drive_stick": 0.80,
        "untested_no_charger": 0.54,
        "cosmetic_hinge_bezel": 0.88,
        "gpu_artifact_code43": 0.14,
        "no_power_board_short": 0.22,
        "liquid_corrosion": 0.18,
        "activation_bios_lock": 0.04,
        "other_modular": 0.74,
        "other_board_level": 0.24,
    }
    tier_by_fault = {
        "gpu_artifact_code43": "tier_2_board_level",
        "no_power_board_short": "tier_2_board_level",
        "liquid_corrosion": "tier_2_board_level",
        "other_board_level": "tier_2_board_level",
        "activation_bios_lock": "unfixable",
    }

    fix_rows: list[dict[str, Any]] = []
    real_exit_rows = _build_real_exit_rows_from_cohorts(cohorts) if cohorts else []
    exit_rows: list[dict[str, Any]] = list(real_exit_rows)
    use_synthetic_exit_fallback = len(real_exit_rows) == 0

    fault_list = list(fault_prior_probs.keys())
    platforms = ["ebay", "ebay", "ebay", "shopgoodwill", "gsa_auctions"]
    formats = ["FIXED_PRICE", "AUCTION", "BEST_OFFER"]

    for idx in range(target_fix_rows):
        cohort = REPRESENTATIVE_COHORTS[idx % len(REPRESENTATIVE_COHORTS)]
        stats = cohort_stats_by_sku.get(cohort["sku_key"])
        working_median = float(
            stats["working_median_price"] if stats else cohort["base_median"]
        )
        iqr_ratio = float(
            stats["comp_iqr_ratio"] if stats else rng.uniform(0.08, 0.24)
        )
        p25 = round(working_median * (1.0 - iqr_ratio * 0.5), 2)
        p75 = round(working_median * (1.0 + iqr_ratio * 0.5), 2)

        fault = fault_list[idx % len(fault_list)]
        repair_tier = tier_by_fault.get(fault, "tier_1_modular")
        ask_ratio = rng.uniform(0.16, 0.44)
        ask_price = round(working_median * ask_ratio, 2)
        inbound_shipping = round(rng.uniform(8.0, 18.0), 2)
        parts_cost = round(working_median * rng.uniform(0.05, 0.22), 2)
        repair_hours = round(
            rng.uniform(0.5, 2.0)
            if repair_tier == "tier_1_modular"
            else rng.uniform(2.0, 5.0),
            2,
        )
        missing_screws = rng.random() < 0.14
        pry_marks = rng.random() < 0.12
        liquid_damage = fault == "liquid_corrosion" or rng.random() < 0.06
        prior_attempt = rng.random() < 0.10
        has_power_cord = None if fault == "untested_no_charger" else (rng.random() < 0.65)
        powers_on = None if fault == "untested_no_charger" else (fault not in {"no_power_board_short", "liquid_corrosion"})

        snapshot = {
            "category": cohort["category"],
            "normalized_sku_key": cohort["sku_key"],
            "source": rng.choice(platforms),
            "buying_format": rng.choice(formats),
            "predicted_fault_code": fault,
            "repair_tier": repair_tier,
            "ask_price": ask_price,
            "inbound_shipping": inbound_shipping,
            "working_median_price": working_median,
            "working_p25_price": p25,
            "working_p75_price": p75,
            "comp_iqr_ratio": iqr_ratio,
            "seller_feedback_score": int(rng.choice([18, 95, 340, 820, 2400])),
            "seller_feedback_pct": round(rng.uniform(96.0, 100.0), 1),
            "returns_accepted": rng.random() < 0.20,
            "visual_red_flags": {
                "missing_screws": missing_screws,
                "pry_marks": pry_marks,
                "liquid_damage": liquid_damage,
                "prior_repair_attempt": prior_attempt,
            },
            "has_power_cord": has_power_cord,
            "powers_on_evidence": powers_on,
            "photo_count": rng.randint(1, 8),
            "llm_confidence": round(rng.uniform(0.72, 0.96), 3),
            "est_parts_cost_total": parts_cost,
            "est_repair_hours": repair_hours,
        }
        feat = snapshot_to_stage3_features(snapshot)

        # Calibrated domain prior probability modulated by red flags & seller trust
        p_fix = fault_prior_probs[fault]
        if prior_attempt:
            p_fix -= 0.18
        if pry_marks:
            p_fix -= 0.10
        if missing_screws:
            p_fix -= 0.08
        if powers_on is True:
            p_fix += 0.06
        p_fix = min(0.97, max(0.02, p_fix))
        y_fixed = int(rng.random() < p_fix)

        fix_rows.append(
            {
                **feat,
                "y_fixed": y_fixed,
                "sample_weight": 1.0,
                "is_bootstrap_prior": True,
            }
        )

        if use_synthetic_exit_fallback:
            spread = max(0.04, iqr_ratio * 0.55)
            y_ratio = float(np.clip(np_rng.normal(loc=0.95, scale=spread), 0.65, 1.25))
            exit_rows.append(
                {
                    **feat,
                    "y_ratio": round(y_ratio, 4),
                    "sample_weight": 1.0,
                    "is_bootstrap_prior": True,
                }
            )

    # Append any closed-loop realized rows from Supabase with 5x weight
    for pred in _fetch_realized_supabase_rows():
        snap = pred.get("feature_snapshot")
        actual = pred.get("actual_value")
        if not isinstance(snap, dict) or actual is None:
            continue
        feat = snapshot_to_stage3_features(snap)
        is_prior = bool(pred.get("is_bootstrap_prior", False))
        weight = 1.0 if is_prior else 5.0
        if pred.get("model_name") == "fix_prob":
            fix_rows.append(
                {
                    **feat,
                    "y_fixed": int(round(float(actual))),
                    "sample_weight": weight,
                    "is_bootstrap_prior": is_prior,
                }
            )
        elif pred.get("model_name") == "exit_price" and feat["working_median_price"] > 0:
            ratio = float(actual) / feat["working_median_price"]
            exit_rows.append(
                {
                    **feat,
                    "y_ratio": round(min(1.5, max(0.4, ratio)), 4),
                    "sample_weight": weight,
                    "is_bootstrap_prior": is_prior,
                }
            )

    ordered_cols = [*STAGE3_FEATURE_COLUMNS]
    pd.DataFrame(fix_rows, columns=[*ordered_cols, "y_fixed", "sample_weight", "is_bootstrap_prior"]).to_csv(
        STAGE3_FIX_TRAIN_PATH, index=False
    )
    pd.DataFrame(exit_rows, columns=[*ordered_cols, "y_ratio", "sample_weight", "is_bootstrap_prior"]).to_csv(
        STAGE3_EXIT_TRAIN_PATH, index=False
    )

    print(
        f"Built Stage 3 datasets: fix={len(fix_rows)} rows ({STAGE3_FIX_TRAIN_PATH}), "
        f"exit={len(exit_rows)} rows ({STAGE3_EXIT_TRAIN_PATH})"
    )
    return STAGE3_FIX_TRAIN_PATH, STAGE3_EXIT_TRAIN_PATH


def main(argv: list[str] | None = None) -> int:
    load_dotenv(REPO_ROOT / ".env.local")
    parser = argparse.ArgumentParser(description="Unbrick Phase 3B Seed Harvester & Dataset Builder")
    parser.add_argument("--harvest", action="store_true", help="Harvest raw listings across eBay/SGW/GSA")
    parser.add_argument("--target-total", type=int, default=1000, help="Target harvested listings count")
    parser.add_argument("--silver-label", action="store_true", help="Run regex/Gemini silver labeling & export splits")
    parser.add_argument("--use-gemini", action="store_true", help="Use Gemini Flash-Lite on ambiguous rows during silver labeling")
    parser.add_argument("--fetch-cohorts", action="store_true", help="Opt-in SoldComps cohort fetch (max 25 calls)")
    parser.add_argument("--max-cohorts", type=int, default=25, help="Max SoldComps cohort calls (hard cap 25)")
    parser.add_argument("--build-stage3-seed", action="store_true", help="Build Stage 3 tabular training CSVs")
    args = parser.parse_args(argv)

    if not (args.harvest or args.silver_label or args.fetch_cohorts or args.build_stage3_seed):
        parser.print_help()
        return 1

    if args.harvest:
        run_harvest(target_total=args.target_total)
    if args.silver_label:
        run_silver_label(use_gemini=args.use_gemini)
    if args.fetch_cohorts:
        run_fetch_cohorts(max_cohorts=args.max_cohorts)
    if args.build_stage3_seed:
        run_build_stage3_seed()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
