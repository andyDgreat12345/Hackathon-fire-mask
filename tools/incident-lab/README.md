# Incident Lab

The private Shenzhen dashboard runs a bounded 20–50-mask software exercise in fictional
Tower A on a real Futian footprint map. Start once; the scheduler captures 24 frames,
persists raw data and outboxes, analyzes received records and saves a separate scorecard.
No physical mask, camera, secure-ranging hardware or real 119 feed is connected.

## Independent building checks (fusion v6)

Signatures establish key possession, not measurement truth. A mandatory building-zone
check now reads a **separate server context**, not packet sources. Private PostgreSQL
registries map an optical tag to a mask and a commissioned zone to floor labels. A fixed
building-fixture publisher takes only run/lease/tick, with no floor/range/zone arguments.
It reads neither mask measurements nor the model nor evaluator answer key. Published
observations, tick clocks and handoff records are immutable. RLS and explicit grants
exclude public/user access. Mask/anchor Ed25519 keys confer no database write privilege.
The service role and project administrator remain privileged: this is logical isolation
in one simulated cloud, not a physically or operationally independent installation.

`lab-building-observer.mjs` requires one fresh, scoped observation, the registered optical
tag/observer and a narrow commissioned zone. It compares candidate floor membership
without narrowing the model range. Stale/future, missing, mismatched, conflicting or broad
observations withhold current location. After an accepted zone, a changed zone requires
an independent, correctly scoped handoff observation. Unconfirmed movement is not an
accusation of fabrication. The observer cannot replace unavailable primary positioning.

All preceding height-reference, checkpoint-placement, challenge/identity and signature
gates remain mandatory. Only v6 positions advance trusted last-known evidence; prior
versions remain stored but their uncorroborated locations are withheld in map/case views.
A failed new check preserves the prior corroborated location and its capture time.
A valid mask-signed SOS still creates a durable case even with no corroborated location.
An unauthenticated SOS remains in the separate review list.

Choose **Authorized false data + independent building checks**, preferably 50 masks:

| Mask | Injected fault | Expected result |
| --- | --- | --- |
| LAB-05 | Mask and all anchors sign a coherent +8 m / floor-8 lie | Independent zone disagrees; 24 Unknown |
| LAB-10 | Observer five seconds old | 24 Unknown |
| LAB-15 | Other optical tag | 24 Unknown |
| LAB-20 | Missing observer | 24 Unknown |
| LAB-25 | Two conflicting zones | 24 Unknown |
| LAB-30 | Observer alone says wrong floor | 24 Unknown |
| LAB-35 | Observer zone spans ten floors | 24 Unknown |
| LAB-40 | Unconfirmed zone change after first frame | 23 Unknown; prior frame retained |
| LAB-45 | Future observer | 24 Unknown |
| LAB-50 | Wrong observed/commissioned zone | 24 Unknown |

At 50 masks: 239 expected fault abstentions. The signed-lie target has valid mask and
anchor signatures throughout; rejection therefore tests more than authentication.

## Data and evaluation

The simulator emits exact raw mask bodies and separate simulated height/checkpoint/range
sources. Distinct Ed25519 mask and anchor keys sign packet identity and range contexts.
`lab-auth.mjs` verifies public registry credentials, domain/role/run binding, expiry and
receipt-time revocation. Private fixture keys never enter browser responses or source.
They remain colocated with the privileged cloud simulator, not physical secure elements.

The worker fetches independent building observations alongside causal per-mask jobs.
Floor Lab runs on CPU; deterministic corroboration gates check its output. No LLM or GPU
has been added. Received SOS, original raw bodies and finished analyses persist privately.
GPS loss becomes Unknown with prior evidence; offline SOS is invisible until receipt;
scripted exits require a separate person-observer event. A mask location is not proof that
its assigned person is trapped, moving or rescued.

`lab-scorecard.mjs` uses a separately authored answer key, never model output as truth.
Its own signature audit consumes bounded 50-record proof pages. It independently checks
building observation binding, zone labels, time and continuity rather than trusting a
stored supported flag. It reports unknowns in the full denominator, coverage, floor-range
width, SOS completeness, exits and software timing. Same engineering author; no external
independent review. Timing is not firefighter response time or browser paint latency.

## Honest limits retained in tests

- If mask, anchors **and building observer consistently lie together from the start**,
  a wrong floor can still pass every live gate. The simulation answer key detects it;
  production has no such physical answer key. `test-building-observer.mjs` retains this
  negative result by explicitly compromising the isolated test observer authority.
- If the entire independent feed fails, all current floors become Unknown. Valid SOS
  still persists. This is reduced availability, not a corrected position.
- Handoffs lost during real movement cause conservative Unknown. Optical tag copying,
  occlusion, person/mask swaps, camera accuracy, physical surveys, relay resistance and
  maintenance/calibration are unvalidated. No safe escape route is certified.
- The separate noisy-ranging probe still returns five unnecessary Unknowns in 100 cases.
  Passing authored scenarios does not establish field reliability or 10,000-mask capacity.

Historical v25 evidence in `DEVICE-AUTH-CHALLENGES.json` showed that authorized mask and
anchor signers could emit 24 wrong ranges. The new separate-feed guard blocks that exact
case when the building observer remains honest. Earlier immutable reports are historical.

## Reproduce

```sh
FIREMASK_PGLITE_MODULE=/absolute/path/to/@electric-sql/pglite/dist/index.js \
FIREMASK_BUILDING_REPORT=/absolute/path/independent-checks.json \
node --test backends/supabase-v2/test-building-observer.mjs
```

Run the other `backends/supabase-v2/test-*.mjs` suites for height, checkpoint, authentication,
retention, API and earlier scenario regressions. `test-device-auth.mjs` uses real Ed25519
signatures and separately verifies Node crypto interoperability.

`verify-height-bridge.mjs http://127.0.0.1:PORT /absolute/evidence.json` runs 50 independent-
check masks, 20 authentication masks and 20 combined-fault masks through the production
Site Worker connected to `tools/pipeline/serve-qa.mjs`. Test identity is local-only.
`verify-hosted.mjs /absolute/evidence.json --masks=50 --scenario=independent_checks` takes
existing dashboard credentials through hidden stdin and observes the real scheduler.
Use a separate `--scenario=combined --masks=35` run for GPS/offline/conflict regression.
These verify HTTP/data flow; they do not prove browser rendering or owner sign-in.

Security remains owner-private Site auth, server-derived actor, same-origin mutations,
HMAC bridge, private RLS tables and invoker RPCs restricted to the service role. The actual
factory receiver retains its prior contract and is not silently converted to simulated
Ed25519 identities. Exact retries and changed-retry rejection remain tested.
