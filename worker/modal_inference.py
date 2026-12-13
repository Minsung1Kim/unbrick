"""Modal Starter FastAPI microservice for Stage 1 ONNX and Stage 3 tabular inference."""

from __future__ import annotations

import hmac
import json
import os
from pathlib import Path
import sys
from typing import Any, Mapping, Sequence

try:
    from fastapi import Request
except ImportError:  # pragma: no cover - local fallback when fastapi isn't installed
    Request = Any  # type: ignore[misc, assignment]

import lightgbm as lgb
import modal
import numpy as np
from onnxruntime import InferenceSession
from tokenizers import Tokenizer
import xgboost as xgb

REPO_ROOT = Path(__file__).resolve().parent.parent
APP_DIR = Path("/app")
for candidate_path in (str(APP_DIR), str(REPO_ROOT)):
    if candidate_path not in sys.path:
        sys.path.insert(0, candidate_path)

from ml.features import (  # noqa: E402
    STAGE1_LABELS,
    STAGE1_LABEL_TO_ID,
    format_stage1_text,
    prepare_stage3_dataframe,
)

STAGE1_MODEL_VERSION = "distilbert_int8_v1"
STAGE3_MODEL_VERSION = "stage3_v1"

app = modal.App("unbrick-ml-engine")

image = (
    modal.Image.debian_slim(python_version="3.11")
    .pip_install(
        "fastapi",
        "onnxruntime==1.19.2",
        "tokenizers",
        "xgboost",
        "lightgbm",
        "numpy",
        "pandas",
        "pydantic",
    )
    .env({"PYTHONPATH": "/app"})
    .add_local_dir("models/distilbert_int8", remote_path="/models/stage1")
    .add_local_dir("models/stage3", remote_path="/models/stage3")
    .add_local_file("ml/features.py", remote_path="/app/ml/features.py")
)


def verify_unbrick_secret(
    provided_secret: str | None, expected_secret: str | None
) -> bool:
    """Constant-time verification of X-Unbrick-Secret header."""
    if not provided_secret or not expected_secret:
        return False
    return hmac.compare_digest(
        provided_secret.encode("utf-8"), expected_secret.encode("utf-8")
    )


def load_stage1_bundle(stage1_dir: Path) -> tuple[InferenceSession, Tokenizer]:
    session = InferenceSession(
        str(stage1_dir / "model_quantized.onnx"),
        providers=["CPUExecutionProvider"],
    )
    tokenizer = Tokenizer.from_file(str(stage1_dir / "tokenizer.json"))
    tokenizer.enable_truncation(max_length=256)
    tokenizer.enable_padding(length=256)
    return session, tokenizer


def load_stage3_bundle(
    stage3_dir: Path,
) -> tuple[xgb.Booster, dict[str, Any], lgb.Booster, lgb.Booster, lgb.Booster]:
    booster = xgb.Booster()
    booster.load_model(str(stage3_dir / "fix_prob_xgb.json"))
    calibrator = json.loads(
        (stage3_dir / "platt_calibrator.json").read_text(encoding="utf-8")
    )
    p20 = lgb.Booster(model_file=str(stage3_dir / "exit_ratio_p20.txt"))
    p50 = lgb.Booster(model_file=str(stage3_dir / "exit_ratio_p50.txt"))
    p80 = lgb.Booster(model_file=str(stage3_dir / "exit_ratio_p80.txt"))
    return booster, calibrator, p20, p50, p80


def _softmax(logits: np.ndarray) -> np.ndarray:
    shifted = logits - np.max(logits, axis=1, keepdims=True)
    exp = np.exp(shifted)
    return exp / np.sum(exp, axis=1, keepdims=True)


def _apply_platt(raw_probs: np.ndarray, coef: float, intercept: float) -> np.ndarray:
    clipped = np.clip(raw_probs, 1e-6, 1.0 - 1e-6)
    logit = np.log(clipped / (1.0 - clipped))
    z = coef * logit + intercept
    return 1.0 / (1.0 + np.exp(-np.clip(z, -40.0, 40.0)))


def score_stage1_items(
    items: Sequence[Mapping[str, Any]],
    session: InferenceSession,
    tokenizer: Tokenizer,
    threshold: float = 0.30,
) -> dict[str, Any]:
    """Batch-scores listings via Stage 1 INT8 ONNX DistilBERT."""
    if not items:
        return {
            "model_version": STAGE1_MODEL_VERSION,
            "threshold": float(threshold),
            "predictions": [],
        }

    texts = [
        format_stage1_text(
            category=str(item.get("category") or "laptop"),
            title=str(item.get("title") or ""),
            condition_desc=(
                str(item["condition_desc"])
                if item.get("condition_desc") is not None
                else None
            ),
            description=(
                str(item["description"])
                if item.get("description") is not None
                else None
            ),
        )
        for item in items
    ]

    encodings = tokenizer.encode_batch(texts)
    input_ids = np.asarray([enc.ids for enc in encodings], dtype=np.int64)
    attention_mask = np.asarray(
        [enc.attention_mask for enc in encodings], dtype=np.int64
    )

    input_names = {inp.name for inp in session.get_inputs()}
    feed: dict[str, np.ndarray] = {}
    if "input_ids" in input_names:
        feed["input_ids"] = input_ids
    if "attention_mask" in input_names:
        feed["attention_mask"] = attention_mask

    logits = np.asarray(session.run(None, feed)[0], dtype=np.float64)
    probs = _softmax(logits)
    pass_idx = STAGE1_LABEL_TO_ID["PASS_CANDIDATE"]

    predictions: list[dict[str, Any]] = []
    for row_probs in probs:
        pass_prob = float(row_probs[pass_idx])
        top_idx = int(np.argmax(row_probs))
        predictions.append(
            {
                "pass_prob": round(pass_prob, 6),
                "predicted_label": STAGE1_LABELS[top_idx],
                "pass_stage1": bool(pass_prob >= threshold),
                "probs": {
                    label: round(float(row_probs[idx]), 6)
                    for idx, label in enumerate(STAGE1_LABELS)
                },
            }
        )

    return {
        "model_version": STAGE1_MODEL_VERSION,
        "threshold": float(threshold),
        "predictions": predictions,
    }


