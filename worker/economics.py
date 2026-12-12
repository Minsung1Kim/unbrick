"""Exact Python parity port of `src/lib/economics/engine.ts`."""

from __future__ import annotations

from dataclasses import dataclass, field
import math
from typing import Any, Mapping, Sequence

EPSILON = 1e-9
DEFAULT_SALVAGE_GROSS_RATIO = 0.35
DEFAULT_SALVAGE_PARCEL_COUNT = 2
MIN_REPAIR_HOURS = 0.25

CATEGORY_SHIPPING_DEFAULTS: dict[str, dict[str, float]] = {
    "phone_tablet": {"outbound": 8.0, "salvage": 6.0},
    "pc_gpu": {"outbound": 14.0, "salvage": 10.0},
    "camera": {"outbound": 14.0, "salvage": 10.0},
    "audio": {"outbound": 14.0, "salvage": 10.0},
    "laptop": {"outbound": 15.0, "salvage": 12.0},
    "console": {"outbound": 15.0, "salvage": 12.0},
}


@dataclass
class GuardrailSettings:
    user_id: str = "00000000-0000-0000-0000-000000000001"
    max_buy_in_budget: float = 200.0
    category_budget_overrides: dict[str, float] = field(default_factory=dict)
    max_total_cost_ratio: float = 0.40
    min_expected_profit_ev: float = 45.0
    enforce_salvage_floor: bool = True
    target_exit_channel: str = "ebay"
    ebay_fvf_rate: float = 0.136
    ebay_per_order_fee: float = 0.40
    jawa_fee_rate: float = 0.12
    swappa_seller_fee_rate: float = 0.03
    swappa_pp_rate: float = 0.0349
    swappa_pp_fixed: float = 0.49
    est_buyer_sales_tax_rate: float = 0.075
    min_hourly_rate_target: float = 35.0
    zip_code: str = "90620"


DEFAULT_GUARDRAIL_SETTINGS = GuardrailSettings()


@dataclass
class UnitEconomicsInput:
    category: str
    ask_price: float
    inbound_shipping: float
    est_parts_cost_total: float
    est_repair_hours: float
    working_median_price: float
    predicted_exit_price: float
    p_fix_calibrated: float
    part_out_floor_est: float | None = None
    outbound_shipping_override: float | None = None
    salvage_outbound_shipping_override: float | None = None
    salvage_parcel_count: int = DEFAULT_SALVAGE_PARCEL_COUNT
    channel_override: str | None = None
    hard_disqualifiers: Sequence[str] = field(default_factory=list)
    repair_tier: str | None = None


@dataclass
class UnitEconomicsResult:
    target_channel: str
    total_acquisition_cost: float
    total_fix_cost: float
    cost_to_median_ratio: float
    est_channel_fee: float
    est_outbound_shipping: float
    net_payout_working: float
    salvage_gross_est: float
    salvage_outbound_shipping: float
    salvage_net_floor: float
    profit_if_fixed: float
    profit_if_failed: float
    expected_profit_ev: float
    effective_hourly_ev: float
    max_safe_bid: float
    binding_constraint: str
    bid_constraints: dict[str, float]
    passes_all_guardrails: bool
    failed_guardrails: list[str]


def round2(value: float) -> float:
    if not math.isfinite(value):
        return value
    rounded = math.floor(abs(value) * 100.0 + 0.5 + 1e-12) / 100.0
    if rounded == 0.0:
        return 0.0
    return -rounded if value < 0 else rounded


def _clamp(value: float, lo: float, hi: float) -> float:
    return min(max(value, lo), hi)


def _compute_raw_channel_fee(
    predicted_exit_price: float,
    channel: str,
    settings: GuardrailSettings,
) -> float:
    if predicted_exit_price <= 0:
        return 0.0
    tax_mult = 1.0 + settings.est_buyer_sales_tax_rate

    if channel == "ebay":
        fvf = settings.ebay_fvf_rate * predicted_exit_price * tax_mult
        return fvf + settings.ebay_per_order_fee if predicted_exit_price > 10 else fvf

    if channel == "ebay_store_pc":
        base_fee = 0.0735 * min(predicted_exit_price, 2500.0) * tax_mult
        above_cap = (
            0.0235 * (predicted_exit_price - 2500.0) * tax_mult
            if predicted_exit_price > 2500.0
            else 0.0
        )
        per_order = settings.ebay_per_order_fee if predicted_exit_price > 10 else 0.0
        return base_fee + above_cap + per_order

    if channel == "jawa":
        return settings.jawa_fee_rate * predicted_exit_price

    if channel == "swappa":
        seller_fee = settings.swappa_seller_fee_rate * predicted_exit_price
        pp_fee = (
            settings.swappa_pp_rate * (1.03 * predicted_exit_price * tax_mult)
            + settings.swappa_pp_fixed
        )
        return seller_fee + pp_fee

    if channel == "local_cash":
        return 0.0

    raise ValueError(f"Unsupported exit channel: {channel}")


