"""Stage 1 DistilBERT fine-tuning, DeBERTa-v3-small ablation, and INT8 ONNX export.

Designed for Google Colab T4 (`--device auto`) and CPU ONNX benchmarking.
"""

from __future__ import annotations

import argparse
import inspect
import json
from pathlib import Path
import sys
import time
from typing import Any

import numpy as np
from sklearn.metrics import f1_score, precision_recall_curve, recall_score, roc_auc_score

REPO_ROOT = Path(__file__).resolve().parent.parent
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from ml.features import STAGE1_ID_TO_LABEL, STAGE1_LABELS, STAGE1_LABEL_TO_ID  # noqa: E402

DATA_DIR = REPO_ROOT / "ml" / "data"
REPORTS_DIR = REPO_ROOT / "ml" / "reports"
MODELS_DIR = REPO_ROOT / "models"

DEFAULT_CLASS_WEIGHTS = [1.5, 1.0, 1.2, 1.2]


def _load_jsonl(path: Path) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    with path.open("r", encoding="utf-8") as handle:
        for line in handle:
            s = line.strip()
            if s:
                rows.append(json.loads(s))
    return rows


def sweep_pass_threshold(
    y_true_binary: np.ndarray,
    p_pass: np.ndarray,
    min_recall_goal: float = 0.95,
) -> dict[str, float]:
    """Selects optimal P(PASS_CANDIDATE) threshold via validation PR curve."""
    precisions, recalls, thresholds = precision_recall_curve(y_true_binary, p_pass)
    best_threshold = 0.30
    best_filter_rate = -1.0
    best_f1 = -1.0

    for idx, threshold in enumerate(thresholds):
        rec = float(recalls[idx])
        prec = float(precisions[idx])
        preds = (p_pass >= threshold).astype(int)
        filter_rate = float(1.0 - np.mean(preds))
        f1 = (2 * prec * rec / (prec + rec)) if (prec + rec) > 0 else 0.0

        if rec >= min_recall_goal:
            if filter_rate > best_filter_rate:
                best_filter_rate = filter_rate
                best_threshold = float(threshold)
                best_f1 = f1
        elif best_filter_rate < 0 and f1 > best_f1:
            best_f1 = f1
            best_threshold = float(threshold)

    return {
        "tuned_threshold": round(best_threshold, 4),
        "val_binary_f1": round(max(0.0, best_f1), 4),
    }


def evaluate_stage1_predictions(
    y_true: np.ndarray,
    probs: np.ndarray,
    tuned_threshold: float,
) -> dict[str, float]:
    """Computes Recall@0.30, Recall@tuned, Filter Rate, Macro-F1, and ROC-AUC."""
    pass_id = STAGE1_LABEL_TO_ID["PASS_CANDIDATE"]
    y_true_bin = (y_true == pass_id).astype(int)
    p_pass = probs[:, pass_id]

    pred_030 = (p_pass >= 0.30).astype(int)
    pred_tuned = (p_pass >= tuned_threshold).astype(int)
    y_pred_4cls = np.argmax(probs, axis=1)

    recall_030 = float(recall_score(y_true_bin, pred_030, zero_division=0))
    recall_tuned = float(recall_score(y_true_bin, pred_tuned, zero_division=0))
    filter_rate_030 = float(1.0 - np.mean(pred_030))
    filter_rate_tuned = float(1.0 - np.mean(pred_tuned))
    macro_f1 = float(f1_score(y_true, y_pred_4cls, average="macro", zero_division=0))
    roc_auc = (
        float(roc_auc_score(y_true_bin, p_pass))
        if len(np.unique(y_true_bin)) > 1
        else 0.0
    )

    return {
        "pass_recall_at_0_30": round(recall_030, 4),
        "filter_rate_at_0_30": round(filter_rate_030, 4),
        "pass_recall_at_tuned": round(recall_tuned, 4),
        "filter_rate_at_tuned": round(filter_rate_tuned, 4),
        "tuned_threshold": round(tuned_threshold, 4),
        "macro_f1": round(macro_f1, 4),
        "roc_auc": round(roc_auc, 4),
    }


