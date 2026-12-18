"""Fit and audit the NIST replay classifier. Run with the research requirements."""
import argparse
import csv
import hashlib
import io
import json
import re
from dataclasses import dataclass
from pathlib import Path
from urllib.request import urlretrieve
from zipfile import ZipFile

import numpy as np
import xlrd
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import brier_score_loss, roc_auc_score
from sklearn.preprocessing import StandardScaler
from temporal import (fit_temporal, temporal_features, design, CUTOFF as TEMPORAL_CUTOFF,
                      HOLD as TEMPORAL_HOLD, MIN_SMOKE, FLOOR_CO, FLOOR_HOLD)

ROOT = Path(__file__).resolve().parents[2]
INPUTS = {
    "roomdatazip": ("https://www.nist.gov/document/roomdatazip", "a36111dc32fa3915c9ac5274ed9df38e964b65832230086294eb52131142666f"),
    "mhn11xls": ("https://www.nist.gov/document/mhn11xls", "950afe72a0aa8f27bc6a655492bf9787324de2b81dc1d89c445a2448bd94a492"),
    "mhn12xls": ("https://www.nist.gov/document/mhn12xls", "e95c7342fb25f9c75940e914294b541d5c14a14ab41355ede9727ac458d0245a"),
    "mhn24xls": ("https://www.nist.gov/document/mhn24xls", "f973476a99755f8c70c89bb9c82436d62853f3b8b9b1dd651e2fda90ed464f06"),
}
TRANSFER_INPUTS = {
    "06": ("Toasting bread", "cooking", "487050f91a705df77c998f228dcedaf8d0f3c5bd9409e35c4581d7c3e4f5e0f7"),
    "08": ("Frying bacon", "cooking", "4d178c97ad484be993ff0a0b0233c77a63a217dc7311c776a16608d027ea7ba5"),
    "32": ("Baking and broiling pizza", "cooking", "b142ebbb76636043d008b4a9edcf8097a3d23b36a8b7c1fde75dd4314110a5ab"),
    "36": ("Frying bacon on electric range", "cooking", "3f6d8c5b51d075eabfd3f4a2c6dfecf8b3e5b2347da6ac5531ab4d03bbbc6fae"),
    "40": ("Incipient foam", "fire", "d7603443f868a65d693f8e6521b681228681c4c94b7c97f73626103b3fe6f59a"),
    "42": ("Incipient foam, fan on", "fire", "ebd676c9b1099cec29a36afacf55a2077b819de17b934695ebca8d00c841d150"),
    "44": ("Incipient wood", "fire", "f408d6636a79d1c19f02d04297172645aed1c00405157841a16233c6c25d7cb5"),
    "46": ("Smoldering cotton", "fire", "e8c5ea9c8321766904cafee342b52d2ccaafad599bfd1af3df862cbd89de9ff3"),
}
ADDITIONAL_INPUTS = {
    "07": ("Toasting with an open window", "cooking", "16355b091ac9cac2be64b7db4a9c354284fefd50998b04a72dbc83d1e69f4978"),
    "09": ("Frying bacon on gas", "cooking", "7c45ba924692211dd2fe0230a53b2dd4d20f0c7bc0594069535d3581a429736c"),
    "17": ("Broiling hamburgers, fan on", "cooking", "8a8eb7bc552f71a5e7dd7d98ee490d9f64148306ac8c377f7e6124fd46460bc1"),
    "33": ("Baking and broiling pizza, fan on", "cooking", "1188f8bffc6c105ad50b9ff4a63319c5e005bd5a5f246731231898b5c656a072"),
    "37": ("Frying bacon on electric range, fan on", "cooking", "eddecff0f9505d5fdfe9358e3b98c4561bfb8891d9bf2f14ae62d97338dcfb7d"),
    "41": ("Incipient foam, smoldering stopped", "fire", "6f37f9f96f344182de49474462a72d8ecc0eea7c9294e2499854205ac584477d"),
    "43": ("Incipient foam, fan off", "fire", "51c3cd79f0ca2358afe46b9a625e4498a5376be03193444a8e713d7fbb728fc9"),
    "45": ("Incipient wood, fan on", "fire", "f8e643c540e2b272c3c3058ad4708e859988d8210f380b804291dce181348edd"),
    "47": ("Smoldering cotton, fan on", "fire", "e20d5e7d6dccadf6098405b63cd06b97c637196c05f655a9209c9e9b380275b3"),
}
INPUTS.update({f"mhn{id}xls": (f"https://www.nist.gov/document/mhn{id}xls", sha) for
               id, (_, _, sha) in (TRANSFER_INPUTS | ADDITIONAL_INPUTS).items()})
