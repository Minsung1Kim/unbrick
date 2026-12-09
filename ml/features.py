"""Shared feature contract and text formatting for Unbrick Stage 1 & Stage 3 ML."""

from __future__ import annotations

import math
import re
from typing import Any, Mapping, Sequence

import pandas as pd

STAGE1_LABELS: tuple[str, ...] = (
    "PASS_CANDIDATE",
    "JUNK_ACCESSORY",
    "HARD_LOCK_OR_LIQUID",
    "TIER2_BOARD_TRAP",
)

STAGE1_LABEL_TO_ID: dict[str, int] = {
    label: idx for idx, label in enumerate(STAGE1_LABELS)
}
STAGE1_ID_TO_LABEL: dict[int, str] = {
    idx: label for idx, label in enumerate(STAGE1_LABELS)
}

DEVICE_CATEGORIES: tuple[str, ...] = (
    "pc_gpu",
    "laptop",
    "phone_tablet",
    "console",
    "camera",
    "audio",
)

SOURCE_PLATFORMS: tuple[str, ...] = (
    "ebay",
    "shopgoodwill",
    "govdeals",
    "gsa_auctions",
    "fb_marketplace",
    "offerup",
    "manual",
)

BUYING_FORMATS: tuple[str, ...] = (
    "FIXED_PRICE",
    "AUCTION",
    "BEST_OFFER",
    "CLASSIFIED",
)

PREDICTED_FAULT_CODES: tuple[str, ...] = (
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
)

REPAIR_TIER_ORDINAL_MAP: dict[str, int] = {
    "tier_1_modular": 1,
    "tier_2_board_level": 2,
    "unfixable": 3,
}

# OEM hardware serviceability rubric (1 = tightly sealed, 5 = highly modular)
CATEGORY_DEFAULT_MODULAR_BUCKET: dict[str, int] = {
    "pc_gpu": 5,
    "laptop": 4,
    "console": 4,
    "audio": 3,
    "phone_tablet": 2,
    "camera": 1,
}

STAGE3_CATEGORICAL_COLUMNS: tuple[str, ...] = (
    "category",
    "source_platform",
    "buying_format",
    "predicted_fault_code",
)

STAGE3_NUMERIC_COLUMNS: tuple[str, ...] = (
    "ask_plus_ship",
    "working_median_price",
    "ask_to_median_ratio",
    "comp_iqr_ratio",
    "seller_feedback_score_log",
    "seller_feedback_pct",
    "is_tech_liquidator",
    "returns_accepted",
    "repair_tier_ordinal",
    "missing_screws_flag",
    "pry_marks_flag",
    "liquid_indicator_flag",
    "prior_repair_attempt_flag",
    "has_power_cord",
    "powers_on_evidence",
    "photo_count",
    "llm_confidence",
    "modular_score_bucket",
    "est_parts_to_median_ratio",
    "est_repair_minutes",
)

STAGE3_FEATURE_COLUMNS: tuple[str, ...] = (
    *STAGE3_CATEGORICAL_COLUMNS,
    *STAGE3_NUMERIC_COLUMNS,
)

DEFAULT_CATEGORY_VOCABULARIES: dict[str, list[str]] = {
    "category": list(DEVICE_CATEGORIES),
    "source_platform": list(SOURCE_PLATFORMS),
    "buying_format": list(BUYING_FORMATS),
    "predicted_fault_code": list(PREDICTED_FAULT_CODES),
}

_WHITESPACE_RE = re.compile(r"\s+")


def _clean_text(value: str | None) -> str:
    if not value:
        return ""
    return _WHITESPACE_RE.sub(" ", value).strip()


def format_stage1_text(
    category: str,
    title: str,
    condition_desc: str | None = None,
    description: str | None = None,
) -> str:
    """Formats listing text consistently for Stage 1 DistilBERT / DeBERTa models."""
    cat = _clean_text(category) or "laptop"
    clean_title = _clean_text(title)
    clean_cond = _clean_text(condition_desc) or "unknown"
    clean_desc = _clean_text(description)[:256]
    return f"[CAT] {cat} [TITLE] {clean_title} [COND] {clean_cond} [DESC] {clean_desc}"


def _to_float(value: Any, default: float = 0.0) -> float:
    if value is None or value == "":
        return default
    try:
        num = float(value)
        return num if math.isfinite(num) else default
    except (TypeError, ValueError):
        return default


def _to_int(value: Any, default: int = 0) -> int:
    if value is None or value == "":
        return default
    try:
        return int(round(float(value)))
    except (TypeError, ValueError):
        return default