def export_and_quantize_onnx(
    model: Any,
    export_dir: Path,
    fp32_onnx_path: Path,
    max_length: int = 256,
) -> Path:
    """Exports a trained PyTorch sequence classifier to FP32 ONNX and QInt8 dynamic ONNX."""
    from onnxruntime.quantization import QuantType, quantize_dynamic
    import torch
    from torch import nn

    class _LogitsExportWrapper(nn.Module):
        def __init__(self, inner: nn.Module) -> None:
            super().__init__()
            self.inner = inner

        def forward(
            self, input_ids: torch.Tensor, attention_mask: torch.Tensor
        ) -> torch.Tensor:
            out = self.inner(input_ids=input_ids, attention_mask=attention_mask)
            return out.logits if hasattr(out, "logits") else out

    export_dir.mkdir(parents=True, exist_ok=True)
    fp32_onnx_path.parent.mkdir(parents=True, exist_ok=True)

    cpu_model = model.to("cpu")
    cpu_model.eval()
    wrapper = _LogitsExportWrapper(cpu_model)
    wrapper.eval()

    dummy_input_ids = torch.ones((1, max_length), dtype=torch.long)
    dummy_attention_mask = torch.ones((1, max_length), dtype=torch.long)

    export_kwargs: dict[str, Any] = {
        "input_names": ["input_ids", "attention_mask"],
        "output_names": ["logits"],
        "dynamic_axes": {
            "input_ids": {0: "batch", 1: "seq"},
            "attention_mask": {0: "batch", 1: "seq"},
            "logits": {0: "batch"},
        },
        "opset_version": 17,
    }
    if "dynamo" in inspect.signature(torch.onnx.export).parameters:
        export_kwargs["dynamo"] = False

    with torch.no_grad():
        torch.onnx.export(
            wrapper,
            (dummy_input_ids, dummy_attention_mask),
            str(fp32_onnx_path),
            **export_kwargs,
        )

    quant_path = export_dir / "model_quantized.onnx"
    quantize_dynamic(
        str(fp32_onnx_path),
        str(quant_path),
        weight_type=QuantType.QInt8,
    )
    return quant_path


