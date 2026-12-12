"""Unit tests for Unbrick Phase 3B ML pipeline (synthetic/mocked, zero network/GPU)."""

from __future__ import annotations

import builtins
import json
from pathlib import Path
import random
import sys

import numpy as np
import pandas as pd
import pytest

REPO_ROOT = Path(__file__).resolve().parents[2]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

import ml.collect_seed as collect_seed  # noqa: E402
from ml.features import (  # noqa: E402
    STAGE1_LABELS,
    STAGE3_FEATURE_COLUMNS,
    format_stage1_text,
    snapshot_to_stage3_features,
)
from ml.train_stage1_distilbert import (  # noqa: E402
    evaluate_stage1_predictions,
    export_and_quantize_onnx,
    sweep_pass_threshold,
)
from ml.train_stage3_tabular import (  # noqa: E402
    predict_stage3_without_sklearn,
    train_stage3_models,
)


def test_stage1_text_formatting_and_silver_labeling() -> None:
    long_desc = "A" * 300
    formatted = format_stage1_text(
        category="laptop",
        title="  ThinkPad T14 Gen 2  ",
        condition_desc="For parts or not working",
        description=long_desc,
    )
    assert formatted.startswith("[CAT] laptop [TITLE] ThinkPad T14 Gen 2 [COND] For parts or not working [DESC] ")
    desc_part = formatted.split("[DESC] ", 1)[1]
    assert len(desc_part) == 256

    cases = [
        ({"title": "MacBook Pro 14 Empty Box Only", "description": ""}, "JUNK_ACCESSORY"),
        ({"title": "ThinkPad T14 parts lot of 5 bezels", "description": ""}, "JUNK_ACCESSORY"),
        ({"title": "iPhone 13 iCloud Locked for parts", "description": ""}, "HARD_LOCK_OR_LIQUID"),
        ({"title": "MacBook M1 MDM enrolled BIOS password", "description": ""}, "HARD_LOCK_OR_LIQUID"),
        ({"title": "Sony camera liquid spill corrosion", "description": ""}, "HARD_LOCK_OR_LIQUID"),
        ({"title": "EVGA RTX 3070 Error Code 43 green lines", "description": ""}, "TIER2_BOARD_TRAP"),
        ({"title": "PS5 HDMI ripped pad on PCB", "description": ""}, "TIER2_BOARD_TRAP"),
        ({"title": "Ryzen CPU bent pins", "description": ""}, "TIER2_BOARD_TRAP"),
        ({"title": "Lenovo ThinkPad T14 Gen 2 cracked screen", "description": "boots to BIOS"}, "PASS_CANDIDATE"),
        ({"title": "ThinkPad X1 Carbon dead battery", "description": ""}, "PASS_CANDIDATE"),
    ]
    for row, expected_label in cases:
        label, _source = collect_seed.silver_label_listing(row)
        assert label == expected_label