def compute_channel_fee(
    predicted_exit_price: float,
    channel: str,
    settings: GuardrailSettings = DEFAULT_GUARDRAIL_SETTINGS,
) -> float:
    return round2(_compute_raw_channel_fee(predicted_exit_price, channel, settings))


def evaluate_unit_economics(
    inp: UnitEconomicsInput,
    settings: GuardrailSettings = DEFAULT_GUARDRAIL_SETTINGS,
) -> UnitEconomicsResult:
    target_channel = inp.channel_override or settings.target_exit_channel
    p_fix = _clamp(inp.p_fix_calibrated, 0.0, 1.0)
    repair_hours = max(MIN_REPAIR_HOURS, inp.est_repair_hours)
    cat_shipping = CATEGORY_SHIPPING_DEFAULTS[inp.category]

    est_outbound_shipping = (
        0.0
        if target_channel == "local_cash"
        else (
            inp.outbound_shipping_override
            if inp.outbound_shipping_override is not None
            else cat_shipping["outbound"]
        )
    )
    salvage_outbound_shipping = (
        inp.salvage_outbound_shipping_override
        if inp.salvage_outbound_shipping_override is not None
        else cat_shipping["salvage"]
    )
    salvage_parcel_count = max(0, int(inp.salvage_parcel_count))

    salvage_gross_est = (
        float(inp.part_out_floor_est)
        if inp.part_out_floor_est is not None
        else DEFAULT_SALVAGE_GROSS_RATIO * inp.working_median_price
    )

    total_acquisition_cost = inp.ask_price + inp.inbound_shipping
    total_fix_cost = total_acquisition_cost + inp.est_parts_cost_total
    cost_to_median_ratio = (
        total_fix_cost / inp.working_median_price
        if inp.working_median_price > 0
        else math.inf
    )

    raw_channel_fee = _compute_raw_channel_fee(
        inp.predicted_exit_price, target_channel, settings
    )
    net_payout_working = (
        inp.predicted_exit_price - raw_channel_fee - est_outbound_shipping
    )

    salvage_channel_fee = (
        0.136 * salvage_gross_est * (1.0 + settings.est_buyer_sales_tax_rate)
        + 0.40 * salvage_parcel_count
        if salvage_gross_est > 0
        else 0.0
    )
    salvage_net_floor = (
        salvage_gross_est - salvage_channel_fee - salvage_outbound_shipping
    )

    profit_if_fixed = net_payout_working - total_fix_cost
    profit_if_failed = salvage_net_floor - total_fix_cost
    expected_profit_ev = p_fix * profit_if_fixed + (1.0 - p_fix) * profit_if_failed
    effective_hourly_ev = expected_profit_ev / repair_hours

    effective_buy_in_cap = settings.category_budget_overrides.get(
        inp.category, settings.max_buy_in_budget
    )
    b_budget = effective_buy_in_cap - inp.inbound_shipping
    b_ratio = (
        settings.max_total_cost_ratio * inp.working_median_price
        - inp.inbound_shipping
        - inp.est_parts_cost_total
    )
    b_salvage = (
        salvage_net_floor - inp.inbound_shipping
        if settings.enforce_salvage_floor
        else math.inf
    )
    b_ev = (
        p_fix * net_payout_working
        + (1.0 - p_fix) * salvage_net_floor
        - inp.est_parts_cost_total
        - inp.inbound_shipping
        - settings.min_expected_profit_ev
    )

    constraints = [
        ("budget", b_budget),
        ("cost_ratio", b_ratio),
        ("salvage_floor", b_salvage),
        ("min_ev", b_ev),
    ]
    binding_key, binding_val = min(constraints, key=lambda pair: pair[1])

    failed_guardrails: list[str] = []
    if len(inp.hard_disqualifiers) > 0:
        failed_guardrails.append("hard_disqualifier")
    if inp.repair_tier == "unfixable":
        failed_guardrails.append("unfixable_tier")
    if inp.ask_price > b_budget + EPSILON:
        failed_guardrails.append("max_buy_in_budget")
    if cost_to_median_ratio > settings.max_total_cost_ratio + EPSILON:
        failed_guardrails.append("max_total_cost_ratio")
    if (
        settings.enforce_salvage_floor
        and salvage_net_floor + EPSILON < total_acquisition_cost
    ):
        failed_guardrails.append("salvage_floor")
    if expected_profit_ev + EPSILON < settings.min_expected_profit_ev:
        failed_guardrails.append("min_expected_profit_ev")
    if effective_hourly_ev + EPSILON < settings.min_hourly_rate_target:
        failed_guardrails.append("min_hourly_rate_target")

    return UnitEconomicsResult(
        target_channel=target_channel,
        total_acquisition_cost=round2(total_acquisition_cost),
        total_fix_cost=round2(total_fix_cost),
        cost_to_median_ratio=cost_to_median_ratio,
        est_channel_fee=round2(raw_channel_fee),
        est_outbound_shipping=round2(est_outbound_shipping),
        net_payout_working=round2(net_payout_working),
        salvage_gross_est=round2(salvage_gross_est),
        salvage_outbound_shipping=round2(salvage_outbound_shipping),
        salvage_net_floor=round2(salvage_net_floor),
        profit_if_fixed=round2(profit_if_fixed),
        profit_if_failed=round2(profit_if_failed),
        expected_profit_ev=round2(expected_profit_ev),
        effective_hourly_ev=round2(effective_hourly_ev),
        max_safe_bid=round2(binding_val),
        binding_constraint=binding_key,
        bid_constraints={
            "budget": round2(b_budget),
            "cost_ratio": round2(b_ratio),
            "salvage_floor": round2(b_salvage),
            "min_ev": round2(b_ev),
        },
        passes_all_guardrails=len(failed_guardrails) == 0,
        failed_guardrails=failed_guardrails,
    )


