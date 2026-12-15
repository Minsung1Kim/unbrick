"""Stage 3 calibrated XGBoost (P_fix) and LightGBM quantile (exit ratio) training."""

from __future__ import annotations

import argparse
import json
from pathlib import Path
import sys
from typing import Any

import lightgbm as lgb
import numpy as np
import pandas as pd
from sklearn.calibration import CalibratedClassifierCV
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import (
    brier_score_loss,
    mean_absolute_error,
    mean_absolute_percentage_error,
    roc_auc_score,
)
from sklearn.model_selection import KFold, StratifiedKFold, train_test_split
import xgboost as xgb

REPO_ROOT = Path(__file__).resolve().parent.parent
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))


def _portable_path(path: Path) -> str:
    try:
        return path.resolve().relative_to(REPO_ROOT.resolve()).as_posix()
    except ValueError:
        return path.as_posix()


from ml.features import (  # noqa: E402
    DEFAULT_CATEGORY_VOCABULARIES,
    STAGE3_FEATURE_COLUMNS,
    prepare_stage3_dataframe,
)

DATA_DIR = REPO_ROOT / "ml" / "data"
MODELS_DIR = REPO_ROOT / "models" / "stage3"
REPORTS_DIR = REPO_ROOT / "ml" / "reports"


def compute_ece(y_true: np.ndarray, y_prob: np.ndarray, n_bins: int = 10) -> float:
    """Computes 10-bin Expected Calibration Error (ECE)."""
    bins = np.linspace(0.0, 1.0, n_bins + 1)
    ece = 0.0
    n = len(y_true)
    if n == 0:
        return 0.0
    for i in range(n_bins):
        lo, hi = bins[i], bins[i + 1]
        mask = (y_prob >= lo) & (y_prob <= hi if i == n_bins - 1 else y_prob < hi)
        count = int(np.sum(mask))
        if count > 0:
            avg_conf = float(np.mean(y_prob[mask]))
            avg_acc = float(np.mean(y_true[mask]))
            ece += (count / n) * abs(avg_acc - avg_conf)
    return round(float(ece), 6)


def compute_precision_at_top_frac(
    y_true: np.ndarray, y_prob: np.ndarray, frac: float = 0.10
) -> float:
    if len(y_true) == 0:
        return 0.0
    k = max(1, int(np.ceil(len(y_true) * frac)))
    top_idx = np.argsort(-y_prob)[:k]
    return round(float(np.mean(y_true[top_idx])), 4)


def _apply_platt_numpy(
    raw_prob: np.ndarray, coef: float, intercept: float
) -> np.ndarray:
    clipped = np.clip(raw_prob, 1e-6, 1.0 - 1e-6)
    logit = np.log(clipped / (1.0 - clipped))
    z = coef * logit + intercept
    return 1.0 / (1.0 + np.exp(-np.clip(z, -40.0, 40.0)))


