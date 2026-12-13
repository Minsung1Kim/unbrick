"""Hourly multi-source ingestion & ML scoring worker for Unbrick.

Usage:
  python worker/ingest_runner.py --heartbeat
  python worker/ingest_runner.py --max-stage2 15 --max-soldcomps-calls 5
"""

from __future__ import annotations

import argparse
import base64
from datetime import datetime, timedelta, timezone
import json
import math
import os
from pathlib import Path
import re
import sys
import time
from typing import Any, Literal
from urllib.parse import quote

import httpx
from pydantic import BaseModel, Field
from supabase import Client, create_client

REPO_ROOT = Path(__file__).resolve().parent.parent
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from worker.economics import (  # noqa: E402
    GuardrailSettings,
    UnitEconomicsInput,
    evaluate_unit_economics,
    map_user_settings_row,
    round2,
)

EBAY_LEAF_DEFAULTS: dict[str, str] = {
    "pc_gpu": "27386",
    "laptop": "177",
    "phone_tablet": "9355",
    "console": "139971",
    "camera": "31388",
    "audio": "14969",
}

SPEC_NOISE_SUFFIX_RE = re.compile(
    r"(?:_(?:4gb|8gb|16gb|24gb|32gb|64gb|128gb|256gb|512gb|1tb|2tb|4tb|black|silver|gray|grey|white|space_gray|spacegray|midnight|starlight|graphite|blue|gold|red|green|pink))+$",
    re.IGNORECASE,
)

COMP_JUNK_KEYWORDS = ("parts", "broken", "cracked", "locked", "box only", "as-is")

STAGE2_SYSTEM_INSTRUCTION = """You are a Senior Hardware Triage Engineer evaluating broken/for-parts consumer electronics listings for modular refurbishment profitability.

Analyze the listing title, seller description, and any attached listing photos carefully:
1. Classify the device into one of: pc_gpu, laptop, phone_tablet, console, camera, audio.
2. Normalize the exact commercial model name (normalized_model) and produce a canonical normalized_sku_key formatted strictly as "{category}::{brand}_{model}_{key_spec}" in lowercase snake_case.
3. Assign repair_tier strictly: "tier_1_modular", "tier_2_board_level", or "unfixable".
4. Inspect attached photos for visual_red_flags: missing_screws, pry_marks, liquid_damage, crushed_frame, prior_repair_attempt.
5. Flag locks or catastrophic board traps in hard_disqualifiers.
6. For vague or untested listings, generate 2-3 polite pre-buy seller_questions.
7. Never fabricate specs. Return null for has_power_cord or powers_on_evidence whenever uncertain."""


class EstPartItem(BaseModel):
    part_name: str = Field(min_length=1)
    est_cost_usd: float = Field(ge=0)


class VisualRedFlags(BaseModel):
    missing_screws: bool
    pry_marks: bool
    liquid_damage: bool
    crushed_frame: bool
    prior_repair_attempt: bool


class Stage2DiagnosisModel(BaseModel):
    schema_version: Literal["v1.0"]
    category: Literal[
        "pc_gpu", "laptop", "phone_tablet", "console", "camera", "audio"
    ]
    normalized_model: str = Field(min_length=1)
    normalized_sku_key: str = Field(min_length=1)
    predicted_fault_code: Literal[
        "cracked_screen",
        "dead_battery",
        "missing_storage_ram",
        "cooling_fan_thermal",
        "charging_port_modular",
        "keyboard_trackpad",
        "optical_drive_stick",
        "untested_no_charger",
        "cosmetic_hinge_bezel",
        "gpu_artifact_code43",
        "no_power_board_short",
        "liquid_corrosion",
        "activation_bios_lock",
        "other_modular",
        "other_board_level",
    ]
    fault_summary: str = Field(min_length=1)
    repair_tier: Literal["tier_1_modular", "tier_2_board_level", "unfixable"]
    hard_disqualifiers: list[str] = Field(max_length=6)
    visual_red_flags: VisualRedFlags
    has_power_cord: bool | None
    powers_on_evidence: bool | None
    est_parts_needed: list[EstPartItem] = Field(max_length=5)
    est_repair_hours: float = Field(ge=0.25, le=10.0)
    ifixit_search_query: str = Field(min_length=1)
    seller_questions: list[str] = Field(max_length=3)
    confidence: float = Field(ge=0.0, le=1.0)


# Module-level rate limiter / circuit-breaker state
_sgw_last_request_at = 0.0
_sgw_consecutive_blocks = 0
_sgw_breaker_open_until = 0.0
_soldcomps_usage_remaining: int | None = None


def reset_worker_state() -> None:
    global _sgw_last_request_at, _sgw_consecutive_blocks, _sgw_breaker_open_until, _soldcomps_usage_remaining
    _sgw_last_request_at = 0.0
    _sgw_consecutive_blocks = 0
    _sgw_breaker_open_until = 0.0
    _soldcomps_usage_remaining = None


def canonicalize_sku_for_comp_cache(sku_key: str) -> str:
    norm = re.sub(r"_+", "_", re.sub(r"\s+", "_", sku_key.strip().lower()))
    if "::" not in norm:
        return SPEC_NOISE_SUFFIX_RE.sub("", norm).rstrip("_")
    prefix, body = norm.split("::", 1)
    stripped = SPEC_NOISE_SUFFIX_RE.sub("", body).rstrip("_")
    return f"{prefix}::{stripped or body}"


def _strip_html(raw: str | None) -> str:
    if not raw:
        return ""
    text = re.sub(r"<script\b[^<]*(?:(?!</script>)<[^<]*)*</script>", " ", raw, flags=re.I)
    text = re.sub(r"<style\b[^<]*(?:(?!</style>)<[^<]*)*</style>", " ", text, flags=re.I)
    text = re.sub(r"<[^>]+>", " ", text)
    return re.sub(r"\s+", " ", text).strip()


