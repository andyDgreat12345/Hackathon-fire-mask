# Analysis and data-quality design

November 18 update: the original rules below now run alongside a trained CPU
anomaly model in synthetic-only shadow mode, a versioned operator review ledger,
guarded dataset exports and structured evidence briefs. See
[Learning implementation and evaluation](../learning/README.md) for the current
model, held-out results and physical-data boundaries. This document describes
the rules baseline and its original next-stage proposal.

The operational goal is to explain which observations can support an estimate,
which need review, why, and what evidence would resolve the uncertainty.

## Current implementation

The worker saves three separate outputs for each accepted input:

1. The original packet, its signed receipt/digest, source mode, sequence and timestamps.
2. The existing learned Floor Lab height estimate, geometric building candidates,
   median baseline, reference/profile versions and current/last-known evidence.
3. `result.quality`, version `data-quality-v1`: advisory data checks with supporting
   values and suggested next checks. These are rules and robust statistics, not a
   newly trained sensor-fault model.

```mermaid
flowchart LR
  R[Signed raw packet] --> V[Contract checks]
  V --> S[Supabase input and durable queue]
  S --> L[Floor Lab and geometric location]
  S --> Q[Data diagnostics]
  L --> E[Saved evidence and map]
  Q --> E
  E --> H[Operator review and outcomes]
```

The diagnostics cover channel states, unusual changes against a causal median/MAD
baseline, repeated non-battery values, capture/fix time mismatches, late delivery,
accepted-sequence gaps, sender backlogs/drop counters, reference/datum/uncertainty
problems, position jumps and disjoint AI/median floor ranges. Repeated values are
informational: stable conditions and integer rounding can be legitimate. The
position-speed envelope is a review setting, not a physical validity certificate.

Only earlier packets in the same device/source/stream and matching firmware/adapter
are used for statistical comparison; the comparison window resets after an uptime
restart. A channel needs seven earlier valid values before change detection.
Recent findings are bounded by code/channel and 24 sequence steps. Archived results
retain individual findings, including late samples that do not advance current state.
The packet-history count in the UI is not a count of independent calibration trials.

Every finding carries a code, severity, packet sequence/time, channel if relevant,
observed values, a review threshold or context when applicable, and a suggested
check. Sensor-quality flags annotate the reading. The original value is retained,
SOS case creation is independent, and floor availability continues to follow the
existing location evidence gates. No automatic numerical correction is performed.

Payloads rejected by the contract are outside the accepted-input diagnostics.
Authenticated rejection records and failed raw-frame mappings are a separate next
step, with bounded retention and no credentials in the audit records.

## What the new scenario demonstrates

**Data collection problems + SOS** runs 25 samples: flat TVOC, a 5000 ppb spike,
warm-up/null readings, an old position fix, a height reported in mean-sea-level
metres instead of entrance-relative metres, missing horizontal uncertainty, a
delayed timestamp and a sender drop counter. The analyzer does not read the
scenario label. The SOS remains independently stored, and recovery does not erase
the recently observed problems. These are deliberately constructed examples,
not evidence of general fault-detection accuracy.

## Next learning stage

Create a reviewed dataset linked to input IDs and raw capture files. Each reviewed
window needs the device/firmware/sensor configuration, units and calibration
reference, expected collection state, an independently observed label, and who
reviewed it. Useful labels include normal variation, warm-up, disconnected sensor,
timestamp/mapping error, transport delay, verified sensor fault, real environmental
change, and insufficient evidence. An AI's own flag is not a ground-truth label.

Use entire held-out sessions/devices/days rather than randomly splitting adjacent
rows. Measure false warnings per device-hour, fault-type recall, detection delay,
unscorable windows and operator review burden. Compare a learned challenger with
the current rules and median/MAD baseline before allowing it to change operator
recommendations. Keep separate fault and environmental-event hypotheses.

Candidate implementations after data collection:

- [scikit-learn IsolationForest](https://scikit-learn.org/stable/modules/generated/sklearn.ensemble.IsolationForest.html)
  for an offline anomaly-score baseline on window features.
- [River HalfSpaceTrees](https://riverml.xyz/latest/api/anomaly/HalfSpaceTrees/)
  for a streaming challenger. Its documented feature-range assumptions and limits
  need explicit handling; online adaptation should not absorb unresolved incidents
  into a normal baseline.

No Python model service, new learned fault detector or external model API is
deployed in this increment. The existing JavaScript CPU worker is sufficient for
the current diagnostics and existing floor model.

## Optional language layer

An LLM can later turn verified findings into an operator brief or maintenance
report. Give it a bounded structured evidence bundle and require references to
packet IDs/times, profile revisions and operator observations. Separate measured
facts, inferred location, suspected causes and missing evidence. Its prose should
not become a replacement measurement, a calibration label or an automatic SOS
closure action. A failed summary service must not interrupt ingestion or analysis.

More useful near-term outputs are a per-device collection report, a missing-data
report, a reference/profile mismatch checklist, and an incident brief showing the
last reliable evidence and unresolved questions. Add these from the saved evidence
before expanding into real fire prediction or occupant route guidance.
