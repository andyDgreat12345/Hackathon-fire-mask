# Firemask operational data and analysis

The main private site now opens `/shenzhen`: one building map and incident log, uploads,
and source/capability evidence. Historical simulation tooling is under `/engineering`;
the device receiver is under `/devices`.

Actual public weather feeds use the fixed URLs in `lib/operations/public-feed-parsers.mjs`.
They parse JSON data envelopes without eval, preserve original source times and hashes,
and cache the last good result. Failures remain cached/stale states; they do not become
zero warnings or zero fires. NASA EONET is regional curated context, not indoor detection.

The building catalog includes1521 exact-ID height matches and193 positive community
storey counts. Full GBA source size/SHA256 and OSM request hashes are preserved in
`fixtures/building-height-evidence.json`. The source imagery is mainly2019/2018, not a
current survey. Reported heights are preferred for visualization when present; raw AI
heights remain inspectable and discrepancies are flagged.52/62 paired heights differ
by more than10m. Application warning thresholds are explicit diagnostics, not accuracy
confidence bounds.

Rebuild the catalog from frozen source evidence:

```sh
python3 tools/operations/build-catalog.py --evidence tools/operations/fixtures/building-height-evidence.json
```

The floor-count learner is a fixed CPU Random Forest fitted to115 community labels,
calibrated on39, tested once on39. It failed the90% coverage gate. Operational inferred
counts are therefore Unknown; research estimates remain inspectable. JavaScript inference
checks raw feature ranges, converts to float32 and traverses128 portable trees.

To reproduce training in a separate output directory, install the pinned research
requirements in an isolated Python environment, then:

```sh
python tools/operations/train-floor-count.py --output /absolute/new-research-output
```

Do not change frozen validation artifacts or promote a replacement model by looking at
held-out results. New deployment approval needs independent building evidence, suitable
splits, explicit coverage/width/availability criteria and physical validation.

See DATA-FEEDS.md, DATA-ACQUISITION.md and TRAINING-EVALUATION.md for exact sources, source
limitations, training results and licenses. The full raw575MB source is retained outside
the repository; the source ZIP contains only the exact pilot-area evidence and hashes.
Research height data is CC BY-NC4.0; footprint/count data retains ODbL obligations. The
current package is a noncommercial research demonstration, not a commercial license grant.

## Two floor predictions

`/shenzhen` → **Floor predictions** links the selected real footprint to two
explicitly different outputs. `planning_prediction` exposes the frozen CPU model's
count and research range only for admissible, non-conflicting features. It does not
populate operational `levels`/`floors`; its held-out release criterion still failed.

`POST /api/operations/prediction` is an authenticated operator simulation interface,
not a replacement for the signed mask/anchor/observer pipeline. It accepts only
`source_mode: simulation` and `SIM-` identities. A sample contains capture/reference
UTC timestamps, entry-relative height/uncertainty, separate simulated reference
height/uncertainty, calibration, GPS state and SOS intent. Both declared bounds are
retained. Missing/stale/future data, lost/ambiguous GPS, channel disagreements,
missing geometry or overly wide candidates withhold the current floor.

A referenced uploaded `floor_profile` can supply ordered `{label,bottom_m,top_m}`
intervals, `profile_datum: entry_relative_m`, and declared `profile_uncertainty_m`
from0–5m. Profiles remain unverified source claims. Without a profile the system
requires reported storeys plus compatible height, uses a uniform-storey hypothesis
and ±20% total-height sensitivity, and returns illustrative indices, not actual
numbered floor labels. It never uses a failed AI count as wearer geometry.

`evaluate` makes no database writes. `record_sos` recomputes the analysis server-side
and stores a simulation case, immutable raw inputs/digest, building/profile evidence,
analysis and available public-source context. An Unknown location does not prevent
valid simulated SOS storage. Exact retries preserve the original case/analysis even
if the building profile changed; changed-input reuse of the same UUID is rejected.

The UI generates a simulated sample every5s while open. Teal boxes show the current
height interval on a footprint-centred diagram; after GPS loss an amber box may show
the previous illustrated interval, explicitly historical. XY/building assignment is
operator-assumed, not measured GPS. The2D fallback keeps results in text.

Common height bias, incorrect uploaded profiles, real indoor positioning and physical
calibration remain unresolved. No output is rescue-approved. These changes neither
retrain nor weaken the existing signed telemetry/independent-observer guards.

Verification: `node --test tools/operations/*.test.mjs`, TypeScript/build, followed
by `node tools/operations/http-flow.mjs` **after** the build has completed. HTTP tests
use an isolated internal server/store and clean up test accounts/state afterward.
Do not rebuild while the HTTP restart test is running.