def _load_dotenv_if_present() -> None:
    try:
        from dotenv import load_dotenv
    except ImportError:
        return
    env_path = REPO_ROOT / ".env.local"
    if env_path.exists():
        load_dotenv(env_path)


def create_supabase_admin() -> Client:
    url = (os.getenv("NEXT_PUBLIC_SUPABASE_URL") or "").strip()
    key = (os.getenv("SUPABASE_SERVICE_ROLE_KEY") or "").strip()
    if not url or not key:
        raise RuntimeError(
            "Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY."
        )
    return create_client(url, key)


def run_heartbeat(supabase: Client | None = None) -> None:
    client = supabase or create_supabase_admin()
    client.table("profiles").select("id").limit(1).execute()
    print("Supabase heartbeat OK.")


def _get_modal_config() -> tuple[str | None, str | None]:
    url = (
        os.getenv("MODAL_ENDPOINT_URL") or os.getenv("MODAL_INFERENCE_URL") or ""
    ).strip()
    secret = (os.getenv("UNBRICK_API_SECRET") or "").strip()
    return (url or None), (secret or None)


def _call_modal(
    http: httpx.Client, payload: dict[str, Any]
) -> dict[str, Any] | None:
    url, secret = _get_modal_config()
    if not url or not secret:
        return None
    resp = http.post(
        url,
        headers={"Content-Type": "application/json", "X-Unbrick-Secret": secret},
        json=payload,
        timeout=30.0,
    )
    resp.raise_for_status()
    return resp.json()


