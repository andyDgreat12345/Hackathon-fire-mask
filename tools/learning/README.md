# Learned analysis and reviewed data

The worker automatically saves a learned anomaly score, feature provenance, quality
rules and a referenced evidence brief alongside every new analysis. The model is a
**synthetic-only shadow model**. It does not change floors, open/close SOS, diagnose
a sensor fault, or establish physical/fire accuracy.

## Reproduce the model

Use Python 3.12 and an isolated environment, with the pinned packages in
`requirements-lock.txt`. Run from the Site checkout:

```sh
node tools/learning/generate-dataset.mjs ../Learning-Lab
python tools/learning/train.py --data ../Learning-Lab/training-fixtures.jsonl --output ../Learning-Lab/model --scope synthetic
node tools/learning/evaluate-export.mjs ../Learning-Lab/training-fixtures.jsonl
python tools/learning/test-training-gate.py
```

The generator creates 5,040 synthetic windows: 90 training sessions, 30 validation
sessions and 60 final test sessions. The final test seed was reserved after feature
design; earlier development results remain separate. All splits contain independent
whole sessions. No labels, scenario names or session IDs are model features.

The feature module is shared by dataset generation and the deployed worker. It
uses causal 12-packet windows with channel values/changes/ranges, sensor availability,
fix/receipt ages, uncertainty, queue/drop counters, height speed and cadence. Missing
features are represented by a zero plus a separate missing indicator; raw values
are never filled or corrected. Device/source/stream/firmware/adapter boundaries
and restarts reset compatible history. Receipt history is separate from raw packets.

Two candidates are fitted on CPU: normal-only IsolationForest and a supervised
RandomForestClassifier. Selection and thresholds use validation only. The selected
random forest's portable JS scores match 120 independent Python probes exactly.
The new model is called `synthetic-anomaly-forest-v1`; it scores unusual patterns,
not a calibrated fault probability. Training and validation data hashes, dependencies,
seeds, model kind and thresholds are included in the exported model.

`evaluation.json` preserves each candidate's validation/test metrics and the current
rules baseline. `combined-evaluation.json` compares both on the same 12-packet target.
The combined research flag detected 323/360 injected-change windows and flagged
0/900 normal windows on the final synthetic test. It missed 37 changed windows.
The model alone detected 236/360; the windowed rules detected 240/360. These results
justify retaining both methods for research, not promoting this model over the rules.
Zero observed synthetic false positives does not establish a zero physical warning rate.

## Review workflow

In the dashboard, choose a reading under **Review and label readings**. Selection is
pinned while editing, so live updates cannot silently change the packet being labeled.
Save a label and evidence note. Approval for dataset export also requires a reference
capture/calibration ID and hardware revision. Synthetic data stays synthetic even
when an operator approves it. Corrections append reviews; recent revisions stay visible.

The server derives the actor and review origin. Requests cannot alter source mode.
Operation IDs make exact retries idempotent and reject changed content. Automated
verification reviews cannot approve training data. Private RLS tables and invoker RPCs
keep direct browser access disabled.

The approved export is cursor-paged with an `as_of_review_id` snapshot. Later
corrections do not change a dataset while it is downloading. Rows contain input IDs,
raw digests, feature versions/vectors, source mode, review IDs, labels and references.
Only approved, scorable operator reviews are exported; old analyses without compatible
features need a newly captured window. The source distinction is carried into every row.

```sh
python tools/learning/train.py --data firemask-reviewed-dataset.json --output reviewed-model --scope physical
```

Physical training rejects synthetic inputs, generated labels, missing approval,
missing references and missing hardware revisions. It also requires independent
training/validation/test sessions. No physical training dataset exists yet; the
factory device remains outside this synthetic pipeline.

## Evidence brief and verification

Briefs are structured templates over saved facts, with device/stream/sequence/time
references, model/profile versions and missing evidence. They are labeled as saved
sample-time evidence, so an aged brief cannot masquerade as a current fix. No LLM
or external model API is called. A future language layer can consume this evidence
bundle without becoming a new measurement or training label.

The hosted verifier supports `--scenario=quality --workflow --learning`. It exercises
automatic scoring, SOS, evidence references, review revisions, retry integrity and
rejection of automated approval. It labels hosted verification records as verification,
never as human review. Positive operator-approval/export tests use isolated PostgreSQL
and a local-only test identity.