def _to_ternary_flag(value: Any) -> int:
    if value is None:
        return -1
    if isinstance(value, bool):
        return 1 if value else 0
    if isinstance(value, (int, float)):
        if value < 0:
            return -1
        return 1 if value > 0 else 0
    text = str(value).strip().lower()
    if text in {"true", "1", "yes"}:
        return 1
    if text in {"false", "0", "no"}:
        return 0
    return -1


def infer_modular_score_bucket(category: str, normalized_sku_key: str = "") -> int:
    """Assigns a 1-5 hardware serviceability rubric bucket from category & model family."""
    sku = normalized_sku_key.lower()
    if "thinkpad" in sku or "latitude" in sku or "elitebook" in sku:
        return 5
    if "macbook" in sku or "surface" in sku or "xps" in sku:
        return 2
    if "steam_deck" in sku or "switch" in sku or "ps5" in sku:
        return 4
    return CATEGORY_DEFAULT_MODULAR_BUCKET.get(category, 3)


def snapshot_to_stage3_features(snapshot: Mapping[str, Any]) -> dict[str, Any]:
    """Transforms a `model_predictions.feature_snapshot` dict into Stage 3 features."""
    category = str(snapshot.get("category") or "laptop")
    if category not in DEVICE_CATEGORIES:
        category = "laptop"

    source_platform = str(
        snapshot.get("source_platform") or snapshot.get("source") or "ebay"
    )
    if source_platform not in SOURCE_PLATFORMS:
        source_platform = "ebay"

    buying_format = str(snapshot.get("buying_format") or "FIXED_PRICE").upper()
    if buying_format not in BUYING_FORMATS:
        buying_format = "FIXED_PRICE"

    fault_code = str(snapshot.get("predicted_fault_code") or "other_modular")
    if fault_code not in PREDICTED_FAULT_CODES:
        fault_code = "other_modular"

    ask_price = max(0.0, _to_float(snapshot.get("ask_price"), 0.0))
    inbound_shipping = max(0.0, _to_float(snapshot.get("inbound_shipping"), 0.0))
    ask_plus_ship = (
        _to_float(snapshot.get("ask_plus_ship"), -1.0)
        if snapshot.get("ask_plus_ship") is not None
        else ask_price + inbound_shipping
    )
    if ask_plus_ship < 0:
        ask_plus_ship = ask_price + inbound_shipping

    working_median = max(
        0.0, _to_float(snapshot.get("working_median_price"), 0.0)
    )
    ask_to_median_ratio = (
        ask_plus_ship / working_median if working_median > 0 else 1.0
    )

    p25 = _to_float(snapshot.get("working_p25_price"), 0.0)
    p75 = _to_float(snapshot.get("working_p75_price"), 0.0)
    if snapshot.get("comp_iqr_ratio") is not None:
        comp_iqr_ratio = max(0.0, _to_float(snapshot.get("comp_iqr_ratio"), 0.15))
    elif working_median > 0 and p75 >= p25 and p75 > 0:
        comp_iqr_ratio = (p75 - p25) / working_median
    else:
        comp_iqr_ratio = 0.15

    feedback_score = max(0.0, _to_float(snapshot.get("seller_feedback_score"), 50.0))
    seller_feedback_score_log = (
        _to_float(snapshot.get("seller_feedback_score_log"), -1.0)
        if snapshot.get("seller_feedback_score_log") is not None
        else math.log1p(feedback_score)
    )
    if seller_feedback_score_log < 0:
        seller_feedback_score_log = math.log1p(feedback_score)

    seller_feedback_pct = _to_float(snapshot.get("seller_feedback_pct"), 98.5)
    is_tech_liquidator = (
        _to_int(snapshot.get("is_tech_liquidator"), 0)
        if snapshot.get("is_tech_liquidator") is not None
        else (1 if feedback_score >= 500 else 0)
    )
    returns_accepted = 1 if bool(snapshot.get("returns_accepted")) else 0

    repair_tier = str(snapshot.get("repair_tier") or "tier_1_modular")
    repair_tier_ordinal = (
        _to_int(snapshot.get("repair_tier_ordinal"), 1)
        if snapshot.get("repair_tier_ordinal") is not None
        else REPAIR_TIER_ORDINAL_MAP.get(repair_tier, 1)
    )

    red_flags = snapshot.get("visual_red_flags")
    red_flags_map = red_flags if isinstance(red_flags, Mapping) else {}

    missing_screws_flag = (
        _to_int(snapshot.get("missing_screws_flag"), 0)
        if snapshot.get("missing_screws_flag") is not None
        else (1 if bool(red_flags_map.get("missing_screws")) else 0)
    )
    pry_marks_flag = (
        _to_int(snapshot.get("pry_marks_flag"), 0)
        if snapshot.get("pry_marks_flag") is not None
        else (1 if bool(red_flags_map.get("pry_marks")) else 0)
    )
    liquid_indicator_flag = (
        _to_int(snapshot.get("liquid_indicator_flag"), 0)
        if snapshot.get("liquid_indicator_flag") is not None
        else (1 if bool(red_flags_map.get("liquid_damage")) else 0)
    )
    prior_repair_attempt_flag = (
        _to_int(snapshot.get("prior_repair_attempt_flag"), 0)
        if snapshot.get("prior_repair_attempt_flag") is not None
        else (1 if bool(red_flags_map.get("prior_repair_attempt")) else 0)
    )

    has_power_cord = _to_ternary_flag(snapshot.get("has_power_cord"))
    powers_on_evidence = _to_ternary_flag(snapshot.get("powers_on_evidence"))
    photo_count = max(0, _to_int(snapshot.get("photo_count"), 0))
    llm_confidence = min(
        1.0, max(0.0, _to_float(snapshot.get("llm_confidence"), 0.8))
    )

    modular_score_bucket = (
        _to_int(snapshot.get("modular_score_bucket"), 3)
        if snapshot.get("modular_score_bucket") is not None
        else infer_modular_score_bucket(
            category, str(snapshot.get("normalized_sku_key") or "")
        )
    )
    modular_score_bucket = min(5, max(1, modular_score_bucket))

    est_parts_cost = max(0.0, _to_float(snapshot.get("est_parts_cost_total"), 0.0))
    est_parts_to_median_ratio = (
        _to_float(snapshot.get("est_parts_to_median_ratio"), -1.0)
        if snapshot.get("est_parts_to_median_ratio") is not None
        else (est_parts_cost / working_median if working_median > 0 else 0.0)
    )
    if est_parts_to_median_ratio < 0:
        est_parts_to_median_ratio = (
            est_parts_cost / working_median if working_median > 0 else 0.0
        )

    est_repair_hours = max(0.25, _to_float(snapshot.get("est_repair_hours"), 1.0))
    est_repair_minutes = (
        max(15.0, _to_float(snapshot.get("est_repair_minutes"), 60.0))
        if snapshot.get("est_repair_minutes") is not None
        else max(15.0, est_repair_hours * 60.0)
    )

    return {
        "category": category,
        "source_platform": source_platform,
        "buying_format": buying_format,
        "predicted_fault_code": fault_code,
        "ask_plus_ship": round(ask_plus_ship, 4),
        "working_median_price": round(working_median, 4),
        "ask_to_median_ratio": round(ask_to_median_ratio, 6),
        "comp_iqr_ratio": round(comp_iqr_ratio, 6),
        "seller_feedback_score_log": round(seller_feedback_score_log, 6),
        "seller_feedback_pct": round(seller_feedback_pct, 4),
        "is_tech_liquidator": int(is_tech_liquidator),
        "returns_accepted": int(returns_accepted),
        "repair_tier_ordinal": int(repair_tier_ordinal),
        "missing_screws_flag": int(missing_screws_flag),
        "pry_marks_flag": int(pry_marks_flag),
        "liquid_indicator_flag": int(liquid_indicator_flag),
        "prior_repair_attempt_flag": int(prior_repair_attempt_flag),
        "has_power_cord": int(has_power_cord),
        "powers_on_evidence": int(powers_on_evidence),
        "photo_count": int(photo_count),
        "llm_confidence": round(llm_confidence, 4),
        "modular_score_bucket": int(modular_score_bucket),
        "est_parts_to_median_ratio": round(est_parts_to_median_ratio, 6),
        "est_repair_minutes": round(est_repair_minutes, 2),
    }


def prepare_stage3_dataframe(
    rows: pd.DataFrame | Sequence[Mapping[str, Any]],
    category_vocabularies: Mapping[str, Sequence[str]] | None = None,
) -> pd.DataFrame:
    """Normalizes Stage 3 features and enforces deterministic categorical dtypes."""
    if isinstance(rows, pd.DataFrame):
        records = rows.to_dict(orient="records")
    else:
        records = list(rows)

    transformed = [snapshot_to_stage3_features(rec) for rec in records]
    df = pd.DataFrame(transformed, columns=list(STAGE3_FEATURE_COLUMNS))

    vocab = category_vocabularies or DEFAULT_CATEGORY_VOCABULARIES
    for col in STAGE3_CATEGORICAL_COLUMNS:
        allowed = list(vocab.get(col, DEFAULT_CATEGORY_VOCABULARIES[col]))
        fallback = allowed[0]
        series = df[col].astype(str).where(df[col].isin(allowed), fallback)
        df[col] = pd.Categorical(series, categories=allowed)

    for col in STAGE3_NUMERIC_COLUMNS:
        df[col] = pd.to_numeric(df[col], errors="coerce").fillna(0.0).astype(float)

    return df
