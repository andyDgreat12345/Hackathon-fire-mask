# NIST fire probability replay

The dashboard replays three measured channels: optical beam obscuration (%/ft), carbon monoxide (ppm), and air temperature (°C). It scores trailing 15-second medians relative to a per-trial baseline. The TN 1947 room files include both raw and smoothed obscuration variants, so the pipeline derives obscuration consistently from the recorded transmission over five feet. V2 uses shallow boosted trees on current levels and 25-, 100-, and 250-second exponential averages and their differences. It fits the probability calibrator on separate experiments. A reconstructed V1 logistic model supplies the reference comparison.

- **Fit:** TN 1947 room groups G1–G3, 53 experiments. SFG1T1 lacks CO and is excluded.
- **Calibration:** G4, 18 experiments. Fit and calibration balance the two classes and give each experiment within a class the same weight.
- **Development comparison:** Model and replay cutoff choices used whole-group cross-validation on G1–G4. The selected advisory point reduced cooking flags from 10 to 4 out of 47 development cooking experiments, while flagging all 24 development fire experiments. Final coefficients use G1–G3 and final calibration uses G4.
- **Regression benchmark:** G5, 18 experiments. G5 was reported in the V1 release and kept out of V2 model selection. V2 issues an advisory at or above 60% with a smoke rise of at least 0.06 %/ft for 25 seconds. V1 holds 70% for 15 seconds. The smoke-only reference uses 0.5 %/ft for 15 seconds. These are experimental evaluation cutoffs.
- **Transfer checks:** FR 4019 MHN11, MHN12, and MHN24 before pasta is added. The original eight transfer trials and nine additional trials use the first ten minutes. The loader reads each station's paired photoelectric and CO channels and aligns the separate temperature probe by timestamp. Photoelectric equivalent extinction is converted to an equivalent %/ft. Instrumentation differs from TN 1947. Shower condensation remains untested.

## Station corroboration

The previous transfer replay used only FR 4019 station A. That station's processed CO rise was zero for MHN40, MHN42, and MHN44. For MHN46, the complete station A windows had only one joint smoke-and-model window, short of the advisory hold. Other stations recorded sustained co-located smoke and CO in the foam and cotton experiments.

V3 keeps the fitted room classifier and tests a separate distributed evidence rule on the transfer recordings. An advisory requires at least one station meeting the paired room corroboration rule and sustained CO responses at three distinct stations on the same floor, including the paired station. Thermal readings provide shared context. Transfer advisories leave the fire floor unknown. The additional experiments were excluded from fitting and probability calibration. Each replay uses actual time-aligned station recordings.

## Weak-CO smoke investigation

V4 separately aligns optical windows to the FR 4019 timestamps. A station needs fresh optical observations and at least seven qualifying five-second windows within the last minute. The replay threshold is a rise of 0.4 equivalent %/ft above that station's baseline. Two distinct optical stations must qualify on the same floor. When fewer than three stations support CO, the dashboard displays a smoke investigation with the optical station IDs. This status carries no fire advisory or inferred fire floor. Missing CO stays missing, so an optical station can contribute even if its gas reading is absent.

The ten-minute transfer benchmark is fixed. MHN44 and MHN45 also have separate twenty-minute replays, matching the time the hot plate was energized in TN 1455-1 §6.4.2. The fallback first reported the extended wood trials at 17:15 and 19:15. It also reported MHN43, a weak-CO foam trial, at 3:30. Cooking can qualify for optical investigation, so replay evidence still needs review. MHN09 bacon retains the fire advisory from the CO branch and produces no optical investigation during the ten-minute test.

The room probability applies to the test model and its balanced fire/nuisance mix. Field prevalence, instrument placement, building airflow, and sensor calibration can change it. Replay floor assignments represent simulated instrument placements. A room-replay floor requires the local model and smoke criteria plus CO at least 2.5 ppm above baseline for ten seconds. The floor label is withheld when eligible floors are separated by fewer than ten probability points. The replay uses a read-only endpoint.

Run the version-pinned training code with a local data cache. It downloads absent files from NIST, verifies SHA-256 hashes, and regenerates the tracked model and replay series.

```sh
python -m pip install -r tools/fire-probability/requirements.txt
python tools/fire-probability/train.py /path/to/nist-cache
node --test tools/operations/nist-fire-replay.test.mjs
```

Sources: [NIST TN 1947 room data](https://www.nist.gov/el/fire/engineered-fire-safety/data-smoke-alarm-performance), [NIST FR 4019](https://www.nist.gov/el/nist-report-test-fr-4019), [TN 1455-1 §6.3.8 boiling sequence](https://www.nist.gov/system/files/documents/2017/04/28/NIST_TN_1455-1_Feb2008.pdf#page=219), [TN 1455-1 §6.4.2 wood-smolder timing](https://www.nist.gov/system/files/documents/2017/04/28/NIST_TN_1455-1_Feb2008.pdf#page=229).