def _get_ebay_token(http: httpx.Client) -> str | None:
    cid = (os.getenv("EBAY_CLIENT_ID") or "").strip()
    csec = (os.getenv("EBAY_CLIENT_SECRET") or "").strip()
    if not cid or not csec:
        return None
    basic = base64.b64encode(f"{cid}:{csec}".encode("utf-8")).decode("ascii")
    resp = http.post(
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


def _poll_ebay_watchlist(
    http: httpx.Client,
    token: str,
    rule: dict[str, Any],
    zip_code: str,
) -> list[dict[str, Any]]:
    cat_id = (
        str(rule.get("external_category_id") or "").strip()
        or EBAY_LEAF_DEFAULTS.get(str(rule["category"]), "177")
    )
    max_ask = float(rule.get("max_ask_price") or 200.0)
    resp = http.get(
        "https://api.ebay.com/buy/browse/v1/item_summary/search",
        params={
            "q": str(rule["query_text"]),
            "category_ids": cat_id,
            "filter": f"price:[15..{max_ask}],priceCurrency:USD,conditionIds:{{7000}},buyingOptions:{{FIXED_PRICE|AUCTION|BEST_OFFER}},itemLocationCountry:US",
            "sort": "newlyListed",
            "fieldgroups": "EXTENDED",
            "limit": "50",
            "offset": "0",
        },
        headers={
            "Authorization": f"Bearer {token}",
            "X-EBAY-C-MARKETPLACE-ID": "EBAY_US",
            "X-EBAY-C-ENDUSERCTX": f"contextualLocation=country%3DUS%2Czip%3D{quote(zip_code or '90620')}",
        },
        timeout=15.0,
    )
    if resp.status_code != 200:
        return []

    out: list[dict[str, Any]] = []
    for item in resp.json().get("itemSummaries", []):
        price_val = float(
            (item.get("price") or item.get("currentBidPrice") or {}).get("value")
            or 0.0
        )
        ship_opts = item.get("shippingOptions") or []
        ship_val = 0.0
        if ship_opts and str(ship_opts[0].get("shippingCostType") or "").upper() != "FREE":
            ship_val = float((ship_opts[0].get("shippingCost") or {}).get("value") or 0.0)
        images: list[str] = []
        if (item.get("image") or {}).get("imageUrl"):
            images.append(item["image"]["imageUrl"])
        for extra in item.get("additionalImages") or []:
            if extra.get("imageUrl") and extra["imageUrl"] not in images:
                images.append(extra["imageUrl"])

        seller = item.get("seller") or {}
        out.append(
            {
                "source": "ebay",
                "watchlist_id": rule["id"],
                "external_id": item["itemId"],
                "source_url": item["itemWebUrl"],
                "category": rule["category"],
                "title": item.get("title") or "",
                "condition_label": item.get("condition"),
                "buying_format": (item.get("buyingOptions") or ["FIXED_PRICE"])[0],
                "ask_price": price_val,
                "inbound_shipping": ship_val,
                "bid_count": int(item.get("bidCount") or 0),
                "ends_at": item.get("itemEndDate"),
                "seller_username": seller.get("username"),
                "seller_feedback_score": seller.get("feedbackScore"),
                "seller_feedback_pct": (
                    float(seller["feedbackPercentage"])
                    if seller.get("feedbackPercentage") is not None
                    else None
                ),
                "image_urls": images,
                "short_description": item.get("shortDescription") or "",
                "description_text": item.get("shortDescription") or "",
                "returns_accepted": False,
            }
        )
    return out


def _poll_shopgoodwill_watchlist(
    http: httpx.Client,
    rule: dict[str, Any],
) -> list[dict[str, Any]]:
    global _sgw_last_request_at, _sgw_consecutive_blocks, _sgw_breaker_open_until
    if time.time() < _sgw_breaker_open_until:
        return []

    if _sgw_last_request_at > 0:
        elapsed = time.monotonic() - _sgw_last_request_at
        if elapsed < 1.5:
            time.sleep(1.5 - elapsed)
    _sgw_last_request_at = time.monotonic()

    resp = http.post(
        "https://buyerapi.shopgoodwill.com/api/Search/ItemListing",
        json={
            "searchText": str(rule["query_text"]),
            "selectedCategoryIds": str(rule.get("external_category_id") or "7"),
            "pageSize": 40,
            "page": 1,
            "sortColumn": "1",
            "sortDescending": True,
            "useBuyerApi": True,
        },
        timeout=15.0,
    )
    if resp.status_code in (403, 429):
        _sgw_consecutive_blocks += 1
        if _sgw_consecutive_blocks >= 2:
            _sgw_breaker_open_until = time.time() + 6 * 60 * 60
        return []
    if resp.status_code != 200:
        return []

    _sgw_consecutive_blocks = 0
    payload = resp.json()
    items = (payload.get("searchResults") or {}).get("items") or payload.get("items") or []
    out: list[dict[str, Any]] = []
    for item in items:
        item_id = str(item.get("itemId") or "")
        if not item_id:
            continue
        ask_price = float(item.get("currentPrice") or item.get("minimumBid") or 0.0)
        if ask_price > float(rule.get("max_ask_price") or 200.0):
            continue
        out.append(
            {
                "source": "shopgoodwill",
                "watchlist_id": rule["id"],
                "external_id": item_id,
                "source_url": f"https://shopgoodwill.com/item/{item_id}",
                "category": rule["category"],
                "title": item.get("title") or "",
                "condition_label": "ShopGoodwill Auction",
                "buying_format": "FIXED_PRICE" if item.get("buyNowPrice") else "AUCTION",
                "ask_price": ask_price,
                "inbound_shipping": float(item.get("handlingFee") or 0.0)
                + float(item.get("shippingPrice") or 12.0),
                "bid_count": int(item.get("numBids") or 0),
                "ends_at": item.get("endTime"),
                "seller_username": item.get("sellerName") or "shopgoodwill",
                "seller_feedback_score": None,
                "seller_feedback_pct": None,
                "image_urls": [item["imageURL"]] if item.get("imageURL") else [],
                "short_description": "",
                "description_text": "",
                "returns_accepted": False,
            }
        )
    return out


def _poll_gsa_watchlist(
    http: httpx.Client,
    rule: dict[str, Any],
) -> list[dict[str, Any]]:
    api_key = (os.getenv("GSA_API_KEY") or "").strip()
    if not api_key:
        return []
    resp = http.get(
        "https://api.gsa.gov/assets/gsaauctions/v2/auctions",
        params={"search": str(rule["query_text"])},
        headers={"x-api-key": api_key, "Accept": "application/json"},
        timeout=15.0,
    )
    if resp.status_code != 200:
        return []
    payload = resp.json()
    rows = payload if isinstance(payload, list) else (payload.get("Results") or payload.get("results") or payload.get("items") or [])
    out: list[dict[str, Any]] = []
    for row in rows[:20]:
        title = str(row.get("itemName") or row.get("title") or "").strip()
        if not title:
            continue
        ext_id = str(row.get("auctionId") or f"{row.get('saleNo', '')}-{row.get('lotNo', '')}").strip("-")
        ask_price = float(str(row.get("currentBid") or row.get("highBidAmount") or 0).replace("$", "").replace(",", "") or 0)
        if ask_price > float(rule.get("max_ask_price") or 200.0):
            continue
        desc = _strip_html(row.get("itemDesc") or row.get("description"))
        out.append(
            {
                "source": "gsa_auctions",
                "watchlist_id": rule["id"],
                "external_id": ext_id or title[:40],
                "source_url": row.get("itemURL") or row.get("url") or "https://gsaauctions.gov",
                "category": rule["category"],
                "title": title,
                "condition_label": row.get("categoryName") or "Government Surplus",
                "buying_format": "AUCTION",
                "ask_price": ask_price,
                "inbound_shipping": 0.0,
                "bid_count": int(row.get("biddersCount") or 0),
                "ends_at": row.get("aucEndDt") or row.get("endDate"),
                "seller_username": "GSA Auctions",
                "seller_feedback_score": None,
                "seller_feedback_pct": None,
                "image_urls": [row["imageURL"]] if row.get("imageURL") else [],
                "short_description": desc[:220],
                "description_text": desc,
                "returns_accepted": False,
            }
        )
    return out


def _hydrate_pass2_detail(
    http: httpx.Client,
    ebay_token: str | None,
    candidate: dict[str, Any],
) -> None:
    if candidate["source"] == "ebay" and ebay_token:
        resp = http.get(
            f"https://api.ebay.com/buy/browse/v1/item/{quote(str(candidate['external_id']))}",
            headers={
                "Authorization": f"Bearer {ebay_token}",
                "X-EBAY-C-MARKETPLACE-ID": "EBAY_US",
            },
            timeout=15.0,
        )
        if resp.status_code == 200:
            detail = resp.json()
            candidate["description_text"] = (
                _strip_html(detail.get("description")) or candidate["description_text"]
            )
            candidate["returns_accepted"] = bool(
                (detail.get("returnTerms") or {}).get("returnsAccepted", False)
            )
            for img in detail.get("additionalImages") or []:
                url = img.get("imageUrl")
                if url and url not in candidate["image_urls"]:
                    candidate["image_urls"].append(url)
    elif candidate["source"] == "shopgoodwill":
        global _sgw_last_request_at
        elapsed = time.monotonic() - _sgw_last_request_at
        if _sgw_last_request_at > 0 and elapsed < 1.5:
            time.sleep(1.5 - elapsed)
        _sgw_last_request_at = time.monotonic()
        resp = http.get(
            f"https://buyerapi.shopgoodwill.com/api/itemDetail/GetItemDetailModelByItemId/{quote(str(candidate['external_id']))}",
            timeout=15.0,
        )
        if resp.status_code == 200:
            detail = resp.json()
            candidate["description_text"] = (
                _strip_html(detail.get("description")) or candidate["description_text"]
            )


def _triage_with_gemini(
    http: httpx.Client, candidate: dict[str, Any]
) -> Stage2DiagnosisModel:
    api_key = (os.getenv("GEMINI_API_KEY") or "").strip()
    if not api_key:
        raise RuntimeError("Missing GEMINI_API_KEY.")

    from google import genai
    from google.genai import types

    client = genai.Client(api_key=api_key)
    prompt_text = "\n".join(
        [
            f"Title: {candidate['title']}",
            f"Category Hint: {candidate['category']}",
            f"Condition Label: {candidate.get('condition_label') or 'Unknown'}",
            f"Ask Price (USD): ${float(candidate['ask_price']):.2f}",
            f"Inbound Shipping (USD): ${float(candidate['inbound_shipping']):.2f}",
            f"Seller Text:\n{candidate.get('description_text') or candidate.get('short_description') or 'None'}",
        ]
    )

    contents: list[Any] = [prompt_text]
    for url in (candidate.get("image_urls") or [])[:3]:
        try:
            img_resp = http.get(url, timeout=5.0)
            ctype = (img_resp.headers.get("content-type") or "").split(";")[0].strip().lower()
            if img_resp.status_code == 200 and ctype.startswith("image/") and img_resp.content:
                contents.append(
                    types.Part.from_bytes(data=img_resp.content, mime_type=ctype)
                )
        except Exception:
            continue

    response = client.models.generate_content(
        model="gemini-3.5-flash-lite",
        contents=contents,
        config=types.GenerateContentConfig(
            system_instruction=STAGE2_SYSTEM_INSTRUCTION,
            thinking_config=types.ThinkingConfig(thinking_budget=0),
            response_mime_type="application/json",
            response_schema=Stage2DiagnosisModel,
        ),
    )
    return Stage2DiagnosisModel.model_validate_json(response.text or "{}")


def _get_or_fetch_ifixit_guide_id(
    supabase: Client, http: httpx.Client, device_query: str
) -> int | None:
    api_key = (os.getenv("IFIXIT_API_KEY") or "").strip()
    query = device_query.strip()
    if not api_key or not query:
        return None

    now_iso = datetime.now(timezone.utc).isoformat()
    cached = (
        supabase.table("ifixit_guide_cache")
        .select("guide_id")
        .eq("device_query", query)
        .gt("expires_at", now_iso)
        .order("fetched_at", desc=True)
        .limit(1)
        .execute()
    )
    if cached.data:
        return int(cached.data[0]["guide_id"])

    headers = {"Authorization": f"Bearer {api_key}"}
    search_resp = http.get(
        f"https://www.ifixit.com/api/2.0/search/{quote(query)}?filter=guide&limit=5",
        headers=headers,
        timeout=15.0,
    )
    if search_resp.status_code != 200:
        return None
    results = search_resp.json().get("results") or []
    if not results:
        return None
    guide_id = int(results[0]["guideid"])

    detail_resp = http.get(
        f"https://www.ifixit.com/api/2.0/guides/{guide_id}",
        headers=headers,
        timeout=15.0,
    )
    if detail_resp.status_code != 200:
        return None
    guide = detail_resp.json()
    now = datetime.now(timezone.utc)
    expires = now + timedelta(days=30)

    supabase.table("ifixit_guide_cache").upsert(
        {
            "guide_id": guide_id,
            "device_query": query,
            "title": guide.get("title") or query,
            "category_name": guide.get("category") or "General",
            "difficulty": guide.get("difficulty") or "Moderate",
            "time_required_sec": guide.get("time_required_max"),
            "guide_url": guide.get("url") or f"https://www.ifixit.com/Guide/{guide_id}",
            "tools": [
                {
                    "text": t.get("text", ""),
                    "url": t.get("url") or "https://www.ifixit.com/Tools",
                }
                for t in (guide.get("tools") or [])
                if t.get("text")
            ],
            "parts": [
                {
                    "text": p.get("text", ""),
                    "url": p.get("url") or "https://www.ifixit.com/Parts",
                }
                for p in (guide.get("parts") or [])
                if p.get("text")
            ],
            "steps": guide.get("steps") or [],
            "fetched_at": now.isoformat(),
            "expires_at": expires.isoformat(),
        },
        on_conflict="guide_id",
    ).execute()
    return guide_id


def _aggregate_soldcomps(raw_items: list[dict[str, Any]]) -> dict[str, Any]:
    non_boa: list[float] = []
    boa: list[float] = []
    dropped = 0
    for item in raw_items:
        title = str(item.get("title") or "").lower()
        if any(kw in title for kw in COMP_JUNK_KEYWORDS):
            dropped += 1
            continue
        sold = float(item.get("soldPrice") or item.get("sold_price") or item.get("price") or 0.0)
        ship = float(item.get("shippingPrice") or item.get("shipping_price") or item.get("shipping") or 0.0)
        landed = sold + ship
        if not math.isfinite(landed) or landed <= 0:
            continue
        if item.get("bestOfferAccepted") or item.get("best_offer_accepted"):
            boa.append(landed)
        else:
            non_boa.append(landed)

    prices = non_boa if len(non_boa) >= 8 else non_boa + [p * 0.88 for p in boa]
    prices.sort()
    if not prices:
        return {"median": 0.0, "p25": 0.0, "p75": 0.0, "sample_size": 0, "non_boa_count": len(non_boa), "dropped": dropped}
    trim = int(math.floor(len(prices) * 0.1))
    trimmed = prices[trim : len(prices) - trim] if len(prices) - 2 * trim >= 1 else prices
    mid = len(trimmed) // 2
    median = trimmed[mid] if len(trimmed) % 2 == 1 else (trimmed[mid - 1] + trimmed[mid]) / 2.0
    p25 = trimmed[max(0, int(0.25 * (len(trimmed) - 1)))]
    p75 = trimmed[min(len(trimmed) - 1, int(0.75 * (len(trimmed) - 1)))]
    return {
        "median": round2(median),
        "p25": round2(p25),
        "p75": round2(p75),
        "sample_size": len(trimmed),
        "non_boa_count": len(non_boa),
        "dropped": dropped,
    }


def _get_or_fetch_comp_row(
    supabase: Client,
    http: httpx.Client,
    canonical_sku: str,
    normalized_model: str,
    category: str,
    calls_used: int,
    max_calls: int,
) -> tuple[dict[str, Any] | None, int]:
    global _soldcomps_usage_remaining

    now_iso = datetime.now(timezone.utc).isoformat()
    cached = (
        supabase.table("comp_cache")
        .select("*")
        .eq("sku_key", canonical_sku)
        .gt("expires_at", now_iso)
        .limit(1)
        .execute()
    )
    if cached.data:
        return cached.data[0], calls_used

    if _soldcomps_usage_remaining is None:
        latest = (
            supabase.table("comp_cache")
            .select("raw_comp_stats")
            .order("fetched_at", desc=True)
            .limit(1)
            .execute()
        )
        if latest.data:
            rem = (latest.data[0].get("raw_comp_stats") or {}).get("usageRemaining")
            if isinstance(rem, int):
                _soldcomps_usage_remaining = rem

    if _soldcomps_usage_remaining is not None and _soldcomps_usage_remaining <= 5:
        return None, calls_used
    if calls_used >= max_calls:
        return None, calls_used

    api_key = (os.getenv("SOLDCOMPS_API_KEY") or "").strip()
    if not api_key:
        return None, calls_used

    resp = http.get(
        f"https://api.sold-comps.com/v1/scrape?keyword={quote(normalized_model)}&ebaySite=ebay.com&itemCondition=used&count=120&includeCompleteListing=true",
        headers={"Authorization": f"Bearer {api_key}"},
        timeout=15.0,
    )
    rem_hdr = resp.headers.get("X-Usage-Remaining")
    if rem_hdr and rem_hdr.isdigit():
        _soldcomps_usage_remaining = int(rem_hdr)
    if resp.status_code == 429 or resp.status_code != 200:
        return None, calls_used

    payload = resp.json()
    raw_items = payload if isinstance(payload, list) else (
        payload.get("results") or payload.get("items") or payload.get("listings") or payload.get("data") or []
    )
    agg = _aggregate_soldcomps(raw_items)
    ttl_days = 21 if (_soldcomps_usage_remaining is not None and _soldcomps_usage_remaining <= 15) else 7
    now = datetime.now(timezone.utc)
    row = {
        "sku_key": canonical_sku,
        "category": category,
        "query_used": normalized_model,
        "sample_size": agg["sample_size"],
        "non_boa_count": agg["non_boa_count"],
        "working_median_price": agg["median"],
        "working_p25_price": agg["p25"],
        "working_p75_price": agg["p75"],
        "part_out_floor_est": None,
        "raw_comp_stats": {
            "usageRemaining": _soldcomps_usage_remaining,
            "usageReset": resp.headers.get("X-Usage-Reset"),
            "droppedJunkCount": agg["dropped"],
            "ttlDays": ttl_days,
        },
        "source_provider": "soldcomps",
        "fetched_at": now.isoformat(),
        "expires_at": (now + timedelta(days=ttl_days)).isoformat(),
    }
    supabase.table("comp_cache").upsert(row, on_conflict="sku_key").execute()
    return row, calls_used + 1


def run_ingestion(
    max_stage2: int = 15,
    max_soldcomps_calls: int = 5,
    stage1_threshold: float | None = None,
    supabase: Client | None = None,
) -> dict[str, Any]:
    client = supabase or create_supabase_admin()
    threshold = (
        stage1_threshold
        if stage1_threshold is not None
        else float(os.getenv("STAGE1_PASS_THRESHOLD") or 0.30)
    )

    wl_resp = (
        client.table("watchlists")
        .select("*")
        .eq("is_active", True)
        .eq("is_demo", False)
        .execute()
    )
    watchlists = wl_resp.data or []
    summary: dict[str, Any] = {
        "watchlists_polled": len(watchlists),
        "new_candidates": 0,
        "stage1_rejected": 0,
        "stage2_processed": 0,
        "buy_candidates": 0,
        "soldcomps_calls_used": 0,
        "errors": [],
    }
    if not watchlists:
        print(json.dumps(summary))
        return summary

    user_ids = sorted({str(w["user_id"]) for w in watchlists})
    settings_resp = (
        client.table("user_settings")
        .select("*")
        .in_("user_id", user_ids)
        .execute()
    )
    settings_by_user: dict[str, GuardrailSettings] = {
        str(row["user_id"]): map_user_settings_row(row, str(row["user_id"]))
        for row in (settings_resp.data or [])
    }

    with httpx.Client() as http:
        ebay_token = _get_ebay_token(http)
        by_user_candidates: dict[str, list[dict[str, Any]]] = {}

        for rule in watchlists:
            uid = str(rule["user_id"])
            user_settings = settings_by_user.get(uid, GuardrailSettings(user_id=uid))
            src = rule.get("source")
            polled: list[dict[str, Any]] = []
            try:
                if src == "ebay" and ebay_token:
                    polled = _poll_ebay_watchlist(http, ebay_token, rule, user_settings.zip_code)
                elif src == "shopgoodwill":
                    polled = _poll_shopgoodwill_watchlist(http, rule)
                elif src == "gsa_auctions":
                    polled = _poll_gsa_watchlist(http, rule)
            except Exception as poll_err:
                summary["errors"].append(f"poll {rule.get('id')}: {poll_err}")
                continue

            by_user_candidates.setdefault(uid, []).extend(polled)
            client.table("watchlists").update(
                {"last_polled_at": datetime.now(timezone.utc).isoformat()}
            ).eq("id", rule["id"]).execute()

        stage2_budget = max_stage2
        soldcomps_calls = 0

        for uid, raw_candidates in by_user_candidates.items():
            if not raw_candidates:
                continue
            user_settings = settings_by_user.get(uid, GuardrailSettings(user_id=uid))
            ext_ids = list({str(c["external_id"]) for c in raw_candidates})
            existing_resp = (
                client.table("listings")
                .select("source, external_id")
                .eq("user_id", uid)
                .in_("external_id", ext_ids)
                .execute()
            )
            existing_keys = {
                (str(r["source"]), str(r["external_id"]))
                for r in (existing_resp.data or [])
            }

            fresh = []
            seen_batch: set[tuple[str, str]] = set()
            for c in raw_candidates:
                k = (str(c["source"]), str(c["external_id"]))
                if k not in existing_keys and k not in seen_batch:
                    seen_batch.add(k)
                    fresh.append(c)

            summary["new_candidates"] += len(fresh)
            if not fresh:
                continue

            # Stage 1 batch scoring via Modal
            stage1_preds: list[dict[str, Any]] = []
            try:
                s1_res = _call_modal(
                    http,
                    {
                        "mode": "stage1",
                        "threshold": threshold,
                        "items": [
                            {
                                "category": c["category"],
                                "title": c["title"],
                                "condition_desc": c.get("condition_label"),
                                "description": c.get("short_description"),
                            }
                            for c in fresh
                        ],
                    },
                )
                if s1_res:
                    stage1_preds = s1_res.get("predictions") or []
            except Exception as modal_err:
                summary["errors"].append(f"stage1_modal: {modal_err}")

            passers: list[dict[str, Any]] = []
            for idx, cand in enumerate(fresh):
                pred = stage1_preds[idx] if idx < len(stage1_preds) else None
                if pred and not pred.get("pass_stage1", True):
                    client.table("listings").upsert(
                        {
                            "user_id": uid,
                            "watchlist_id": cand.get("watchlist_id"),
                            "source": cand["source"],
                            "external_id": cand["external_id"],
                            "source_url": cand["source_url"],
                            "category": cand["category"],
                            "title": cand["title"],
                            "raw_description": cand.get("short_description") or "",
                            "condition_label": cand.get("condition_label"),
                            "buying_format": cand["buying_format"],
                            "ask_price": cand["ask_price"],
                            "inbound_shipping": cand["inbound_shipping"],
                            "bid_count": cand["bid_count"],
                            "ends_at": cand.get("ends_at"),
                            "seller_username": cand.get("seller_username"),
                            "seller_feedback_score": cand.get("seller_feedback_score"),
                            "seller_feedback_pct": cand.get("seller_feedback_pct"),
                            "returns_accepted": False,
                            "image_urls": cand["image_urls"],
                            "status": "stage1_rejected",
                            "stage1_label": pred.get("predicted_label"),
                            "stage1_pass_prob": round(float(pred.get("pass_prob", 0.0)), 4),
                            "is_demo": False,
                        },
                        on_conflict="user_id,source,external_id",
                    ).execute()
                    summary["stage1_rejected"] += 1
                    continue

                cand["stage1_label"] = pred.get("predicted_label") if pred else None
                cand["stage1_pass_prob"] = (
                    round(float(pred.get("pass_prob", 0.0)), 4) if pred else None
                )
                passers.append(cand)

            ready_for_stage3: list[dict[str, Any]] = []

            for cand in passers[:stage2_budget]:
                stage2_budget -= 1
                try:
                    _hydrate_pass2_detail(http, ebay_token, cand)
                    diag = _triage_with_gemini(http, cand)
                    parts_cost = round2(sum(p.est_cost_usd for p in diag.est_parts_needed))

                    ins = (
                        client.table("listings")
                        .insert(
                            {
                                "user_id": uid,
                                "watchlist_id": cand.get("watchlist_id"),
                                "source": cand["source"],
                                "external_id": cand["external_id"],
                                "source_url": cand["source_url"],
                                "category": diag.category,
                                "title": cand["title"],
                                "raw_description": cand.get("description_text") or "",
                                "condition_label": cand.get("condition_label"),
                                "buying_format": cand["buying_format"],
                                "ask_price": cand["ask_price"],
                                "inbound_shipping": cand["inbound_shipping"],
                                "bid_count": cand["bid_count"],
                                "ends_at": cand.get("ends_at"),
                                "seller_username": cand.get("seller_username"),
                                "seller_feedback_score": cand.get("seller_feedback_score"),
                                "seller_feedback_pct": cand.get("seller_feedback_pct"),
                                "returns_accepted": cand.get("returns_accepted", False),
                                "image_urls": cand["image_urls"],
                                "status": "ingested",
                                "stage1_label": cand.get("stage1_label"),
                                "stage1_pass_prob": cand.get("stage1_pass_prob"),
                                "is_demo": False,
                            }
                        )
                        .execute()
                    )
                    listing_id = str(ins.data[0]["id"])
                    summary["stage2_processed"] += 1

                    is_tier1_clean = (
                        diag.repair_tier == "tier_1_modular"
                        and len(diag.hard_disqualifiers) == 0
                    )

                    ifixit_guide_id = None
                    comp_row = None
                    pre_budget_skip = False

                    if is_tier1_clean:
                        ifixit_guide_id = _get_or_fetch_ifixit_guide_id(
                            client, http, diag.ifixit_search_query
                        )
                        eff_cap = user_settings.category_budget_overrides.get(
                            diag.category, user_settings.max_buy_in_budget
                        )
                        acq = float(cand["ask_price"]) + float(cand["inbound_shipping"])
                        ends_at = cand.get("ends_at")
                        expired = False
                        if ends_at:
                            try:
                                expired = (
                                    datetime.fromisoformat(str(ends_at).replace("Z", "+00:00"))
                                    <= datetime.now(timezone.utc)
                                )
                            except ValueError:
                                expired = False
                        if acq > eff_cap or expired:
                            pre_budget_skip = True
                        else:
                            canonical_sku = canonicalize_sku_for_comp_cache(
                                diag.normalized_sku_key
                            )
                            comp_row, soldcomps_calls = _get_or_fetch_comp_row(
                                client,
                                http,
                                canonical_sku,
                                diag.normalized_model,
                                diag.category,
                                soldcomps_calls,
                                max_soldcomps_calls,
                            )

                    client.table("diagnoses").upsert(
                        {
                            "listing_id": listing_id,
                            "user_id": uid,
                            "schema_version": diag.schema_version,
                            "llm_model_id": "gemini-3.5-flash-lite",
                            "normalized_model": diag.normalized_model,
                            "normalized_sku_key": diag.normalized_sku_key,
                            "predicted_fault_code": diag.predicted_fault_code,
                            "fault_summary": diag.fault_summary,
                            "repair_tier": diag.repair_tier,
                            "hard_disqualifiers": diag.hard_disqualifiers,
                            "visual_red_flags": diag.visual_red_flags.model_dump(),
                            "has_power_cord": diag.has_power_cord,
                            "powers_on_evidence": diag.powers_on_evidence,
                            "est_parts_needed": [p.model_dump() for p in diag.est_parts_needed],
                            "est_parts_cost_total": parts_cost,
                            "est_repair_hours": diag.est_repair_hours,
                            "seller_questions": diag.seller_questions,
                            "ifixit_guide_id": ifixit_guide_id,
                            "llm_confidence": round(diag.confidence, 3),
                            "raw_json": diag.model_dump(),
                            "is_demo": False,
                        },
                        on_conflict="listing_id",
                    ).execute()

                    if not is_tier1_clean or pre_budget_skip:
                        client.table("listings").update({"status": "stage2_rejected"}).eq("id", listing_id).execute()
                    elif not comp_row or float(comp_row.get("working_median_price") or 0.0) <= 0:
                        client.table("listings").update({"status": "needs_verify"}).eq("id", listing_id).execute()
                    else:
                        # Strict iFixit ToS rule: NEVER include any iFixit fields in feature_snapshot
                        snapshot = {
                            "category": diag.category,
                            "normalized_sku_key": diag.normalized_sku_key,
                            "canonical_comp_sku_key": comp_row["sku_key"],
                            "repair_tier": diag.repair_tier,
                            "predicted_fault_code": diag.predicted_fault_code,
                            "est_parts_cost_total": parts_cost,
                            "est_parts_count": len(diag.est_parts_needed),
                            "est_repair_hours": diag.est_repair_hours,
                            "ask_price": float(cand["ask_price"]),
                            "inbound_shipping": float(cand["inbound_shipping"]),
                            "working_median_price": float(comp_row["working_median_price"]),
                            "source": cand["source"],
                            "buying_format": cand["buying_format"],
                            "bid_count": cand["bid_count"],
                            "seller_feedback_score": cand.get("seller_feedback_score"),
                            "seller_feedback_pct": cand.get("seller_feedback_pct"),
                            "returns_accepted": cand.get("returns_accepted", False),
                            "photo_count": len(cand["image_urls"]),
                            "visual_red_flags": diag.visual_red_flags.model_dump(),
                            "has_power_cord": diag.has_power_cord,
                            "powers_on_evidence": diag.powers_on_evidence,
                            "llm_confidence": diag.confidence,
                            "working_p25_price": float(comp_row["working_p25_price"]),
                            "working_p75_price": float(comp_row["working_p75_price"]),
                            "comp_sample_size": int(comp_row["sample_size"]),
                            "non_boa_count": int(comp_row["non_boa_count"]),
                            "comp_source_provider": comp_row["source_provider"],
                        }
                        ready_for_stage3.append(
                            {
                                "listing_id": listing_id,
                                "cand": cand,
                                "diag": diag,
                                "parts_cost": parts_cost,
                                "comp_row": comp_row,
                                "snapshot": snapshot,
                            }
                        )
                except Exception as item_err:
                    summary["errors"].append(f"{cand.get('external_id')}: {item_err}")

            # Batch-score comps-ready Tier-1 items via Modal Stage 3
            if ready_for_stage3:
                s3_preds: list[dict[str, Any]] = []
                model_version = "heuristic_v0"
                is_bootstrap = True
                try:
                    s3_res = _call_modal(
                        http,
                        {
                            "mode": "stage3",
                            "rows": [item["snapshot"] for item in ready_for_stage3],
                        },
                    )
                    if s3_res and s3_res.get("predictions"):
                        s3_preds = s3_res["predictions"]
                        model_version = str(s3_res.get("model_version") or "stage3_v1")
                        is_bootstrap = False
                except Exception as modal_err:
                    summary["errors"].append(f"stage3_modal_fallback: {modal_err}")

                for idx, entry in enumerate(ready_for_stage3):
                    listing_id = entry["listing_id"]
                    cand = entry["cand"]
                    diag = entry["diag"]
                    comp_row = entry["comp_row"]
                    working_median = float(comp_row["working_median_price"])

                    pred = s3_preds[idx] if idx < len(s3_preds) else None
                    if pred:
                        p_fix = min(1.0, max(0.0, float(pred["p_fix"])))
                        pred_exit = round2(working_median * float(pred["exit_ratio_p50"]))
                        pred_p20 = round2(working_median * float(pred["exit_ratio_p20"]))
                        pred_p80 = round2(working_median * float(pred["exit_ratio_p80"]))
                    else:
                        p_fix = 0.80
                        pred_exit = round2(0.95 * working_median)
                        pred_p20 = None
                        pred_p80 = None

                    econ = evaluate_unit_economics(
                        UnitEconomicsInput(
                            category=diag.category,
                            ask_price=float(cand["ask_price"]),
                            inbound_shipping=float(cand["inbound_shipping"]),
                            est_parts_cost_total=entry["parts_cost"],
                            est_repair_hours=diag.est_repair_hours,
                            working_median_price=working_median,
                            predicted_exit_price=pred_exit,
                            p_fix_calibrated=p_fix,
                            part_out_floor_est=comp_row.get("part_out_floor_est"),
                            hard_disqualifiers=diag.hard_disqualifiers,
                            repair_tier=diag.repair_tier,
                        ),
                        user_settings,
                    )

                    if econ.passes_all_guardrails:
                        next_status = "buy_candidate"
                        summary["buy_candidates"] += 1
                    elif diag.seller_questions and (
                        diag.predicted_fault_code == "untested_no_charger"
                        or diag.powers_on_evidence is None
                    ):
                        next_status = "needs_verify"
                    else:
                        next_status = "stage2_rejected"

                    cost_ratio = (
                        min(9.9999, round(econ.cost_to_median_ratio, 4))
                        if math.isfinite(econ.cost_to_median_ratio)
                        else 9.9999
                    )

                    client.table("valuations").upsert(
                        {
                            "listing_id": listing_id,
                            "user_id": uid,
                            "comp_sku_key": comp_row["sku_key"],
                            "working_median_price": working_median,
                            "predicted_exit_price": pred_exit,
                            "predicted_exit_p20": pred_p20,
                            "predicted_exit_p80": pred_p80,
                            "p_fix_calibrated": p_fix,
                            "target_channel": econ.target_channel,
                            "est_channel_fee": econ.est_channel_fee,
                            "est_outbound_shipping": econ.est_outbound_shipping,
                            "net_payout_working": econ.net_payout_working,
                            "salvage_gross_est": econ.salvage_gross_est,
                            "salvage_net_floor": econ.salvage_net_floor,
                            "total_acquisition_cost": econ.total_acquisition_cost,
                            "total_fix_cost": econ.total_fix_cost,
                            "cost_to_median_ratio": cost_ratio,
                            "profit_if_fixed": econ.profit_if_fixed,
                            "profit_if_failed": econ.profit_if_failed,
                            "expected_profit_ev": econ.expected_profit_ev,
                            "max_safe_bid": econ.max_safe_bid,
                            "binding_constraint": econ.binding_constraint,
                            "effective_hourly_ev": econ.effective_hourly_ev,
                            "passes_all_guardrails": econ.passes_all_guardrails,
                            "failed_guardrails": econ.failed_guardrails,
                            "is_demo": False,
                        },
                        on_conflict="listing_id",
                    ).execute()

                    client.table("model_predictions").delete().eq(
                        "listing_id", listing_id
                    ).eq("model_version", model_version).execute()

                    client.table("model_predictions").insert(
                        [
                            {
                                "listing_id": listing_id,
                                "user_id": uid,
                                "model_name": "fix_prob",
                                "model_version": model_version,
                                "feature_snapshot": entry["snapshot"],
                                "predicted_value": p_fix,
                                "is_bootstrap_prior": is_bootstrap,
                                "is_demo": False,
                            },
                            {
                                "listing_id": listing_id,
                                "user_id": uid,
                                "model_name": "exit_price",
                                "model_version": model_version,
                                "feature_snapshot": entry["snapshot"],
                                "predicted_value": pred_exit,
                                "is_bootstrap_prior": is_bootstrap,
                                "is_demo": False,
                            },
                        ]
                    ).execute()

                    client.table("listings").update({"status": next_status}).eq(
                        "id", listing_id
                    ).execute()

        summary["soldcomps_calls_used"] = soldcomps_calls

    print(json.dumps(summary))
    return summary


def main(argv: list[str] | None = None) -> int:
    _load_dotenv_if_present()
    parser = argparse.ArgumentParser(description="Unbrick hourly multi-source ingestion worker")
    parser.add_argument("--heartbeat", action="store_true", help="Run Supabase keepalive read query and exit")
    parser.add_argument("--max-stage2", type=int, default=15, help="Max listings sent to Stage 2 Gemini")
    parser.add_argument("--max-soldcomps-calls", type=int, default=5, help="Max uncached SoldComps API calls")
    parser.add_argument("--stage1-threshold", type=float, default=None, help="Override Stage 1 pass probability threshold")
    args = parser.parse_args(argv)

    if args.heartbeat:
        run_heartbeat()
        return 0

    run_ingestion(
        max_stage2=args.max_stage2,
        max_soldcomps_calls=args.max_soldcomps_calls,
        stage1_threshold=args.stage1_threshold,
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