def train_stage3_models(
    fix_csv_path: Path,
    exit_csv_path: Path,
    models_dir: Path = MODELS_DIR,
    reports_dir: Path = REPORTS_DIR,
    seed: int = 42,
) -> dict[str, Any]:
    models_dir.mkdir(parents=True, exist_ok=True)
    reports_dir.mkdir(parents=True, exist_ok=True)

    # --- Model A: Calibrated XGBClassifier for P(fix) ---
    fix_df_raw = pd.read_csv(fix_csv_path)
    X_fix = prepare_stage3_dataframe(fix_df_raw, DEFAULT_CATEGORY_VOCABULARIES)
    y_fix = fix_df_raw["y_fixed"].astype(int).to_numpy()
    w_fix = (
        fix_df_raw["sample_weight"].astype(float).to_numpy()
        if "sample_weight" in fix_df_raw.columns
        else np.ones(len(fix_df_raw), dtype=float)
    )

    stratify_y = y_fix if len(np.unique(y_fix)) > 1 and np.min(np.bincount(y_fix)) >= 2 else None
    X_tr, X_val, y_tr, y_val, w_tr, w_val = train_test_split(
        X_fix, y_fix, w_fix, test_size=0.20, random_state=seed, stratify=stratify_y
    )

    xgb_params: dict[str, Any] = {
        "objective": "binary:logistic",
        "enable_categorical": True,
        "max_depth": 4,
        "min_child_weight": 5,
        "subsample": 0.8,
        "colsample_bytree": 0.8,
        "reg_lambda": 5.0,
        "learning_rate": 0.05,
        "n_estimators": 250,
        "eval_metric": "logloss",
        "random_state": seed,
        "n_jobs": 2,
    }

    base_xgb = xgb.XGBClassifier(**xgb_params)
    base_xgb.fit(X_tr, y_tr, sample_weight=w_tr)
    raw_val_prob = base_xgb.predict_proba(X_val)[:, 1]

    min_tr_count = int(np.min(np.bincount(y_tr))) if len(np.unique(y_tr)) > 1 else 1
    n_splits = min(5, max(2, min_tr_count))

    # 5-fold CV CalibratedClassifierCV benchmark
    sklearn_cal = CalibratedClassifierCV(
        estimator=xgb.XGBClassifier(**xgb_params),
        method="sigmoid",
        cv=n_splits,
    )
    sklearn_cal.fit(X_tr, y_tr, sample_weight=w_tr)
    sklearn_cal_val_prob = sklearn_cal.predict_proba(X_val)[:, 1]

    # Version-independent OOF logit Platt calibrator saved as plain JSON for Modal
    oof_raw = np.zeros(len(X_tr), dtype=float)
    skf = StratifiedKFold(n_splits=n_splits, shuffle=True, random_state=seed)
    for fold_tr_idx, fold_val_idx in skf.split(X_tr, y_tr):
        fold_clf = xgb.XGBClassifier(**xgb_params)
        fold_clf.fit(
            X_tr.iloc[fold_tr_idx],
            y_tr[fold_tr_idx],
            sample_weight=w_tr[fold_tr_idx],
        )
        oof_raw[fold_val_idx] = fold_clf.predict_proba(X_tr.iloc[fold_val_idx])[:, 1]

    oof_clipped = np.clip(oof_raw, 1e-6, 1.0 - 1e-6)
    oof_logit = np.log(oof_clipped / (1.0 - oof_clipped)).reshape(-1, 1)
    platt_lr = LogisticRegression(C=1e6, solver="lbfgs")
    platt_lr.fit(oof_logit, y_tr, sample_weight=w_tr)
    platt_coef = float(platt_lr.coef_[0][0])
    platt_intercept = float(platt_lr.intercept_[0])
    platt_val_prob = _apply_platt_numpy(raw_val_prob, platt_coef, platt_intercept)

    raw_brier = float(brier_score_loss(y_val, raw_val_prob, sample_weight=w_val))
    platt_brier = float(brier_score_loss(y_val, platt_val_prob, sample_weight=w_val))
    sklearn_cal_brier = float(
        brier_score_loss(y_val, sklearn_cal_val_prob, sample_weight=w_val)
    )

    used_platt = platt_brier <= raw_brier
    final_val_prob = platt_val_prob if used_platt else raw_val_prob

    raw_ece = compute_ece(y_val, raw_val_prob)
    platt_ece = compute_ece(y_val, platt_val_prob)
    sklearn_cal_ece = compute_ece(y_val, sklearn_cal_val_prob)
    val_auc = (
        float(roc_auc_score(y_val, final_val_prob))
        if len(np.unique(y_val)) > 1
        else 0.0
    )
    val_p_at_10 = compute_precision_at_top_frac(y_val, final_val_prob, frac=0.10)

    # Save raw base Booster + lightweight JSON Platt calibrator (no sklearn on Modal)
    xgb_model_path = models_dir / "fix_prob_xgb.json"
    base_xgb.get_booster().save_model(str(xgb_model_path))

    calibrator_path = models_dir / "platt_calibrator.json"
    calibrator_payload = {
        "used_platt": bool(used_platt),
        "input_space": "logit",
        "coef": round(platt_coef, 8),
        "intercept": round(platt_intercept, 8),
        "feature_columns": list(STAGE3_FEATURE_COLUMNS),
        "categorical_categories": DEFAULT_CATEGORY_VOCABULARIES,
    }
    calibrator_path.write_text(
        json.dumps(calibrator_payload, indent=2), encoding="utf-8"
    )

    xgb_importances = {
        col: round(float(imp), 6)
        for col, imp in zip(STAGE3_FEATURE_COLUMNS, base_xgb.feature_importances_)
    }

    # --- Model B: LightGBM Quantile Regressors (p20, p50, p80) for y_ratio ---
    exit_df_raw = pd.read_csv(exit_csv_path)
    X_exit = prepare_stage3_dataframe(exit_df_raw, DEFAULT_CATEGORY_VOCABULARIES)
    y_exit = exit_df_raw["y_ratio"].astype(float).to_numpy()
    w_exit = (
        exit_df_raw["sample_weight"].astype(float).to_numpy()
        if "sample_weight" in exit_df_raw.columns
        else np.ones(len(exit_df_raw), dtype=float)
    )

    X_ex_tr, X_ex_val, y_ex_tr, y_ex_val, w_ex_tr, _w_ex_val = train_test_split(
        X_exit, y_exit, w_exit, test_size=0.20, random_state=seed
    )

    lgb_base_params: dict[str, Any] = {
        "objective": "quantile",
        "max_depth": 4,
        "num_leaves": 12,
        "min_child_samples": 25,
        "subsample": 0.8,
        "subsample_freq": 1,
        "colsample_bytree": 0.8,
        "reg_lambda": 2.0,
        "learning_rate": 0.05,
        "n_estimators": 120,
        "random_state": seed,
        "verbose": -1,
    }

    # Compute 5-fold OOF CQR conformal margin on training set for calibrated 80% coverage
    n_cqr_splits = min(5, max(2, len(X_ex_tr) // 20))
    kf = KFold(n_splits=n_cqr_splits, shuffle=True, random_state=seed)
    oof_p20 = np.zeros(len(X_ex_tr), dtype=float)
    oof_p80 = np.zeros(len(X_ex_tr), dtype=float)
    for f_tr, f_val in kf.split(X_ex_tr):
        m_lo = lgb.LGBMRegressor(**lgb_base_params, alpha=0.20)
        m_lo.fit(X_ex_tr.iloc[f_tr], y_ex_tr[f_tr], sample_weight=w_ex_tr[f_tr])
        oof_p20[f_val] = m_lo.predict(X_ex_tr.iloc[f_val])

        m_hi = lgb.LGBMRegressor(**lgb_base_params, alpha=0.80)
        m_hi.fit(X_ex_tr.iloc[f_tr], y_ex_tr[f_tr], sample_weight=w_ex_tr[f_tr])
        oof_p80[f_val] = m_hi.predict(X_ex_tr.iloc[f_val])

    cqr_scores = np.maximum(oof_p20 - y_ex_tr, y_ex_tr - oof_p80)
    cqr_q = min(1.0, 0.80 * (1.0 + 1.0 / max(1, len(cqr_scores))))
    exit_cqr_margin = max(0.0, float(np.quantile(cqr_scores, cqr_q)))

    calibrator_payload["exit_cqr_margin"] = round(exit_cqr_margin, 6)
    calibrator_path.write_text(
        json.dumps(calibrator_payload, indent=2), encoding="utf-8"
    )

    quantile_preds: dict[str, np.ndarray] = {}
    lgb_importances: dict[str, int] = {}

    for alpha, tag in ((0.20, "p20"), (0.50, "p50"), (0.80, "p80")):
        model = lgb.LGBMRegressor(**lgb_base_params, alpha=alpha)
        model.fit(X_ex_tr, y_ex_tr, sample_weight=w_ex_tr)
        model.booster_.save_model(str(models_dir / f"exit_ratio_{tag}.txt"))
        quantile_preds[tag] = model.predict(X_ex_val)
        if tag == "p50":
            lgb_importances = {
                col: int(imp)
                for col, imp in zip(STAGE3_FEATURE_COLUMNS, model.feature_importances_)
            }

    p50_pred = quantile_preds["p50"]
    raw_p20_pred = np.minimum(quantile_preds["p20"], p50_pred)
    raw_p80_pred = np.maximum(quantile_preds["p80"], p50_pred)
    p20_pred = np.minimum(raw_p20_pred - exit_cqr_margin, p50_pred)
    p80_pred = np.maximum(raw_p80_pred + exit_cqr_margin, p50_pred)

    mae_ratio = float(mean_absolute_error(y_ex_val, p50_pred))
    mape_ratio = float(mean_absolute_percentage_error(y_ex_val, p50_pred))
    coverage_80_raw = float(np.mean((y_ex_val >= raw_p20_pred) & (y_ex_val <= raw_p80_pred)))
    coverage_80 = float(np.mean((y_ex_val >= p20_pred) & (y_ex_val <= p80_pred)))

    eval_report = {
        "fix_prob": {
            "train_rows": len(X_tr),
            "val_rows": len(X_val),
            "used_platt": bool(used_platt),
            "best_calibration_method": "oof_platt" if used_platt else "raw_xgb",
            "raw_brier": round(raw_brier, 6),
            "platt_brier": round(platt_brier, 6),
            "sklearn_cv_brier": round(sklearn_cal_brier, 6),
            "raw_ece_10bin": raw_ece,
            "platt_ece_10bin": platt_ece,
            "sklearn_cv_ece_10bin": sklearn_cal_ece,
            "roc_auc": round(val_auc, 4),
            "precision_at_10pct": val_p_at_10,
            "feature_importances": dict(
                sorted(xgb_importances.items(), key=lambda kv: -kv[1])
            ),
        },
        "exit_ratio": {
            "train_rows": len(X_ex_tr),
            "val_rows": len(X_ex_val),
            "p50_mae_ratio": round(mae_ratio, 6),
            "p50_mape": round(mape_ratio, 6),
            "exit_cqr_margin": round(exit_cqr_margin, 6),
            "coverage_p20_p80_raw": round(coverage_80_raw, 4),
            "coverage_p20_p80": round(coverage_80, 4),
            "feature_importances": dict(
                sorted(lgb_importances.items(), key=lambda kv: -kv[1])
            ),
        },
        "artifacts": {
            "fix_prob_xgb": _portable_path(xgb_model_path),
            "platt_calibrator": _portable_path(calibrator_path),
            "exit_ratio_p20": _portable_path(models_dir / "exit_ratio_p20.txt"),
            "exit_ratio_p50": _portable_path(models_dir / "exit_ratio_p50.txt"),
            "exit_ratio_p80": _portable_path(models_dir / "exit_ratio_p80.txt"),
        },
    }

    eval_path = reports_dir / "stage3_eval.json"
    eval_path.write_text(json.dumps(eval_report, indent=2), encoding="utf-8")
    print(f"Saved Stage 3 evaluation report -> {eval_path}")
    return eval_report


def predict_stage3_without_sklearn(
    rows: list[dict[str, Any]] | pd.DataFrame,
    models_dir: Path = MODELS_DIR,
) -> dict[str, np.ndarray]:
    """Modal-compatible Stage 3 inference using only xgboost, lightgbm, and numpy."""
    cal = json.loads((models_dir / "platt_calibrator.json").read_text(encoding="utf-8"))
    df = prepare_stage3_dataframe(rows, cal.get("categorical_categories"))

    booster = xgb.Booster()
    booster.load_model(str(models_dir / "fix_prob_xgb.json"))
    dmat = xgb.DMatrix(df, enable_categorical=True)
    raw_prob = booster.predict(dmat)

    if cal.get("used_platt", False):
        p_fix = _apply_platt_numpy(
            raw_prob, float(cal["coef"]), float(cal["intercept"])
        )
    else:
        p_fix = raw_prob

    p20_model = lgb.Booster(model_file=str(models_dir / "exit_ratio_p20.txt"))
    p50_model = lgb.Booster(model_file=str(models_dir / "exit_ratio_p50.txt"))
    p80_model = lgb.Booster(model_file=str(models_dir / "exit_ratio_p80.txt"))

    cqr_margin = float(cal.get("exit_cqr_margin", 0.0))
    ratio_p50 = p50_model.predict(df)
    ratio_p20 = np.minimum(p20_model.predict(df) - cqr_margin, ratio_p50)
    ratio_p80 = np.maximum(p80_model.predict(df) + cqr_margin, ratio_p50)

    return {
        "p_fix": p_fix,
        "p_fix_raw": raw_prob,
        "exit_ratio_p20": ratio_p20,
        "exit_ratio_p50": ratio_p50,
        "exit_ratio_p80": ratio_p80,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Train Stage 3 XGBoost + LightGBM models")
    parser.add_argument("--fix-csv", type=Path, default=DATA_DIR / "stage3_fix_train.csv")
    parser.add_argument("--exit-csv", type=Path, default=DATA_DIR / "stage3_exit_train.csv")
    parser.add_argument("--models-dir", type=Path, default=MODELS_DIR)
    parser.add_argument("--reports-dir", type=Path, default=REPORTS_DIR)
    args = parser.parse_args(argv)

    train_stage3_models(
        fix_csv_path=args.fix_csv,
        exit_csv_path=args.exit_csv,
        models_dir=args.models_dir,
        reports_dir=args.reports_dir,
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