TRANSFER_WITNESSES = 3
OPTICAL_WATCH = {"minimumSmoke": 0.4, "windowSeconds": 60, "minWindows": 7, "stations": 2}
ROOM_TYPES = {
    "FFoam": ("Flaming foam", "fire"),
    "SFoam": ("Smoldering foam", "fire"),
    "BHB": ("Broiling hamburgers", "cooking"),
    "FryHB": ("Frying hamburger", "cooking"),
    "SF": ("Stir-frying vegetables", "cooking"),
    "Toast": ("Toasting bread", "cooking"),
}
STEAM_WINDOWS = {11: 360, 12: 450, 24: 480}
STEP = 5
HOLD = 15
CUTOFF = 0.70
SCALES = [0.2, 2.0, 1.0]


@dataclass
class Trial:
    id: str
    label: str
    kind: str
    group: int
    # Columns: elapsed seconds, delta obscuration (%/ft), delta CO (ppm), delta temperature (°C).
    frames: np.ndarray
    # Optical-only windows can remain available when CO or shared heat is absent.
    optical_frames: np.ndarray | None = None


def verify_inputs(directory):
    directory.mkdir(parents=True, exist_ok=True)
    for name, (url, sha) in INPUTS.items():
        path = directory / name
        if not path.exists():
            urlretrieve(url, path)
        if hashlib.sha256(path.read_bytes()).hexdigest() != sha:
            raise ValueError(f"Unexpected source revision: {path}")


def number(value):
    try:
        return float(value)
    except (ValueError, TypeError):
        return np.nan


def frames(rows, baseline, stop=None):
    rows = np.asarray(rows)
    output = []
    for second in range(0, min(int(rows[-1, 0]), stop or 10**9) + 1, STEP):
        values = rows[(rows[:, 0] >= second - HOLD) & (rows[:, 0] <= second), 1:]
        values = values[np.isfinite(values).all(axis=1)]
        if len(values) >= 3:
            output.append([second, *np.round(np.median(values, axis=0) - baseline, 4)])
    return np.asarray(output).reshape(-1, 4)


def optical_frames(rows, baseline, stop):
    output = []
    time, optical = rows[:, :2].T
    for second in range(0, min(int(time[-1]), stop) + 1, STEP):
        samples = optical[(time >= second-HOLD) & (time <= second) & np.isfinite(optical)]
        recent = (time > second-STEP) & (time <= second) & np.isfinite(optical)
        if samples.size >= 3 and recent.any():
            output.append([second, round(float(np.median(samples)-baseline), 4)])
    return np.asarray(output).reshape(-1, 2)


def load_room_trials(directory):
    trials, excluded = [], []
    with ZipFile(directory / "roomdatazip") as archive:
        for filename in sorted(archive.namelist()):
            match = re.fullmatch(r"([A-Za-z]+)G(\d)T(\d)", Path(filename).stem)
            if not match:
                continue
            family, group, _ = match.groups()
            label, kind = ROOM_TYPES[family]
            with archive.open(filename) as stream:
                data = csv.DictReader(io.TextIOWrapper(stream), delimiter="\t")
                data.fieldnames = [name.strip() for name in data.fieldnames]
                rows = np.asarray([[number(row[key]) for key in (
                    "Counter (s)", "Trans (%)", "CO (ppm vol)", "T probe (deg C)",
                )] for row in data])
            # Use unsmoothed transmission for every room file. A 5 ft path
            # reproduces the archive's obscuration column across the trial families.
            rows[:, 1] = 100 * (1 - np.power(rows[:, 1] / 100, 1 / 5))
            # The first room gas/temperature readings arrive at t=0. Reserve the
            # first ten complete seconds for baseline and start scoring afterwards.
            initial = rows[(rows[:, 0] >= 0) & (rows[:, 0] <= 10), 1:]
            if not np.isfinite(initial).any(axis=0).all():
                excluded.append(Path(filename).stem)
                continue
            baseline = np.nanmedian(initial, axis=0)
            processed = frames(rows, baseline)
            usable = processed[processed[:, 0] >= 25]
            if len(usable) == 0:
                raise ValueError(f"No complete sensor windows in {filename}")
            trials.append(Trial(Path(filename).stem, label, kind, int(group), usable))
    if len(trials) + len(excluded) != 90 or excluded != ["SFG1T1"]:
        raise ValueError(f"Unexpected room archive coverage: {len(trials)} valid, {excluded} excluded")
    return trials, excluded


