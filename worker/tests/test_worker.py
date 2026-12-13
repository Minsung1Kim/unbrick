"""Unit tests for Phase 4 worker parity, Modal inference helpers, and ingest runner."""

from __future__ import annotations

from pathlib import Path
import sys
import types
from typing import Any

import pytest

REPO_ROOT = Path(__file__).resolve().parents[2]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from worker.economics import (  # noqa: E402
    DEFAULT_GUARDRAIL_SETTINGS,
    UnitEconomicsInput,
    compute_channel_fee,
    evaluate_unit_economics,
    map_user_settings_row,
)


def _import_modal_inference_with_stub():
    if "modal" not in sys.modules:
        class _DummyImage:
            def pip_install(self, *_a: Any, **_k: Any) -> "_DummyImage":
                return self

            def env(self, *_a: Any, **_k: Any) -> "_DummyImage":
                return self

            def add_local_dir(self, *_a: Any, **_k: Any) -> "_DummyImage":
                return self

            def add_local_file(self, *_a: Any, **_k: Any) -> "_DummyImage":
                return self

        class _DummyApp:
            def __init__(self, *_a: Any, **_k: Any) -> None:
                pass

            def cls(self, *_a: Any, **_k: Any):
                return lambda fn_or_cls: fn_or_cls

        fake_modal = types.SimpleNamespace(
            App=_DummyApp,
            Image=types.SimpleNamespace(debian_slim=lambda **_k: _DummyImage()),
            Secret=types.SimpleNamespace(from_name=lambda name: name),
            enter=lambda: (lambda fn: fn),
            fastapi_endpoint=lambda **_k: (lambda fn: fn),
        )
        sys.modules["modal"] = fake_modal

    import worker.modal_inference as modal_inf

    return modal_inf


def test_python_economics_parity_with_typescript_worked_examples() -> None:
    # Worked Example 1: ThinkPad T14 Gen 2 on eBay
    thinkpad = evaluate_unit_economics(
        UnitEconomicsInput(
            category="laptop",
            ask_price=68.0,
            inbound_shipping=14.0,
            est_parts_cost_total=42.0,
            est_repair_hours=1.25,
            working_median_price=320.0,
            predicted_exit_price=305.0,
            p_fix_calibrated=0.84,
            outbound_shipping_override=14.0,
            part_out_floor_est=120.3092,
            repair_tier="tier_1_modular",
        ),
        DEFAULT_GUARDRAIL_SETTINGS,
    )
    assert thinkpad.salvage_net_floor == 89.92
    assert thinkpad.est_channel_fee == 44.99
    assert thinkpad.net_payout_working == 246.01
    assert thinkpad.total_fix_cost == 124.0
    assert thinkpad.profit_if_fixed == 122.01
    assert thinkpad.profit_if_failed == -34.08
    assert thinkpad.expected_profit_ev == 97.03
    assert thinkpad.effective_hourly_ev == 77.63
    assert thinkpad.max_safe_bid == 72.0
    assert thinkpad.binding_constraint == "cost_ratio"
    assert thinkpad.passes_all_guardrails is True

    # Worked Example 2: ROG Strix RTX 3080 10GB on Jawa
    gpu_jawa = evaluate_unit_economics(
        UnitEconomicsInput(
            category="pc_gpu",
            ask_price=110.0,
            inbound_shipping=14.0,
            est_parts_cost_total=35.0,
            est_repair_hours=1.5,
            working_median_price=410.0,
            predicted_exit_price=395.0,
            p_fix_calibrated=0.76,
            outbound_shipping_override=15.0,
            part_out_floor_est=165.636,
            channel_override="jawa",
            repair_tier="tier_1_modular",
        ),
        DEFAULT_GUARDRAIL_SETTINGS,
    )
    assert gpu_jawa.est_channel_fee == 47.4
    assert gpu_jawa.net_payout_working == 332.6
    assert gpu_jawa.expected_profit_ev == 125.12
    assert gpu_jawa.effective_hourly_ev == 83.42
    assert gpu_jawa.max_safe_bid == 115.0
    assert gpu_jawa.binding_constraint == "cost_ratio"

    # local_cash & ebay_store_pc parity
    local_cash = evaluate_unit_economics(
        UnitEconomicsInput(
            category="laptop",
            ask_price=68.0,
            inbound_shipping=14.0,
            est_parts_cost_total=42.0,
            est_repair_hours=1.25,
            working_median_price=320.0,
            predicted_exit_price=305.0,
            p_fix_calibrated=0.84,
            outbound_shipping_override=14.0,
            channel_override="local_cash",
        ),
        DEFAULT_GUARDRAIL_SETTINGS,
    )
    assert local_cash.est_channel_fee == 0.0
    assert local_cash.est_outbound_shipping == 0.0
    assert local_cash.net_payout_working == 305.0

    assert compute_channel_fee(305.0, "ebay_store_pc", DEFAULT_GUARDRAIL_SETTINGS) == 24.5

    mapped = map_user_settings_row(
        {"user_id": "u-1", "max_buy_in_budget": "150.00", "enforce_salvage_floor": False},
        "u-1",
    )
    assert mapped.max_buy_in_budget == 150.0
    assert mapped.enforce_salvage_floor is False


