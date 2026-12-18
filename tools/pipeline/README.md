# Automatic simulated-mask pipeline

Open the private dashboard at `/shenzhen`. **Cloud stream** is the default workspace.
Choose a scenario and click **Start cloud stream** once. The cloud sender keeps running
when this page is closed. There is no Replay step or manual Save SOS step.

Four bounded streams are available: stable location (21 samples), GPS loss at SOS
(29 samples), overlapping tower uncertainty (25 samples), and data collection
problems (25 samples). They stop after the
scenario, or expire after five minutes if delivery is interrupted. Stop prevents the
next send; an already in-flight packet can still finish.

## Data quality diagnostics

The same automatic worker saves `result.quality` (`data-quality-v1`) beside every
new floor assessment. It checks capture/fix times, delivery age, accepted-sequence
gaps, sender counters, sensor states, height/reference metadata and location jumps.
Seven earlier valid values for a channel enable a median/MAD change detector.
Eight unchanged non-battery values over at least six seconds produce a notice,
not a failure verdict. Normal battery plateaus are not treated as stuck sensors.
Firmware/adapter/device/stream boundaries reset the comparison scope.

Every finding includes code, severity, sample sequence/time, evidence, and a suggested
check. A bounded recent list stays visible in **Data quality and analysis** in the
Cloud stream. Older analyses without this field remain readable; a new run creates
the diagnostic results. Exports include the saved findings automatically.

These are documented rules and robust statistics. The learned model remains the
existing Floor Lab location estimator. There is no newly trained fault/fire model,
LLM call, rented GPU, automatic raw-data correction or automatic case resolution.
The thresholds are synthetic study settings; spikes can be real events, and flat
values can be legitimate. Flagged raw packets are retained unchanged. Rejected
payloads are still handled by the admission contract; they are not included in
accepted-input quality findings.

Choose **Data collection problems + SOS** for the built-in demonstration. Its source
injects flat TVOC, a 5000 ppb spike, warm-up/null values, stale fixes, the wrong height
datum, missing uncertainty, a delayed sample and sender drop counters. The analyzer
does not read the scenario label. Late samples retain their archived diagnostic
result even when current state correctly refuses to move backward. Use
`--scenario=quality --workflow` with the hosted verifier to check the saved evidence,
one SOS, retries and operator outcomes.

## Operator follow-up and closure

An SOS follows received → acknowledged → recorded outcome. After acknowledging,
choose **Record outcome**, select an observed outcome, and enter an evidence note.
Exit confirmation is an explicit operator observation and is never inferred from
movement, GPS, or the floor model. A resolved case can be reopened with a reason;
the original observation stays in the activity log. Repeating the exact operation
ID is idempotent; changing its contents is rejected. Only pipeline exercise cases
backed by an accepted synthetic packet can use this workflow.

**Download incident log** exports the current bounded snapshot and case histories
as JSON. The scope remains a software exercise. Database and ingest credentials
are not in the export. Case histories remain stored when a stream completes.

The workflow migration is `20261118140802_pipeline_case_workflow.sql`. After applying
it, deploy the receiver and the Site together. The new receiver route is the signed
`/admin/pipeline/case-action`; browser requests use the existing operator bridge.
`test-case-workflow.mjs` covers state transitions, preserved history, retry integrity,
source scoping and role isolation. Use the hosted verifier's optional
`--scenario=dropout --workflow` arguments to exercise closure and reopening on one
new server-run scenario. The final test outcome is recorded as test completed.

`serve-qa.mjs` serves the production build with the real receiver and isolated
PostgreSQL on loopback for manual UI QA. It injects a **local-only** test identity;
it never sends this identity or requests to the hosted Site. Shut it down after QA.
For the diagnosed local network route, see `tools/access/README.md`.

## Data flow

1. An authorized operator starts a server-side run in `fm_pipeline_runs`. The pending
   packet is persisted before transmission and deterministically serialized for retries.
2. The sender signs packets with the existing simulation-only device credential and
   calls the deployed `/reports` endpoint. Device, source, channel and rate gates stay
   in force. `FACTORY-01` remains disabled and is outside this pipeline.
3. `fm_pipeline_receive` commits the accepted input, processing job and synthetic SOS
   case in the same PostgreSQL transaction. Repeated packets produce one job and case.
4. The receiver schedules a queue drain using `EdgeRuntime.waitUntil`. A ten-second
   database scheduler also wakes the authenticated worker when work is due. It makes
   no Edge request when there are no due jobs or active runs. This path works while
   all browser pages are closed.
5. Jobs have leases, attempt limits and delayed retries. A worker compares horizontal
   uncertainty with the two fictional tower footprints, verifies the entrance reference,
   and runs the original synthetic Floor Lab AI and median baseline on earlier samples.
6. `fm_pipeline_estimates` preserves each result; `fm_pipeline_current` advances without
   allowing a delayed SOS to replace newer state. Case evidence joins the estimate for
   the original event. It cannot inherit measurements captured after that SOS.
7. The private Site reads `/pipeline/snapshot` through its signed server bridge.
   The browser polls saved results every two seconds. Reading never drives the sender,
   creates an incident, or runs inference. A current estimate expires after 15 seconds;
   aged last-known evidence remains amber. Acknowledgement is a separate operator action.

## Location contract and scope

The existing `firemask-v2` position object accepts optional `horizontal_uncertainty_m`
and `reference_id`. Previous packets remain valid. No-fix packets carry null values.
The pipeline requires horizontal uncertainty, entrance-relative height, vertical
uncertainty and a matching fictional entrance reference before estimating a floor.
Raw satellite altitude cannot substitute for entrance-relative height.

Profiles and reference IDs are in `fm_pipeline_profiles` with revision and provenance.
The two profiles match the existing 3D demo towers. The surrounding Futian footprints
do not contain verified interior floors. All streams and cases in this workspace are
synthetic; model uncertainty is calibrated on synthetic data. No physical location,
fire prediction, exit status, real 119 linkage or large-fleet capacity is established.

## Verification

`backends/supabase-v2/test-pipeline.mjs` exercises signed admission, queue leases,
abandoned-worker recovery, retry deduplication, GPS loss, retained floor evidence,
SOS acknowledgement and future-evidence exclusion through PostgreSQL/PGlite.
Its fixture helper advances only the isolated admission clock to avoid test sleeps.

`tools/pipeline/verify-hosted.mjs <absolute-evidence-file>` starts each of the three
cloud scenarios, observes the autonomous sender, checks persisted estimates, retries
the exact SOS bytes, rejects changed bytes, and acknowledges the case. It reads the
authorized key JSON from hidden stdin; never pass keys in arguments or files.

`tools/pipeline/verify-browser.mjs <absolute-output-directory>` drives the production
Site Worker, real signed receiver and isolated PostgreSQL from a desktop/mobile
browser. Its local-only test identity is never sent to hosted Sites. It checks that
readings and map updates continue with the page closed, and that the default view
makes zero requests to the scripted replay endpoint.

Apply the core SQL migration first, deploy the receiver and `firemask-pipeline`
function, then apply the hosted scheduler migration. The scheduler keeps its token
in Vault and calls one fixed private worker target. The worker stores only a token
hash for validation. New tables have RLS and no public/anonymous table access;
only the server's narrow RPC path is used. The security advisor's INFO notice about
RLS without browser policies is intentional for these server-only tables.
