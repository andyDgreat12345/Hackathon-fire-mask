# Shenzhen rescue replay

Open Firemask Cloud and select **Shenzhen demo**. The route is `/shenzhen`.

Select a scenario and choose Play or Jump to SOS. The time slider advances one simulated second per sample. Switch between the Floor Lab median and AI. The browser requests each view from the hosted Sites Worker. Replaying a frame is deterministic, and acknowledging a test incident applies within that page session.

For live backend evidence, `benchmark-hosted.mjs` converts selected frames from the exact same scenarios to signed Firemask v2 reports. It registers only the synthetic device `SIM-SHENZHEN-01`, stores and reads back its samples, and checks exact SOS retries against the database. Send the authorized key map via the script’s hidden stdin prompt. The corresponding Vault key is `firemask_v2_shenzhen-demo-ingest`. The authenticated Firemask dashboard exposes the uploaded synthetic device alongside the existing records.

The demo uses the original Futian bounds and 1,521 restored GlobalBuildingAtlas footprints. See the [map data license](../../public/shenzhen/DATA-LICENSE.txt). Two placed demo towers use fictional floor profiles. Floor estimates use the team's original synthetic Floor Lab gradient booster and the same causal feature/calibration approach as its median baseline. The JSON export was checked against 30 Python predictions, including missing features. Reproduce it from the trusted local Floor Lab build with `export-floorlab.py`. The simulator has its own scenario data and compares it alongside the original held-out and stress statistics.

Use the timed exercise to measure how long a volunteer takes to interpret a fix from raw data or the dashboard. Export results and compare correct trials, reporting count, order, scenario and response times. Backend latency and drill times are measured separately.

Run local checks with `node --test tools/shenzhen/replay.test.mjs`.

## Evacuation exercise

Open **Evacuation** in Shenzhen. At +45 seconds, household 7A sends an SOS without a current location. At +70 seconds, household 3A is independently checked out with its mask still inside. At +130 seconds, a responder confirms contact with 7A and requests help. Select a household to highlight its current or aged floor range in 3D.

The panel and dispatch records are fixtures. The panel record includes the type, point, zone and timestamp from the published Shenzhen facilities IoT pattern. The simulated 119 record keeps an independent case ID and location. A same-building and time check proposes an association. Neither supplies the mask's floor.

**Incident desk → Send signed test SOS** uses the hosted v2 receiver. The dedicated simulation credential can only send fixture reports. The priority endpoint stores the report receipt and opens the incident in one database transaction. The source event remains identifiable across retries. Acknowledgement is an operator action after the case becomes visible. The earlier replay archive remains available.

The triage exercise presents six scripted cases. The raw and fused views are alternated, with a choice of starting view. The fused view comes from the same accountability logic as the roster. The answer key lists the supported action independently. Export JSON and compare the same cases across volunteers before making any time-savings claim. The floor benchmark shows total coverage, misses, unknowns, and mean range width.

The motion classifier is a threshold baseline on synthetic features. Future recorded walking, mask-only movement, stationary wear, and drop/offline examples can test a trained IMU classifier. A motion label alone never confirms someone's evacuation or need for assistance. The grade-referenced height and floor profile are synthetic. An authorized floor plan or surveyed profile is needed for field validation.
