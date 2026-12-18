"""Export the team's trusted synthetic Floor Lab bundle as inert JSON."""
import argparse
import hashlib
import json
from pathlib import Path

import joblib
import numpy as np
import pandas as pd

parser = argparse.ArgumentParser()
parser.add_argument('lab', type=Path)
parser.add_argument('--output', type=Path, default=Path('lib/shenzhen'))
args = parser.parse_args()
path = args.lab / 'artifacts/synthetic_model.joblib'
digest = hashlib.sha256(path.read_bytes()).hexdigest()
# Loading a pickle can execute code. Only the verified team artifact is supported.
assert digest == 'b8121de675754dc4e37cdd44689b3b21c472a96808cce1bb00620e031c23a88b', 'Unexpected Floor Lab artifact'
bundle = joblib.load(path)
assert bundle['synthetic_training'] is True
model = bundle['model']
assert model.n_trees_per_iteration_ == 1

trees = []
for (tree,) in model._predictors:
    assert not tree.nodes['is_categorical'].any()
    trees.append([
        float(n['value']) if n['is_leaf'] else
        [int(n['feature_idx']), float(n['num_threshold']), bool(n['missing_go_to_left']),
         int(n['left']), int(n['right'])]
        for n in tree.nodes
    ])

artifact = dict(source='Fire Mask Floor Lab', training='synthetic', source_sha256=digest,
                features=bundle['feature_names'], base=float(model._baseline_prediction[0, 0]),
                ai_multiplier=bundle['interval_multiplier'], median_multiplier=bundle['median_interval_multiplier'],
                minimum_width=bundle['minimum_interval_halfwidth_m'], trees=trees)
(args.output / 'floor-model.json').write_text(json.dumps(artifact, separators=(',', ':')) + '\n')
metrics = pd.read_csv(args.lab / 'artifacts/metrics.csv')
metrics = metrics.loc[metrics.method.isin(['median_verified', 'ai_verified']) & metrics.scenario.eq('all')]
(args.output / 'floor-benchmark.json').write_text(metrics.to_json(orient='records', indent=2) + '\n')

# Deterministic probes include missing model features.
rng = np.random.default_rng(610)
values = [[float(x) if rng.random() > .15 else None for x in row]
          for row in rng.normal(14, 10, (30, len(bundle['feature_names'])))]
frame = pd.DataFrame(values, columns=bundle['feature_names'], dtype=float)
results = model.predict(frame).tolist()
(args.output / 'floor-model-probes.json').write_text(json.dumps(dict(values=values, results=results)) + '\n')