def test_zero_ifixit_leakage_across_features_and_datasets(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    # Verify feature contract contains zero iFixit columns/strings
    assert all("ifixit" not in col.lower() for col in STAGE3_FEATURE_COLUMNS)
    assert all("ifixit" not in lbl.lower() for lbl in STAGE1_LABELS)

    snap = snapshot_to_stage3_features(
        {
            "category": "laptop",
            "normalized_sku_key": "laptop::lenovo_thinkpad_t14_gen2",
            "ask_price": 68,
            "inbound_shipping": 14,
            "working_median_price": 320,
            "predicted_fault_code": "cracked_screen",
            "repair_tier": "tier_1_modular",
            "est_parts_cost_total": 42,
            "est_repair_hours": 1.25,
            "ifixit_guide_id": 145678,
        }
    )
    assert all("ifixit" not in k.lower() for k in snap.keys())

    # Redirect data paths to tmp_path and verify generated Stage 1 + Stage 3 datasets
    monkeypatch.setattr(collect_seed, "DATA_DIR", tmp_path)
    monkeypatch.setattr(collect_seed, "RAW_LISTINGS_PATH", tmp_path / "raw_listings.jsonl")
    monkeypatch.setattr(collect_seed, "GOLD_AUDIT_CSV_PATH", tmp_path / "gold_audit_sample.csv")
    monkeypatch.setattr(collect_seed, "STAGE1_TRAIN_PATH", tmp_path / "stage1_train.jsonl")
    monkeypatch.setattr(collect_seed, "STAGE1_VAL_PATH", tmp_path / "stage1_val.jsonl")
    monkeypatch.setattr(collect_seed, "STAGE1_GOLD_TEST_PATH", tmp_path / "stage1_gold_test.jsonl")
    monkeypatch.setattr(collect_seed, "SOLDCOMPS_COHORTS_PATH", tmp_path / "soldcomps_cohorts.jsonl")
    monkeypatch.setattr(collect_seed, "STAGE3_FIX_TRAIN_PATH", tmp_path / "stage3_fix_train.csv")
    monkeypatch.setattr(collect_seed, "STAGE3_EXIT_TRAIN_PATH", tmp_path / "stage3_exit_train.csv")
    monkeypatch.setattr(collect_seed, "_fetch_realized_supabase_rows", lambda: [])

    synthetic_raw = [
        {
            "source": "ebay",
            "external_id": f"id-{i}",
            "category": "laptop" if i % 2 == 0 else "pc_gpu",
            "title": "ThinkPad T14 cracked screen" if i % 3 != 0 else "Empty box only",
            "condition_label": "For parts or not working",
            "description": "Boots cleanly to BIOS",
        }
        for i in range(24)
    ]
    collect_seed._write_jsonl(tmp_path / "raw_listings.jsonl", synthetic_raw)
    collect_seed.run_silver_label(use_gemini=False)
    fix_path, exit_path = collect_seed.run_build_stage3_seed(target_fix_rows=60)

    for file_path in (
        tmp_path / "stage1_train.jsonl",
        tmp_path / "stage1_val.jsonl",
        tmp_path / "stage1_gold_test.jsonl",
        tmp_path / "gold_audit_sample.csv",
        fix_path,
        exit_path,
    ):
        assert file_path.exists()
        assert "ifixit" not in file_path.read_text(encoding="utf-8").lower()


def test_stage3_training_and_sklearn_free_inference(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    rng = random.Random(123)
    np_rng = np.random.default_rng(123)

    categories = ["laptop", "pc_gpu", "console", "phone_tablet", "camera", "audio"]
    faults = [
        "cracked_screen",
        "dead_battery",
        "cooling_fan_thermal",
        "untested_no_charger",
        "gpu_artifact_code43",
        "no_power_board_short",
    ]

    fix_rows = []
    exit_rows = []
    for i in range(120):
        cat = categories[i % len(categories)]
        fault = faults[i % len(faults)]
        tier = (
            "tier_2_board_level"
            if fault in {"gpu_artifact_code43", "no_power_board_short"}
            else "tier_1_modular"
        )
        median = 320.0 if cat == "laptop" else 400.0
        feat = snapshot_to_stage3_features(
            {
                "category": cat,
                "source": "ebay",
                "buying_format": "FIXED_PRICE",
                "predicted_fault_code": fault,
                "repair_tier": tier,
                "ask_price": round(median * rng.uniform(0.18, 0.40), 2),
                "inbound_shipping": 14.0,
                "working_median_price": median,
                "working_p25_price": median * 0.9,
                "working_p75_price": median * 1.1,
                "seller_feedback_score": 450 if i % 2 == 0 else 40,
                "seller_feedback_pct": 99.1,
                "returns_accepted": i % 4 == 0,
                "visual_red_flags": {
                    "missing_screws": i % 5 == 0,
                    "pry_marks": i % 7 == 0,
                    "liquid_damage": False,
                    "prior_repair_attempt": i % 9 == 0,
                },
                "has_power_cord": i % 3 != 0,
                "powers_on_evidence": tier == "tier_1_modular",
                "photo_count": 4,
                "llm_confidence": 0.9,
                "est_parts_cost_total": 40.0,
                "est_repair_hours": 1.25,
            }
        )
        p_true = 0.85 if tier == "tier_1_modular" else 0.15
        y_fixed = int(rng.random() < p_true)
        fix_rows.append({**feat, "y_fixed": y_fixed, "sample_weight": 1.0})

        y_ratio = float(np.clip(np_rng.normal(0.95, 0.06), 0.75, 1.15))
        exit_rows.append({**feat, "y_ratio": round(y_ratio, 4), "sample_weight": 1.0})

    fix_csv = tmp_path / "stage3_fix_train.csv"
    exit_csv = tmp_path / "stage3_exit_train.csv"
    models_dir = tmp_path / "models_stage3"
    reports_dir = tmp_path / "reports"

    pd.DataFrame(fix_rows, columns=[*STAGE3_FEATURE_COLUMNS, "y_fixed", "sample_weight"]).to_csv(
        fix_csv, index=False
    )
    pd.DataFrame(exit_rows, columns=[*STAGE3_FEATURE_COLUMNS, "y_ratio", "sample_weight"]).to_csv(
        exit_csv, index=False
    )

    report = train_stage3_models(
        fix_csv_path=fix_csv,
        exit_csv_path=exit_csv,
        models_dir=models_dir,
        reports_dir=reports_dir,
    )

    assert (models_dir / "fix_prob_xgb.json").exists()
    assert (models_dir / "platt_calibrator.json").exists()
    assert (models_dir / "exit_ratio_p20.txt").exists()
    assert (models_dir / "exit_ratio_p50.txt").exists()
    assert (models_dir / "exit_ratio_p80.txt").exists()
    assert (reports_dir / "stage3_eval.json").exists()

    cal_json = json.loads((models_dir / "platt_calibrator.json").read_text(encoding="utf-8"))
    assert isinstance(cal_json["used_platt"], bool)
    assert isinstance(cal_json["coef"], float)
    assert isinstance(cal_json["intercept"], float)

    assert 0.0 <= report["fix_prob"]["raw_brier"] <= 1.0
    assert 0.0 <= report["fix_prob"]["platt_brier"] <= 1.0
    assert 0.0 <= report["fix_prob"]["platt_ece_10bin"] <= 1.0
    assert 0.0 <= report["exit_ratio"]["coverage_p20_p80"] <= 1.0

    # Prove Modal-style inference runs with scikit-learn blocked from import
    real_import = builtins.__import__

    def no_sklearn_import(name: str, *args: object, **kwargs: object):
        if name == "sklearn" or name.startswith("sklearn."):
            raise ImportError("scikit-learn is unavailable in Modal slim image")
        return real_import(name, *args, **kwargs)

    monkeypatch.setattr(builtins, "__import__", no_sklearn_import)

    sample_inputs = [
        {
            "category": "laptop",
            "source": "ebay",
            "buying_format": "FIXED_PRICE",
            "predicted_fault_code": "cracked_screen",
            "repair_tier": "tier_1_modular",
            "ask_price": 68,
            "inbound_shipping": 14,
            "working_median_price": 320,
            "est_parts_cost_total": 42,
            "est_repair_hours": 1.25,
        },
        {
            "category": "pc_gpu",
            "source": "ebay",
            "buying_format": "FIXED_PRICE",
            "predicted_fault_code": "gpu_artifact_code43",
            "repair_tier": "tier_2_board_level",
            "ask_price": 120,
            "inbound_shipping": 14,
            "working_median_price": 290,
            "est_parts_cost_total": 80,
            "est_repair_hours": 3.0,
        },
    ]

    preds = predict_stage3_without_sklearn(sample_inputs, models_dir=models_dir)
    assert preds["p_fix"].shape == (2,)
    assert np.all((preds["p_fix"] >= 0.0) & (preds["p_fix"] <= 1.0))
    assert np.all(preds["exit_ratio_p20"] <= preds["exit_ratio_p50"] + 1e-9)
    assert np.all(preds["exit_ratio_p50"] <= preds["exit_ratio_p80"] + 1e-9)


def test_stage1_threshold_sweep_and_metrics() -> None:
    y_true = np.array([0, 0, 0, 1, 1, 2, 3, 0, 1, 2])
    probs = np.array(
        [
            [0.85, 0.05, 0.05, 0.05],
            [0.72, 0.10, 0.10, 0.08],
            [0.45, 0.25, 0.15, 0.15],
            [0.10, 0.80, 0.05, 0.05],
            [0.15, 0.70, 0.10, 0.05],
            [0.10, 0.10, 0.75, 0.05],
            [0.05, 0.05, 0.10, 0.80],
            [0.90, 0.04, 0.03, 0.03],
            [0.20, 0.65, 0.10, 0.05],
            [0.12, 0.10, 0.70, 0.08],
        ]
    )
    y_bin = (y_true == 0).astype(int)
    sweep = sweep_pass_threshold(y_bin, probs[:, 0], min_recall_goal=0.95)
    assert 0.0 <= sweep["tuned_threshold"] <= 1.0

    metrics = evaluate_stage1_predictions(y_true, probs, sweep["tuned_threshold"])
    assert metrics["pass_recall_at_tuned"] >= 0.95
    assert metrics["roc_auc"] > 0.9


def test_soldcomps_cohort_mirror_parity() -> None:
    items = [
        {"title": f"ThinkPad T14 Working #{i}", "soldPrice": p, "shippingPrice": 0, "bestOfferAccepted": False}
        for i, p in enumerate([100, 280, 300, 310, 320, 320, 330, 340, 360, 950])
    ] + [
        {"title": "ThinkPad T14 FOR PARTS", "soldPrice": 40, "shippingPrice": 10, "bestOfferAccepted": False},
        {"title": "ThinkPad T14 Mint", "soldPrice": 800, "shippingPrice": 0, "bestOfferAccepted": True},
    ]
    stats = collect_seed.filter_and_aggregate_sold_comps(items)
    assert stats["dropped_junk_count"] == 1
    assert stats["non_boa_count"] == 10
    assert stats["used_boa_fallback"] is False
    assert stats["sample_size"] == 8
    assert stats["working_median_price"] == 320.0


def test_stage1_no_optimum_and_mocked_onnx_export(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    train_script_text = (REPO_ROOT / "ml" / "train_stage1_distilbert.py").read_text(
        encoding="utf-8"
    )
    train_reqs_text = (REPO_ROOT / "ml" / "requirements-train.txt").read_text(
        encoding="utf-8"
    )
    assert "optimum" not in train_script_text.lower()
    assert "optimum" not in train_reqs_text.lower()
    assert "onnx>=1.16.0" in train_reqs_text

    recorded_onnx_calls: list[dict[str, object]] = []
    recorded_quant_calls: list[dict[str, object]] = []

    class _FakeNoGrad:
        def __enter__(self) -> None:
            return None

        def __exit__(self, *args: object) -> None:
            return None

    class _FakeModule:
        def __init__(self, *_args: object, **_kwargs: object) -> None:
            pass

        def eval(self) -> "_FakeModule":
            return self

        def to(self, _device: str) -> "_FakeModule":
            return self

    def _fake_export(
        model: object,
        args: tuple[object, ...],
        f: str,
        dynamo: bool = True,
        **kwargs: object,
    ) -> None:
        recorded_onnx_calls.append(
            {"model": model, "args_len": len(args), "f": f, "dynamo": dynamo, **kwargs}
        )
        Path(f).write_bytes(b"fake-fp32-onnx")

    class _FakeQuantType:
        QInt8 = "QInt8"

    def _fake_quantize_dynamic(
        model_input: str, model_output: str, weight_type: object
    ) -> None:
        recorded_quant_calls.append(
            {
                "model_input": model_input,
                "model_output": model_output,
                "weight_type": weight_type,
            }
        )
        Path(model_output).write_bytes(b"fake-int8-onnx")

    import types

    fake_torch_nn = types.SimpleNamespace(Module=_FakeModule)
    fake_torch_onnx = types.SimpleNamespace(export=_fake_export)
    fake_torch = types.SimpleNamespace(
        nn=fake_torch_nn,
        onnx=fake_torch_onnx,
        long="int64",
        ones=lambda shape, dtype=None: ("ones", shape, dtype),
        no_grad=lambda: _FakeNoGrad(),
    )
    fake_ort_quant = types.SimpleNamespace(
        QuantType=_FakeQuantType,
        quantize_dynamic=_fake_quantize_dynamic,
    )

    monkeypatch.setitem(sys.modules, "torch", fake_torch)
    monkeypatch.setitem(sys.modules, "torch.nn", fake_torch_nn)
    monkeypatch.setitem(sys.modules, "torch.onnx", fake_torch_onnx)
    monkeypatch.setitem(sys.modules, "onnxruntime.quantization", fake_ort_quant)

    export_dir = tmp_path / "distilbert_int8"
    fp32_path = tmp_path / "fp32" / "model_fp32.onnx"
    quant_path = export_and_quantize_onnx(
        model=_FakeModule(),
        export_dir=export_dir,
        fp32_onnx_path=fp32_path,
        max_length=128,
    )

    assert quant_path == export_dir / "model_quantized.onnx"
    assert quant_path.exists()
    assert len(recorded_onnx_calls) == 1
    assert recorded_onnx_calls[0]["input_names"] == ["input_ids", "attention_mask"]
    assert recorded_onnx_calls[0]["output_names"] == ["logits"]
    assert recorded_onnx_calls[0]["opset_version"] == 17
    assert recorded_onnx_calls[0]["dynamo"] is False
    assert recorded_onnx_calls[0]["dynamic_axes"] == {
        "input_ids": {0: "batch", 1: "seq"},
        "attention_mask": {0: "batch", 1: "seq"},
        "logits": {0: "batch"},
    }
    assert recorded_quant_calls == [
        {
            "model_input": str(fp32_path),
            "model_output": str(quant_path),
            "weight_type": "QInt8",
        }
    ]


def test_stage1_real_torch_onnx_export_if_installed(tmp_path: Path) -> None:
    torch = pytest.importorskip("torch")
    pytest.importorskip("onnxruntime")

    class _DummyClassifier(torch.nn.Module):
        def __init__(self) -> None:
            super().__init__()
            self.emb = torch.nn.Embedding(32, 8)
            self.head = torch.nn.Linear(8, 4)

        def forward(
            self, input_ids: object, attention_mask: object
        ) -> object:
            x = self.emb(input_ids) * attention_mask.unsqueeze(-1).float()
            return self.head(x.mean(dim=1))

    export_dir = tmp_path / "real_int8"
    fp32_path = tmp_path / "real_fp32" / "model_fp32.onnx"
    quant_path = export_and_quantize_onnx(
        model=_DummyClassifier(),
        export_dir=export_dir,
        fp32_onnx_path=fp32_path,
        max_length=16,
    )
    assert quant_path.exists()
    assert quant_path.stat().st_size > 0