def nuisance_stations(directory, id, label, kind, stop):
    workbook = xlrd.open_workbook(directory / f"mhn{id}xls")
    sensors = workbook.sheet_by_name("Sensors")
    instruments = workbook.sheet_by_name("Instruments")
    temperature = {int(row[0].value): row[1].value for row in instruments.get_rows()
                   if row[0].ctype == xlrd.XL_CELL_NUMBER}
    headers = sensors.row_values(0)
    # The ceiling-temperature probe supplies shared context. The two combustion
    # measurements must come from the same station before corroboration.
    for station in "ABCDFG":
        names = [f"{station} - {field}" for field in ("Time (s)", "PE (1/m)", "CO (ppm)")]
        if not all(name in headers for name in names[:2]):
            continue
        columns = [headers.index(name) if name in headers else None for name in names]
        rows = []
        for i in range(1, sensors.nrows):
            second, extinction, co = (number(sensors.cell_value(i, column)) if column is not None else np.nan
                                      for column in columns)
            if np.isfinite(second) and -120 <= second <= stop:
                smoke = -100 * np.expm1(-0.3048 * extinction)
                rows.append([second, smoke, co, number(temperature.get(second))])
        if not rows:
            continue
        rows = np.asarray(sorted(rows, key=lambda row: row[0]))
        initial = rows[rows[:, 0] < 0, 1:]
        if not np.isfinite(initial[:, 0]).any():
            continue
        optical = optical_frames(rows, np.nanmedian(initial[:, 0]), stop)
        measured = (frames(rows, np.nanmedian(initial, axis=0), stop=stop)
                    if np.isfinite(initial).any(axis=0).all() else np.empty((0, 4)))
        if len(measured) or len(optical):
            yield station, Trial(f"MHN{id}", label, kind, 0, measured, optical)


def load_nuisance_file(directory, id, label, kind, stop):
    return dict(nuisance_stations(directory, id, label, kind, stop))["A"]


def load_steam_trials(directory):
    # Stop before pasta is added. TN 1455-1 documents these times.
    return [load_nuisance_file(directory, str(id), "Water heating and boiling", "steam", add_pasta - 1)
            for id, add_pasta in STEAM_WINDOWS.items()]


def features(rows):
    return np.log1p(np.maximum(0, rows) / SCALES)


def dataset(trials, balanced=False):
    labels = [int(trial.kind == "fire") for trial in trials]
    xs, ys, ws = [], [], []
    for trial, label in zip(trials, labels):
        n = len(trial.frames)
        xs.extend(features(trial.frames[:, 1:]))
        ys.extend([label] * n)
        ws.extend([1 / (n * (labels.count(label) if balanced else 1))] * n)
    weights = np.asarray(ws)
    return np.asarray(xs), np.asarray(ys), weights / weights.mean()


def crossing(time, values, threshold, hold=HOLD):
    start = None
    previous = None
    for second, value in zip(time, values):
        if value >= threshold:
            if start is None or second - previous != STEP:
                start = second
            if second - start >= hold:
                return int(second)
        else:
            start = None
        previous = second
    return None