def _train_and_export_single(
    model_name: str,
    export_dir: Path,
    train_rows: list[dict[str, Any]],
    val_rows: list[dict[str, Any]],
    gold_rows: list[dict[str, Any]],
    device_pref: str,
    epochs: int,
    batch_size: int,
    lr: float,
    max_length: int,
) -> dict[str, Any]:
    import onnxruntime as ort
    import torch
    from torch import nn
    from torch.utils.data import Dataset
    from transformers import (
        AutoModelForSequenceClassification,
        AutoTokenizer,
        Trainer,
        TrainingArguments,
    )

    device = (
        "cuda"
        if (device_pref == "auto" and torch.cuda.is_available())
        else ("cuda" if device_pref == "cuda" else "cpu")
    )

    tokenizer = AutoTokenizer.from_pretrained(model_name, use_fast=True)

    class Stage1Dataset(Dataset):
        def __init__(self, rows: list[dict[str, Any]]) -> None:
            texts = [str(r["text"]) for r in rows]
            self.encodings = tokenizer(
                texts,
                truncation=True,
                padding="max_length",
                max_length=max_length,
            )
            self.labels = [int(r["label"]) for r in rows]

        def __len__(self) -> int:
            return len(self.labels)

        def __getitem__(self, idx: int) -> dict[str, torch.Tensor]:
            item = {
                key: torch.tensor(val[idx], dtype=torch.long)
                for key, val in self.encodings.items()
            }
            item["labels"] = torch.tensor(self.labels[idx], dtype=torch.long)
            return item

    train_ds = Stage1Dataset(train_rows)
    val_ds = Stage1Dataset(val_rows)
    gold_ds = Stage1Dataset(gold_rows)

    model = AutoModelForSequenceClassification.from_pretrained(
        model_name,
        num_labels=len(STAGE1_LABELS),
        id2label=STAGE1_ID_TO_LABEL,
        label2id=STAGE1_LABEL_TO_ID,
    )
    model.to(device)

    class_weights_tensor = torch.tensor(DEFAULT_CLASS_WEIGHTS, dtype=torch.float32)

    class WeightedTrainer(Trainer):
        def compute_loss(
            self,
            model: Any,
            inputs: dict[str, Any],
            return_outputs: bool = False,
            num_items_in_batch: Any = None,
        ) -> Any:
            labels = inputs.pop("labels")
            outputs = model(**inputs)
            logits = outputs.get("logits")
            loss_fct = nn.CrossEntropyLoss(
                weight=class_weights_tensor.to(logits.device)
            )
            loss = loss_fct(logits.view(-1, len(STAGE1_LABELS)), labels.view(-1))
            return (loss, outputs) if return_outputs else loss

    fp32_tmp_dir = export_dir.parent / f"{export_dir.name}_fp32_tmp"
    fp32_tmp_dir.mkdir(parents=True, exist_ok=True)
    export_dir.mkdir(parents=True, exist_ok=True)

    training_args = TrainingArguments(
        output_dir=str(fp32_tmp_dir / "checkpoints"),
        learning_rate=lr,
        per_device_train_batch_size=batch_size,
        per_device_eval_batch_size=batch_size,
        num_train_epochs=epochs,
        weight_decay=0.01,
        warmup_ratio=0.1,
        eval_strategy="epoch",
        save_strategy="epoch",
        load_best_model_at_end=True,
        metric_for_best_model="eval_loss",
        fp16=(device == "cuda"),
        logging_steps=25,
        report_to=[],
    )

    trainer = WeightedTrainer(
        model=model,
        args=training_args,
        train_dataset=train_ds,
        eval_dataset=val_ds,
    )
    trainer.train()

    def _predict_probs(dataset: Dataset) -> np.ndarray:
        preds = trainer.predict(dataset)
        logits = preds.predictions
        exp_logits = np.exp(logits - np.max(logits, axis=1, keepdims=True))
        return exp_logits / np.sum(exp_logits, axis=1, keepdims=True)

    val_probs = _predict_probs(val_ds)
    val_labels = np.array([int(r["label"]) for r in val_rows], dtype=int)
    pass_id = STAGE1_LABEL_TO_ID["PASS_CANDIDATE"]
    sweep = sweep_pass_threshold((val_labels == pass_id).astype(int), val_probs[:, pass_id])

    gold_probs = _predict_probs(gold_ds)
    gold_labels = np.array([int(r["label"]) for r in gold_rows], dtype=int)
    metrics = evaluate_stage1_predictions(
        gold_labels, gold_probs, tuned_threshold=sweep["tuned_threshold"]
    )

    trainer.save_model(str(fp32_tmp_dir))
    tokenizer.save_pretrained(str(fp32_tmp_dir))
    tokenizer.save_pretrained(str(export_dir))

    tokenizer_json_path = export_dir / "tokenizer.json"
    if not tokenizer_json_path.exists():
        raise RuntimeError(
            f"Fast tokenizer did not write {tokenizer_json_path} for {model_name}."
        )

    # Export FP32 ONNX via torch.onnx.export -> Dynamic QInt8 ONNX via onnxruntime
    fp32_onnx_path = fp32_tmp_dir / "model_fp32.onnx"
    quant_file = export_and_quantize_onnx(
        model=trainer.model,
        export_dir=export_dir,
        fp32_onnx_path=fp32_onnx_path,
        max_length=max_length,
    )
    size_mb = (
        round(quant_file.stat().st_size / (1024 * 1024), 2)
        if quant_file.exists()
        else 0.0
    )

    # Benchmark CPU ONNX inference latency
    latencies_ms: list[float] = []
    if quant_file.exists():
        session = ort.InferenceSession(
            str(quant_file), providers=["CPUExecutionProvider"]
        )
        input_names = {inp.name for inp in session.get_inputs()}
        sample_texts = [str(r["text"]) for r in gold_rows[: min(64, len(gold_rows))]]
        for text in sample_texts:
            enc = tokenizer(
                text,
                truncation=True,
                padding="max_length",
                max_length=max_length,
                return_tensors="np",
            )
            feed = {
                k: v.astype(np.int64)
                for k, v in enc.items()
                if k in input_names
            }
            t0 = time.perf_counter()
            session.run(None, feed)
            latencies_ms.append((time.perf_counter() - t0) * 1000.0)

    p50_ms = round(float(np.percentile(latencies_ms, 50)), 2) if latencies_ms else 0.0
    p95_ms = round(float(np.percentile(latencies_ms, 95)), 2) if latencies_ms else 0.0

    return {
        "model_name": model_name,
        "device_used": device,
        "export_dir": str(export_dir),
        "onnx_file": quant_file.name,
        "onnx_size_mb": size_mb,
        "cpu_latency_p50_ms": p50_ms,
        "cpu_latency_p95_ms": p95_ms,
        "gold_metrics": metrics,
        "val_sweep": sweep,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Train Stage 1 DistilBERT & export INT8 ONNX")
    parser.add_argument("--train-path", type=Path, default=DATA_DIR / "stage1_train.jsonl")
    parser.add_argument("--val-path", type=Path, default=DATA_DIR / "stage1_val.jsonl")
    parser.add_argument("--gold-path", type=Path, default=DATA_DIR / "stage1_gold_test.jsonl")
    parser.add_argument("--device", default="auto", choices=["auto", "cuda", "cpu"])
    parser.add_argument("--epochs", type=int, default=5)
    parser.add_argument("--batch-size", type=int, default=16)
    parser.add_argument("--lr", type=float, default=3e-5)
    parser.add_argument("--max-length", type=int, default=256)
    parser.add_argument("--ablation-deberta", action="store_true")
    args = parser.parse_args(argv)

    train_rows = _load_jsonl(args.train_path)
    val_rows = _load_jsonl(args.val_path)
    gold_rows = _load_jsonl(args.gold_path)

    report: dict[str, Any] = {
        "splits": {
            "train": len(train_rows),
            "val": len(val_rows),
            "gold_test": len(gold_rows),
        },
        "distilbert": _train_and_export_single(
            model_name="distilbert-base-uncased",
            export_dir=MODELS_DIR / "distilbert_int8",
            train_rows=train_rows,
            val_rows=val_rows,
            gold_rows=gold_rows,
            device_pref=args.device,
            epochs=args.epochs,
            batch_size=args.batch_size,
            lr=args.lr,
            max_length=args.max_length,
        ),
    }

    if args.ablation_deberta:
        report["deberta_v3_small"] = _train_and_export_single(
            model_name="microsoft/deberta-v3-small",
            export_dir=MODELS_DIR / "deberta_int8",
            train_rows=train_rows,
            val_rows=val_rows,
            gold_rows=gold_rows,
            device_pref=args.device,
            epochs=args.epochs,
            batch_size=args.batch_size,
            lr=args.lr,
            max_length=args.max_length,
        )

    REPORTS_DIR.mkdir(parents=True, exist_ok=True)
    eval_path = REPORTS_DIR / "stage1_eval.json"
    eval_path.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(f"Saved Stage 1 evaluation report -> {eval_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
