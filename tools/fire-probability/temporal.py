"""Causal smoke, CO and heat features and a portable calibrated tree model."""
import numpy as np
from scipy.special import expit
from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.preprocessing import StandardScaler

SCALES = [0.2, 2.0, 1.0]
WINDOWS = [25, 100, 250]
STEP = 5
CUTOFF = 0.60
MIN_SMOKE = 0.06
HOLD = 25
FLOOR_CO = 2.5
FLOOR_HOLD = 10


def temporal_features(frames):
    signals = np.log1p(np.maximum(frames[:, 1:], 0) / SCALES)
    alpha = (1 - np.exp(-STEP / np.array(WINDOWS)))[:, None]
    history = np.zeros((3, 3))
    previous = None
    features = []
    for row, elapsed in zip(signals, frames[:, 0]):
        if previous is not None and elapsed - previous != STEP:
            history.fill(0)
        history += alpha * (row - history)
        short, middle, long = history
        features.append(np.r_[row, short, middle, long, short-middle, middle-long, min(short[:2])])
        previous = elapsed
    return np.asarray(features)


def design(trials, balanced=True):
    labels = [int(trial.kind == "fire") for trial in trials]
    sizes = [len(trial.frames) for trial in trials]
    weights = np.concatenate([np.full(n, 1/(n*(labels.count(y) if balanced else 1)))
                              for n, y in zip(sizes, labels)])
    return np.vstack([temporal_features(trial.frames) for trial in trials]), np.repeat(labels, sizes), weights/weights.mean()


def tree_definition(nodes, scale, index=0):
    node = nodes[index]
    if node["is_leaf"]:
        return {"value": float(node["value"])}
    feature = int(node["feature_idx"])
    return {
        "feature": feature, "maximum": float(node["num_threshold"]*scale.scale_[feature]+scale.mean_[feature]),
        "below": tree_definition(nodes, scale, int(node["left"])),
        "above": tree_definition(nodes, scale, int(node["right"])),
    }


def fit_temporal(train, calibration):
    x, y, weights = design(train)
    scale = StandardScaler().fit(x, sample_weight=weights)
    classifier = HistGradientBoostingClassifier(
        learning_rate=.12, max_iter=55, max_leaf_nodes=7, max_depth=3,
        l2_regularization=4, min_samples_leaf=55, random_state=0, early_stopping=False,
    ).fit(scale.transform(x), y, sample_weight=weights)
    cx, cy, cw = design(calibration)
    logits = classifier.decision_function(scale.transform(cx)).reshape(-1, 1)
    calibrator = LogisticRegression(C=1.0).fit(logits, cy, sample_weight=cw)
    gain, offset = float(calibrator.coef_[0, 0]), float(calibrator.intercept_[0])

    def probability(features):
        return expit(classifier.decision_function(scale.transform(features))*gain+offset)

    definition = {
        "featureScales": SCALES, "windows": WINDOWS, "intercept": float(classifier._baseline_prediction.item()),
        "trees": [tree_definition(estimators[0].nodes, scale) for estimators in classifier._predictors],
        "calibration": {"gain": gain, "offset": offset},
        "cutoff": CUTOFF, "holdSeconds": HOLD, "stepSeconds": STEP, "minSmoke": MIN_SMOKE,
        "floor": {"minCo": FLOOR_CO, "holdSeconds": FLOOR_HOLD},
    }
    return probability, definition