def fit_reference(train, calibration):
    x, y, weights = dataset(train, balanced=True)
    scale = StandardScaler().fit(x, sample_weight=weights)
    classifier = LogisticRegression(C=1.0).fit(scale.transform(x), y, sample_weight=weights)
    cx, cy, cw = dataset(calibration, balanced=True)
    logits = classifier.decision_function(scale.transform(cx)).reshape(-1, 1)
    calibrator = LogisticRegression(C=1.0).fit(logits, cy, sample_weight=cw)
    weights = classifier.coef_[0] / scale.scale_ * calibrator.coef_[0, 0]
    intercept = calibrator.intercept_[0] + calibrator.coef_[0, 0] * (
        classifier.intercept_[0] - (classifier.coef_[0] / scale.scale_) @ scale.mean_)

    def score(transformed):
        return 1 / (1 + np.exp(-np.clip(transformed @ weights + intercept, -60, 60)))

    return score


def outcome(trial, score, reference):
    values = score(temporal_features(trial.frames))
    time, smoke, co = trial.frames[:, :3].T
    advisory = np.where(smoke >= MIN_SMOKE, values, 0)
    floor = np.where(co >= FLOOR_CO, advisory, 0)
    return {
        "id": trial.id, "label": trial.label, "kind": trial.kind,
        "frames": len(values), "peak": round(float(values.max()), 5),
        "crossedAt": crossing(time, advisory, TEMPORAL_CUTOFF, TEMPORAL_HOLD),
        "floorAt": crossing(time, floor, TEMPORAL_CUTOFF, FLOOR_HOLD),
        "referenceAt": crossing(time, reference(features(trial.frames[:, 1:])), CUTOFF),
        "smokeOnlyAt": crossing(time, smoke, 0.5),
    }