def map_user_settings_row(
    row: Mapping[str, Any] | None, fallback_user_id: str
) -> GuardrailSettings:
    if not row:
        return GuardrailSettings(user_id=fallback_user_id)

    raw_overrides = row.get("category_budget_overrides")
    overrides: dict[str, float] = {}
    if isinstance(raw_overrides, Mapping):
        for k, v in raw_overrides.items():
            try:
                num = float(v)
                if math.isfinite(num) and num >= 0:
                    overrides[str(k)] = num
            except (TypeError, ValueError):
                continue

    return GuardrailSettings(
        user_id=str(row.get("user_id") or fallback_user_id),
        max_buy_in_budget=float(row.get("max_buy_in_budget") or 200.0),
        category_budget_overrides=overrides,
        max_total_cost_ratio=float(row.get("max_total_cost_ratio") or 0.40),
        min_expected_profit_ev=float(row.get("min_expected_profit_ev") or 45.0),
        enforce_salvage_floor=bool(
            True
            if row.get("enforce_salvage_floor") is None
            else row.get("enforce_salvage_floor")
        ),
        target_exit_channel=str(row.get("target_exit_channel") or "ebay"),
        ebay_fvf_rate=float(row.get("ebay_fvf_rate") or 0.136),
        ebay_per_order_fee=float(row.get("ebay_per_order_fee") or 0.40),
        jawa_fee_rate=float(row.get("jawa_fee_rate") or 0.12),
        swappa_seller_fee_rate=float(row.get("swappa_seller_fee_rate") or 0.03),
        swappa_pp_rate=float(row.get("swappa_pp_rate") or 0.0349),
        swappa_pp_fixed=float(row.get("swappa_pp_fixed") or 0.49),
        est_buyer_sales_tax_rate=float(row.get("est_buyer_sales_tax_rate") or 0.075),
        min_hourly_rate_target=float(row.get("min_hourly_rate_target") or 35.0),
        zip_code=str(row.get("zip_code") or "90620"),
    )