def test_modal_auth_and_real_local_model_bundles() -> None:
    modal_inf = _import_modal_inference_with_stub()

    assert modal_inf.verify_unbrick_secret("secret-abc", "secret-abc") is True
    assert modal_inf.verify_unbrick_secret("secret-wrong", "secret-abc") is False
    assert modal_inf.verify_unbrick_secret(None, "secret-abc") is False
    assert modal_inf.verify_unbrick_secret("secret-abc", None) is False

    stage1_dir = REPO_ROOT / "models" / "distilbert_int8"
    stage3_dir = REPO_ROOT / "models" / "stage3"

    if (stage1_dir / "model_quantized.onnx").exists():
        session, tokenizer = modal_inf.load_stage1_bundle(stage1_dir)
        s1_out = modal_inf.score_stage1_items(
            [
                {
                    "category": "laptop",
                    "title": "Lenovo ThinkPad T14 Gen 2 cracked screen boots to BIOS",
                    "condition_desc": "For parts or not working",
                    "description": "Missing SSD, powers on cleanly.",
                },
                {
                    "category": "phone_tablet",
                    "title": "iPhone 13 Pro iCloud Locked Activation Lock for parts",
                    "condition_desc": "For parts or not working",
                    "description": "iCloud locked, activation lock enabled, no password.",
                },
            ],
            session=session,
            tokenizer=tokenizer,
            threshold=0.30,
        )
        assert s1_out["model_version"] == "distilbert_int8_v1"
        assert len(s1_out["predictions"]) == 2
        for pred in s1_out["predictions"]:
            assert abs(sum(pred["probs"].values()) - 1.0) < 1e-4
            assert pred["pass_stage1"] is (pred["pass_prob"] >= 0.30)
        assert s1_out["predictions"][0]["pass_prob"] > s1_out["predictions"][1]["pass_prob"]

    if (stage3_dir / "fix_prob_xgb.json").exists():
        booster, cal, p20, p50, p80 = modal_inf.load_stage3_bundle(stage3_dir)
        s3_out = modal_inf.score_stage3_rows(
            [
                {
                    "category": "laptop",
                    "source": "ebay",
                    "buying_format": "FIXED_PRICE",
                    "predicted_fault_code": "cracked_screen",
                    "repair_tier": "tier_1_modular",
                    "ask_price": 68,
                    "inbound_shipping": 14,
                    "working_median_price": 279.09,
                    "est_parts_cost_total": 42,
                    "est_repair_hours": 1.25,
                }
            ],
            xgb_booster=booster,
            calibrator=cal,
            lgb_p20=p20,
            lgb_p50=p50,
            lgb_p80=p80,
        )
        assert s3_out["model_version"] == "stage3_v1"
        pred = s3_out["predictions"][0]
        assert 0.0 <= pred["p_fix"] <= 1.0
        assert pred["exit_ratio_p20"] <= pred["exit_ratio_p50"] <= pred["exit_ratio_p80"]