def score_stage3_rows(
    rows: Sequence[Mapping[str, Any]],
    xgb_booster: xgb.Booster,
    calibrator: Mapping[str, Any],
    lgb_p20: lgb.Booster,
    lgb_p50: lgb.Booster,
    lgb_p80: lgb.Booster,
) -> dict[str, Any]:
    """Batch-scores feature snapshots using Stage 3 XGBoost + LightGBM quantiles."""
    if not rows:
        return {
            "model_version": STAGE3_MODEL_VERSION,
            "predictions": [],
        }

    df = prepare_stage3_dataframe(rows, calibrator.get("categorical_categories"))
    dmat = xgb.DMatrix(df, enable_categorical=True)
    raw_probs = np.asarray(xgb_booster.predict(dmat), dtype=np.float64)

    if bool(calibrator.get("used_platt", False)):
        p_fix_arr = _apply_platt(
            raw_probs,
            float(calibrator["coef"]),
            float(calibrator["intercept"]),
        )
    else:
        p_fix_arr = raw_probs

    cqr_margin = max(0.0, float(calibrator.get("exit_cqr_margin", 0.0)))
    ratio_p50 = np.asarray(lgb_p50.predict(df), dtype=np.float64)
    ratio_p20 = np.minimum(
        np.asarray(lgb_p20.predict(df), dtype=np.float64) - cqr_margin,
        ratio_p50,
    )
    ratio_p80 = np.maximum(
        np.asarray(lgb_p80.predict(df), dtype=np.float64) + cqr_margin,
        ratio_p50,
    )

    predictions: list[dict[str, float]] = []
    for idx in range(len(rows)):
        p_fix_val = float(np.clip(p_fix_arr[idx], 0.0, 1.0))
        p_fix_raw_val = float(np.clip(raw_probs[idx], 0.0, 1.0))
        predictions.append(
            {
                "p_fix": round(p_fix_val, 6),
                "p_fix_raw": round(p_fix_raw_val, 6),
                "exit_ratio_p20": round(float(ratio_p20[idx]), 6),
                "exit_ratio_p50": round(float(ratio_p50[idx]), 6),
                "exit_ratio_p80": round(float(ratio_p80[idx]), 6),
            }
        )

    return {
        "model_version": STAGE3_MODEL_VERSION,
        "predictions": predictions,
    }


@app.cls(
    image=image,
    cpu=2.0,
    memory=1024,
    scaledown_window=60,
    secrets=[modal.Secret.from_name("unbrick-api-secret")],
)
class UnbrickMLService:
    @modal.enter()
    def load_models(self) -> None:
        self.stage1_session, self.stage1_tokenizer = load_stage1_bundle(
            Path("/models/stage1")
        )
        (
            self.xgb_booster,
            self.calibrator,
            self.lgb_p20,
            self.lgb_p50,
            self.lgb_p80,
        ) = load_stage3_bundle(Path("/models/stage3"))

    @modal.fastapi_endpoint(method="POST")
    async def infer(self, request: Request) -> Any:
        from fastapi.responses import JSONResponse

        provided_secret = request.headers.get("x-unbrick-secret")
        expected_secret = os.environ.get("UNBRICK_API_SECRET")
        if not verify_unbrick_secret(provided_secret, expected_secret):
            return JSONResponse(
                status_code=401,
                content={"error": "Unauthorized: invalid X-Unbrick-Secret."},
            )

        try:
            body = await request.json()
        except Exception:
            return JSONResponse(
                status_code=400,
                content={"error": "Invalid JSON body."},
            )

        if not isinstance(body, dict):
            return JSONResponse(
                status_code=400,
                content={"error": "Request body must be a JSON object."},
            )

        mode = body.get("mode")
        if mode == "stage1":
            items = body.get("items")
            if not isinstance(items, list):
                return JSONResponse(
                    status_code=400,
                    content={"error": "Stage 1 mode requires an 'items' list."},
                )
            threshold = float(body.get("threshold", 0.30))
            result = score_stage1_items(
                items=items,
                session=self.stage1_session,
                tokenizer=self.stage1_tokenizer,
                threshold=threshold,
            )
            return JSONResponse(status_code=200, content=result)

        if mode == "stage3":
            rows = body.get("rows")
            if not isinstance(rows, list):
                return JSONResponse(
                    status_code=400,
                    content={"error": "Stage 3 mode requires a 'rows' list."},
                )
            result = score_stage3_rows(
                rows=rows,
                xgb_booster=self.xgb_booster,
                calibrator=self.calibrator,
                lgb_p20=self.lgb_p20,
                lgb_p50=self.lgb_p50,
                lgb_p80=self.lgb_p80,
            )
            return JSONResponse(status_code=200, content=result)

        return JSONResponse(
            status_code=400,
            content={"error": "Invalid mode; expected 'stage1' or 'stage3'."},
        )