def transfer_outcome(stations, score, reference):
    base, witnesses = stations[0][1], {}
    paired = {}
    optical_support = {}
    for station, trial in stations:
        elevated = []
        for second, smoke in trial.optical_frames:
            elevated = [t for t in elevated if second-t < OPTICAL_WATCH["windowSeconds"]]
            if smoke >= OPTICAL_WATCH["minimumSmoke"]:
                elevated.append(second)
                if len(elevated) >= OPTICAL_WATCH["minWindows"]:
                    optical_support.setdefault(second, set()).add(station)
        if len(trial.frames) == 0:
            continue
        values = score(temporal_features(trial.frames))
        co_since = joint_since = previous = None
        for (second, smoke, co, _), probability in zip(trial.frames, values):
            if previous is None or second-previous != STEP:
                co_since = joint_since = None
            has_co = co >= FLOOR_CO
            joint = has_co and smoke >= MIN_SMOKE and probability >= TEMPORAL_CUTOFF
            co_since = (second if co_since is None else co_since) if has_co else None
            joint_since = (second if joint_since is None else joint_since) if joint else None
            if co_since is not None and second-co_since >= FLOOR_HOLD:
                witnesses.setdefault(second, set()).add(station)
            if joint_since is not None and second-joint_since >= FLOOR_HOLD:
                paired.setdefault(second, set()).add(station)
            previous = second
    first = next((t for t in sorted(paired) if len(witnesses.get(t, ())) >= TRANSFER_WITNESSES), None)
    watch = next((t for t in sorted(optical_support) if
                  len(optical_support[t]) >= OPTICAL_WATCH["stations"] and
                  len(witnesses.get(t, ())) < TRANSFER_WITNESSES), None)
    channel_a = dict(stations).get("A")
    old = outcome(channel_a, score, reference) if channel_a is not None and len(channel_a.frames) else None
    return {"id": base.id, "label": base.label, "kind": base.kind, "stations": len(stations),
            "crossedAt": int(first) if first is not None else None,
            "stationA": old,
            "stationAMaxCo": round(float(channel_a.frames[:, 2].max()), 2) if old else None,
            "witnesses": sorted(witnesses[first]) if first is not None else [],
            "paired": sorted(paired[first]) if first is not None else [],
            "smokeWatchAt": int(watch) if watch is not None else None,
            "opticalWitnesses": sorted(optical_support[watch]) if watch is not None else []}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("data_directory", type=Path)
    args = parser.parse_args()
    verify_inputs(args.data_directory)
    trials, excluded = load_room_trials(args.data_directory)
    steam = load_steam_trials(args.data_directory)
    transfer = {id: list(nuisance_stations(args.data_directory, id, label, kind, 600))
                for id, (label, kind, _) in (TRANSFER_INPUTS | ADDITIONAL_INPUTS).items()}
    extended_wood = {id: list(nuisance_stations(args.data_directory, id, "Wood smoldering", "fire", 1200))
                     for id in ("44", "45")}
    steam_network = [list(nuisance_stations(args.data_directory, str(id), "Water heating and boiling", "steam", stop-1))
                     for id, stop in STEAM_WINDOWS.items()]
    train = [trial for trial in trials if trial.group <= 3]
    calibration = [trial for trial in trials if trial.group == 4]
    test = [trial for trial in trials if trial.group == 5]
    reference = fit_reference(train, calibration)
    score, definition = fit_temporal(train, calibration)
    tx, ty, tw = design(test, balanced=False)
    p = score(tx)
    evidence = []
    for trial in test + steam:
        evidence.append(outcome(trial, score, reference))
    model = {
        "id": "nist-temporal-with-optical-investigation-v4", **definition,
        "transferRule": {"witnesses": TRANSFER_WITNESSES},
        "opticalWatch": OPTICAL_WATCH,
        "evaluation": {"train": len(train), "calibration": len(calibration), "test": len(test), "excluded": excluded,
                       "brier": round(brier_score_loss(ty, p, sample_weight=tw), 4),
                       "auc": round(roc_auc_score(ty, p, sample_weight=tw), 4), "trials": evidence,
                       "transfer": [transfer_outcome(transfer[id], score, reference) for id in TRANSFER_INPUTS],
                       "additionalTransfer": [transfer_outcome(transfer[id], score, reference) for id in ADDITIONAL_INPUTS],
                       "steamTransfer": [transfer_outcome(stations, score, reference) for stations in steam_network],
                       "extendedWood": [transfer_outcome(stations, score, reference) for stations in extended_wood.values()]},
        "sources": {"room": "https://www.nist.gov/el/fire/engineered-fire-safety/data-smoke-alarm-performance",
                    "steam": "https://www.nist.gov/el/nist-report-test-fr-4019"},
    }
    cases = {}
    for name, floor, sources in (
        ("flaming", "4F", {"4F": "FFoamG5T1", "2F": "BHBG5T1"}),
        ("smoldering", "3F", {"3F": "SFoamG5T1", "2F": "BHBG5T1"}),
        ("cooking", "2F", {"2F": "BHBG5T1"}),
        ("stir-fry", "2F", {"2F": "SFG5T3"}),
        ("toast", "2F", {"2F": "ToastG5T1"}),
        ("steam", "5F", {"5F": "MHN24"}),
        ("cotton-transfer", "3F", {"3F": "MHN46"}),
    ):
        catalog = {trial.id: trial for trial in test + steam + [dict(transfer["46"])["A"]]}
        cases[name] = {"assignedFloor": floor, "streams": [
            {"floor": map_floor, "trial": id, "label": catalog[id].label, "frames": catalog[id].frames.tolist()}
            for map_floor, id in sources.items()
        ]}
    output = ROOT / "lib/operations/data"
    output.mkdir(exist_ok=True)
    (output / "nist-fire-model.json").write_text(json.dumps(model, indent=2) + "\n")
    for name, stations, floor in (
        ("cotton-stations", transfer["46"], "3F"), ("foam-stations", transfer["42"], "3F"),
        ("wood-stations", transfer["44"], "3F"), ("bacon-stations", transfer["09"], "2F"),
        ("toast-stations", transfer["06"], "2F"),
        ("wood-extended", extended_wood["44"], "3F"), ("wood-fan-extended", extended_wood["45"], "3F"),
        ("foam-weak", transfer["43"], "3F"),
    ):
        cases[name] = {"assignedFloor": floor, "profile": "transfer", "streams": [
            {"floor": floor, "station": station, "trial": trial.id, "label": trial.label,
             "frames": trial.frames.tolist(), "opticalFrames": trial.optical_frames.tolist()}
            for station, trial in stations
        ]}
    (output / "nist-fire-replays.json").write_text(json.dumps(cases, separators=(",", ":")) + "\n")
    print(json.dumps(model["evaluation"], indent=2))


if __name__ == "__main__":
    main()