def test_modal_fastapi_endpoint_request_injection_and_auth(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import typing
    from fastapi import FastAPI, Request
    from fastapi.testclient import TestClient

    modal_inf = _import_modal_inference_with_stub()
    cls_obj = modal_inf.UnbrickMLService
    user_cls = cls_obj._get_user_cls() if hasattr(cls_obj, "_get_user_cls") else cls_obj
    raw_infer = (
        user_cls.infer._get_raw_f()
        if hasattr(user_cls.infer, "_get_raw_f")
        else user_cls.infer
    )

    hints = typing.get_type_hints(raw_infer)
    assert hints["request"] is Request

    service = user_cls()
    stage1_dir = REPO_ROOT / "models" / "distilbert_int8"
    stage3_dir = REPO_ROOT / "models" / "stage3"

    if (stage1_dir / "model_quantized.onnx").exists():
        service.stage1_session, service.stage1_tokenizer = modal_inf.load_stage1_bundle(
            stage1_dir
        )
    else:
        service.stage1_session = None
        service.stage1_tokenizer = None
        monkeypatch.setattr(
            modal_inf,
            "score_stage1_items",
            lambda items, **_k: {
                "model_version": "distilbert_int8_v1",
                "threshold": 0.30,
                "predictions": [
                    {
                        "pass_prob": 0.85,
                        "predicted_label": "PASS_CANDIDATE",
                        "pass_stage1": True,
                        "probs": {"PASS_CANDIDATE": 0.85},
                    }
                    for _ in items
                ],
            },
        )

    if (stage3_dir / "fix_prob_xgb.json").exists():
        (
            service.xgb_booster,
            service.calibrator,
            service.lgb_p20,
            service.lgb_p50,
            service.lgb_p80,
        ) = modal_inf.load_stage3_bundle(stage3_dir)
    else:
        service.xgb_booster = None
        service.calibrator = {}
        service.lgb_p20 = None
        service.lgb_p50 = None
        service.lgb_p80 = None
        monkeypatch.setattr(
            modal_inf,
            "score_stage3_rows",
            lambda rows, **_k: {
                "model_version": "stage3_v1",
                "predictions": [
                    {
                        "p_fix": 0.8,
                        "p_fix_raw": 0.8,
                        "exit_ratio_p20": 0.85,
                        "exit_ratio_p50": 0.95,
                        "exit_ratio_p80": 1.05,
                    }
                    for _ in rows
                ],
            },
        )

    app = FastAPI()
    app.post("/")(raw_infer.__get__(service, user_cls))
    client = TestClient(app)

    monkeypatch.setenv("UNBRICK_API_SECRET", "test-unbrick-secret")

    # Bad / missing secret returns 401
    bad_resp = client.post("/", json={"mode": "stage1", "items": []})
    assert bad_resp.status_code == 401

    wrong_resp = client.post(
        "/",
        headers={"X-Unbrick-Secret": "wrong-secret"},
        json={"mode": "stage1", "items": []},
    )
    assert wrong_resp.status_code == 401

    # Valid secret hits stage1 cleanly (no 422 query param error)
    s1_resp = client.post(
        "/",
        headers={"X-Unbrick-Secret": "test-unbrick-secret"},
        json={
            "mode": "stage1",
            "threshold": 0.30,
            "items": [
                {
                    "category": "laptop",
                    "title": "Lenovo ThinkPad T14 Gen 2 cracked screen boots to BIOS",
                    "condition_desc": "For parts or not working",
                    "description": "Missing SSD, powers on cleanly.",
                }
            ],
        },
    )
    assert s1_resp.status_code == 200
    s1_json = s1_resp.json()
    assert s1_json["model_version"] == "distilbert_int8_v1"
    assert len(s1_json["predictions"]) == 1

    # Valid secret hits stage3 cleanly
    s3_resp = client.post(
        "/",
        headers={"X-Unbrick-Secret": "test-unbrick-secret"},
        json={
            "mode": "stage3",
            "rows": [
                {
                    "category": "laptop",
                    "source": "ebay",
                    "buying_format": "FIXED_PRICE",
                    "predicted_fault_code": "cracked_screen",
                    "repair_tier": "tier_1_modular",
                    "ask_price": 68,
                    "inbound_shipping": 14,
                    "working_median_price": 279.09,
                    "est_parts_cost_total": 42,
                    "est_repair_hours": 1.25,
                }
            ],
        },
    )
    assert s3_resp.status_code == 200
    s3_json = s3_resp.json()
    assert s3_json["model_version"] == "stage3_v1"
    pred = s3_json["predictions"][0]
    assert 0.0 <= pred["p_fix"] <= 1.0
    assert pred["exit_ratio_p20"] <= pred["exit_ratio_p50"] <= pred["exit_ratio_p80"]


class _FakeQueryResult:
    def __init__(self, data: Any) -> None:
        self.data = data


class _FakeTableQuery:
    def __init__(self, db: "_FakeSupabase", table_name: str) -> None:
        self.db = db
        self.table_name = table_name
        self.op = "select"
        self.payload: Any = None
        self.filters: dict[str, Any] = {}

    def select(self, *_a: Any, **_k: Any) -> "_FakeTableQuery":
        self.op = "select"
        return self

    def insert(self, payload: Any) -> "_FakeTableQuery":
        self.op = "insert"
        self.payload = payload
        return self

    def upsert(self, payload: Any, **_k: Any) -> "_FakeTableQuery":
        self.op = "upsert"
        self.payload = payload
        return self

    def update(self, payload: Any) -> "_FakeTableQuery":
        self.op = "update"
        self.payload = payload
        return self

    def delete(self) -> "_FakeTableQuery":
        self.op = "delete"
        return self

    def eq(self, col: str, val: Any) -> "_FakeTableQuery":
        self.filters[col] = val
        return self

    def gt(self, *_a: Any, **_k: Any) -> "_FakeTableQuery":
        return self

    def in_(self, *_a: Any, **_k: Any) -> "_FakeTableQuery":
        return self

    def order(self, *_a: Any, **_k: Any) -> "_FakeTableQuery":
        return self

    def limit(self, *_a: Any, **_k: Any) -> "_FakeTableQuery":
        return self

    def execute(self) -> _FakeQueryResult:
        self.db.ops.append((self.table_name, self.op, self.payload))
        if self.table_name == "profiles":
            return _FakeQueryResult([{"id": "op-1"}])
        if self.table_name == "watchlists" and self.op == "select":
            return _FakeQueryResult(
                [
                    {
                        "id": "wl-1",
                        "user_id": "op-1",
                        "source": "shopgoodwill",
                        "category": "laptop",
                        "query_text": "ThinkPad",
                        "external_category_id": "7",
                        "max_ask_price": 200.0,
                        "is_active": True,
                        "is_demo": False,
                    }
                ]
            )
        if self.table_name == "user_settings" and self.op == "select":
            return _FakeQueryResult([{"user_id": "op-1", "max_buy_in_budget": 200.0}])
        if self.table_name == "listings" and self.op == "select":
            return _FakeQueryResult([])
        if self.table_name == "listings" and self.op == "insert":
            return _FakeQueryResult([{"id": "listing-row-1"}])
        if self.table_name == "comp_cache" and self.op == "select":
            return _FakeQueryResult([])
        return _FakeQueryResult([])


class _FakeSupabase:
    def __init__(self) -> None:
        self.ops: list[tuple[str, str, Any]] = []

    def table(self, name: str) -> _FakeTableQuery:
        return _FakeTableQuery(self, name)


def test_ingest_runner_heartbeat_and_stage1_stage2_gating(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import worker.ingest_runner as runner

    runner.reset_worker_state()
    fake_db = _FakeSupabase()

    # Heartbeat check
    runner.run_heartbeat(supabase=fake_db)
    assert fake_db.ops[0][0] == "profiles"
    assert fake_db.ops[0][1] == "select"

    fake_db.ops.clear()

    # Mock watchlist polling (1 junk item rejected by Stage 1, 1 Tier-2 item rejected by Stage 2)
    monkeypatch.setattr(
        runner,
        "_poll_shopgoodwill_watchlist",
        lambda _http, _rule: [
            {
                "source": "shopgoodwill",
                "watchlist_id": "wl-1",
                "external_id": "sgw-1",
                "source_url": "https://shopgoodwill.com/item/1",
                "category": "laptop",
                "title": "Empty Box Only",
                "condition_label": "Parts",
                "buying_format": "AUCTION",
                "ask_price": 20.0,
                "inbound_shipping": 10.0,
                "bid_count": 1,
                "ends_at": None,
                "seller_username": "sgw",
                "seller_feedback_score": None,
                "seller_feedback_pct": None,
                "image_urls": [],
                "short_description": "Box only",
                "description_text": "",
                "returns_accepted": False,
            },
            {
                "source": "shopgoodwill",
                "watchlist_id": "wl-1",
                "external_id": "sgw-2",
                "source_url": "https://shopgoodwill.com/item/2",
                "category": "pc_gpu",
                "title": "RTX 3070 Code 43 Green Lines",
                "condition_label": "Parts",
                "buying_format": "AUCTION",
                "ask_price": 120.0,
                "inbound_shipping": 14.0,
                "bid_count": 2,
                "ends_at": None,
                "seller_username": "sgw",
                "seller_feedback_score": None,
                "seller_feedback_pct": None,
                "image_urls": [],
                "short_description": "Code 43",
                "description_text": "",
                "returns_accepted": False,
            },
        ],
    )
    monkeypatch.setattr(runner, "_get_ebay_token", lambda _http: None)
    monkeypatch.setattr(runner, "_hydrate_pass2_detail", lambda *_a: None)
    monkeypatch.setattr(
        runner,
        "_call_modal",
        lambda _http, payload: {
            "model_version": "distilbert_int8_v1",
            "threshold": 0.3,
            "predictions": [
                {"predicted_label": "JUNK_ACCESSORY", "pass_prob": 0.05, "pass_stage1": False},
                {"predicted_label": "PASS_CANDIDATE", "pass_prob": 0.82, "pass_stage1": True},
            ],
        }
        if payload["mode"] == "stage1"
        else None,
    )
    monkeypatch.setattr(
        runner,
        "_triage_with_gemini",
        lambda _http, _cand: runner.Stage2DiagnosisModel(
            schema_version="v1.0",
            category="pc_gpu",
            normalized_model="EVGA RTX 3070 FTW3",
            normalized_sku_key="pc_gpu::evga_rtx_3070_ftw3",
            predicted_fault_code="gpu_artifact_code43",
            fault_summary="Code 43 VRAM fault",
            repair_tier="tier_2_board_level",
            hard_disqualifiers=[],
            visual_red_flags=runner.VisualRedFlags(
                missing_screws=False,
                pry_marks=False,
                liquid_damage=False,
                crushed_frame=False,
                prior_repair_attempt=False,
            ),
            has_power_cord=False,
            powers_on_evidence=True,
            est_parts_needed=[],
            est_repair_hours=3.0,
            ifixit_search_query="EVGA RTX 3070",
            seller_questions=[],
            confidence=0.9,
        ),
    )

    ifixit_calls = []
    comp_calls = []
    monkeypatch.setattr(
        runner,
        "_get_or_fetch_ifixit_guide_id",
        lambda *_a: ifixit_calls.append(1) or 999,
    )
    monkeypatch.setattr(
        runner,
        "_get_or_fetch_comp_row",
        lambda *_a: (comp_calls.append(1), (None, 0))[1],
    )

    summary = runner.run_ingestion(
        max_stage2=15,
        max_soldcomps_calls=5,
        supabase=fake_db,  # type: ignore[arg-type]
    )

    assert summary["new_candidates"] == 2
    assert summary["stage1_rejected"] == 1
    assert summary["stage2_processed"] == 1
    assert summary["soldcomps_calls_used"] == 0
    assert len(ifixit_calls) == 0
    assert len(comp_calls) == 0
