# Futian building evidence acquisition

Scope: the existing 1,521 footprints in `[114.045,22.525,114.075,22.555]`.
This work acquires external source records; it does not train a model, survey buildings,
certify floor labels or edit the application.

## Completed official OpenStreetMap acquisition

`acquire_osm.py` requests four small geographic quadrants from the official
`https://api.openstreetmap.org/api/0.6/map` read endpoint, using HTTP gzip and two workers.
All four responses parsed as complete XML. Exact source way IDs joined 1,067 of the
existing footprints. There are 203 raw `building:levels` tags: 193 positive integer
storey counts and 10 literal `0` values kept as raw tags but excluded from positive
counts. 62 matched ways carry raw `height` tags. 361 carry a primary `name` tag.
The other 454 existing way IDs have no joined usable record in this current extract.

These are community-reported attributes, not government measurements or surveyed floor
plans. A storey count does not establish numbering, floor-to-floor heights, mezzanines,
basements, building entrances or rescue accessibility. Existing historical footprints
and current OSM objects can refer to different edits/geometry revisions. The output
preserves source URL, way version and edit time, and excludes editor names/user IDs.

OSM licensing: ODbL 1.0, © OpenStreetMap contributors. Four response hashes, byte sizes,
exact query URLs and footprint hash are included in the evidence JSON.

## GlobalBuildingAtlas LoD1 acquisition

Official dataset: `https://huggingface.co/datasets/zhu-xlab/GBA.LoD1`.
Immutable revision: `9da24b3a8dce436a7420d5c3589de718d7ba14d6` (metadata last modified
2026-03-31). File: `LoD1/asiaeast/e110_n25_e115_n20.json`, 574,922,429 bytes.
Official linked SHA256: `339ea68478ae6e743fae3e29dd8326e9e516121123a1610d88fe593d002d1065`.

The author's `produce_lod1.py` joins dictionary key `source + id + region`.
The literal keys in the source are lowercase `osm…CHN`; they are mixed with other source
families in recurring groups, not globally sorted, so numeric-key binary search is unsafe.
The first 46.8MB includes 23,458 OSM keys but none of the target footprint IDs.

A single proxied transfer was cancelled by HTTP/2. The proxied ranged transfer repeatedly
timed out. `acquire_gba_direct.py` resolves the official immutable URL through the local
proxy, then resumes non-overlapping ranges directly from its official CDN redirect. Each
response must match the requested Content-Range. The final assembled file must match
both size and official SHA256 before `lod-integrity.json` is created. The scripts do not
use the author's webviewer/WFS, which the author prohibits for automated extraction.

`extract_building_evidence.py --partial` scans complete source entries in acquired bytes
and emits `building-height-evidence.partial.json`. Partial counts are explicitly partial.
After full source integrity succeeds, run it without `--partial` to produce the final
`building-height-evidence.json`. It joins exact source identities, not nearest geometry.
`-999` and nonpositive source heights remain missing. The raw `var` field is retained. The primary paper defines it as variance across up to4
test-time-augmentation predictions, at the pixel that supplies the maximum height. It
measures model disagreement and is not calibrated confidence or a guaranteed error bound.
The paper reports an aggregate Asia height RMSE of5.9m; that is not validation of this
Futian subset or a per-building confidence interval. Imagery is primarily2019, supplemented
with2018, so a2026 retrieval is not a2026 physical survey. No floor count is inferred in this acquisition artifact.

GlobalBuildingAtlas heights are a published ML-derived product, not surveyed heights or
an official government building registry. GBA.LoD1 is CC BY-NC 4.0; footprint ODbL obligations
remain separate. The experiment is for noncommercial research/competition. This acquisition
does not grant a commercial deployment license. Retain the author's attribution and license
notice, including the warning about combining differently licensed products:
`https://github.com/zhu-xlab/GlobalBuildingAtlas`.

## Reproduce

Use Python 3; no extra Python packages are required. The download resolver uses the existing
local proxy at `http://127.0.0.1:58591`; the CDN transfer is direct. Reconfigure that address
for another machine. Source locations and output directories currently match this workspace.

1. `python3 acquire_osm.py`
2. `python3 acquire_gba_direct.py` (resumes existing byte ranges; exact final hash required)
3. `python3 extract_building_evidence.py`

The initial `lod-tile.json` is the 46,793,163-byte prefix from the interrupted source
transfer. On a fresh machine the script creates an empty prefix and requests all ranges from
byte zero. If a complete source already exists it rechecks SHA256 and skips downloading. Source fragments stay outside the application checkout.
No secret key, physical mask identity or private government feed is used.

## Final verified result

The complete574,922,429-byte source downloaded and its SHA256 matched the official linked
hash exactly:339ea68478ae6e743fae3e29dd8326e9e516121123a1610d88fe593d002d1065.
The final exact-ID join found1,521/1,521 usable positive model heights, with no missing
sentinel among these target records. The final artifact is `building-height-evidence.json`.
It exactly matches the previously extracted ROI records; acquisition status is now complete.

**Quality problem:** source coverage does not establish height accuracy. GBA heights in
this ROI range2.14–163.52m. Of62 matched OSM height tags,52 differ from GBA by more than10m.
Ping An North: GBA144.884m versus OSM599.1m. Ping An South: GBA88.257m versus OSM286m.
These comparisons are source disagreements, not independent ground-truth validation.
`height-source-comparison.json` preserves all62 comparisons. Do not turn GBA coverage
into a claim of correct floor identification, especially for tall buildings.

Indexed government/engineering references suggesting other storey counts for Ping An
were not retrievable as complete documents during this task, so they were not added
as verified building facts or used as training labels.

After final integrity verification, redundant range files and the interrupted prefix were
removed; the canonical source and complete OSM quadrant originals were retained.
