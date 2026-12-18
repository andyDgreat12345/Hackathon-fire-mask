# Firemask cloud platform

Start with [the Conrad Challenge release guide](README.md) for the competition deployment and source layout. The following historical notes document the early sensor-ingestion pilot.

# Firemask — private building pilot

A small demonstration for the **older 3D-printed prototype**, assigned software ID `DEV-3DP-01`. The location is fictional: Demo Building / Demo Room.

```
ENS160 → ESP32 Wi-Fi firmware → Supabase Edge Function → PostgreSQL
ENS160 → legacy USB firmware → Mac gateway → Sites/D1 (historical path)
Supabase + historical D1 → owner-private dashboard
```

The USB gateway requires a connected, awake Mac. Direct Wi-Fi firmware can report without the Mac once the device has its network and private cloud credentials. Source code, a local test, deployment and a physical unplugged test are separate evidence; do not infer one from another. Phone Bluetooth connectivity is not implemented.

## What the data means

The legacy firmware emits a decimal ENS160 TVOC getter value (the library documents ppb) without verified validity or error handling. The new Wi-Fi firmware checks the part ID, status, validity and read lengths and reports a null sample when invalid. Physical behavior and calibration still need separate verification. A zero does not establish clean air, working calibration, or safety. There are no measured temperature, humidity, CO, or oxygen values in this wire protocol. See [firmware setup and hardware mapping](firmware/README.md).

Every record is explicitly unverified. `live_esp32`, `live_usb`, `recorded_capture`, and `synthetic_fixture` remain separate sources. Legacy USB reports receive their ID and host clock from the gateway. Direct Wi-Fi reports contain the firmware's assigned ID, clock, ENS160 part ID and status. HMAC authenticates the credential holder; it does not establish sensor calibration or safety.

The display says recent/stale/offline based on **both** the original report time and the trusted server receipt. Uploading old queued data or a fresh fixture never makes the physical mask appear live. The dashboard fetches updates every 15 seconds, has a Refresh button and independently ages its connection status each second even when a refresh fails. A recent connection can have no valid sensor sample; the sensor state and missing data are displayed explicitly.

## Direct Wi-Fi report contract

The historical Sites transport uses `POST /api/device/report`, which requires the private Sites bearer in `OAI-Sites-Authorization` plus `x-firemask-signature`, a SHA-256 HMAC using the existing `FIREMASK_DEVICE_SECRET`. The body is limited to 2,048 bytes and contains exactly these fields:

```json
{"device_id":"DEV-3DP-01","stream_id":"unique-boot-stream","seq":1,"source_mode":"live_esp32","raw_sample":null,"sensor_state":"not_found","sensor_status":null,"sensor_part_id":null,"firmware_version":"firemask-wifi-0.1.0","host_received_at":"2026-10-16T12:00:00.000Z","uptime_ms":1000,"dropped_reports":0}
```

This is a protocol example, not a physical report. The signing text joins the following values with LF and has no final LF: `firemask-device-report-v1`, device ID, stream ID, sequence, source mode, raw token (or literal `null`), host time, sensor state, status byte (or `null`), part ID (or `null`), firmware version, uptime, dropped report count.

Stream IDs use 1–80 ASCII letters, digits, `.`, `_`, `:`, or `-`; sequences are positive safe integers. UTC times require milliseconds and `Z`; future claims beyond five seconds are rejected. A normal report requires an actual ASCII integer token in 0–65535, ENS160 ID `0x0160`, active and new-data status bits, no error bit and normal validity bits. Other states use a null sample: `warming_up`, `initial_startup`, `invalid_output`, `read_error`, `not_found`, or `no_new_data`. A successful zero remains an unverified actual zero; a failed read never becomes zero.

Reports are persisted in `device_reports`, separate from legacy `events`. An atomic insertion admits only a sequence greater than the persistent maximum for its device and stream. A `202 accepted` or exact persisted `409 duplicate` echoes device ID, stream ID and sequence; firmware must match all three before acknowledging its queue. Changed content at an existing sequence and older unused sequences return 422. Database uncertainty returns retryable 503. The legacy gateway endpoint rejects `live_esp32` claims.

`GET /api/device/status` supports headless verification for this single prototype. It requires the private Sites bearer, `x-firemask-time` as strict UTC milliseconds within 60 seconds of server time, and HMAC in `x-firemask-signature` over `firemask-device-status-v1\nDEV-3DP-01\n` followed by that timestamp. It returns only the latest direct report, its freshness and unverified marker. Existing dashboard and history routes continue to require a real ChatGPT user identity.

## Run on this Mac

Requires Node 24.5 or newer (built-in SQLite and proxy support), Python 3, and the WCH USB serial port. Use the upper USB-C connector on the black main board, not the blue charging module. The receive-only helper opens the serial port exclusively, configures 9600/8N1, and sends no commands or firmware. No deliberate DTR/RTS toggles are issued; OS/port opening effects have not been electrically measured.

```sh
node gateway/gateway.mjs \
  --port /dev/cu.wchusbserial310 \
  --endpoint https://firemask-building-pilot.secretjam1.chatgpt.site/api/gateway/ingest \
  --device-id DEV-3DP-01 \
  --stream-id prototype-usb-01 \
  --secret-file "$HOME/Library/Application Support/AgentDeck/Cloud/Firemask/device.key" \
  --sites-token-file "$HOME/Library/Application Support/AgentDeck/Cloud/Firemask/sites.bearer" \
  --spool-dir "$HOME/Library/Application Support/AgentDeck/Cloud/Firemask/gateway" \
  --duration-ms 30000
```

This is a bounded 30-second run, not an installed background service. Reuse the same stream ID and spool directory to preserve sequence numbers and unsent data. A stream's source is immutable. Do not delete its SQLite database and reuse its old stream ID: choose a new unique ID if intentionally starting a new stream.

The gateway respects explicit HTTPS proxy environment variables or the currently enabled macOS HTTPS proxy. This Mac requires its existing proxy to reach the private Site; system settings and TLS certificate validation are preserved.

Only counters are printed. Secrets are read from local files, never placed in the URL, source, database, or console. The Site bearer is sent only to the exact configured private Site ingest URL; requests do not follow redirects. The separate device key signs each envelope. Cloud runtime needs `FIREMASK_DEVICE_SECRET` set to the same key. Read routes also require a real signed-in ChatGPT visitor; a service bearer alone does not grant a dashboard user identity.

On a retryable network/server/authentication failure, data stays in the bounded SQLite queue. Only an exact accepted/duplicate response acknowledges an event. Invalid frames are rejected locally and exact input bytes are retained in a bounded journal. Sampling is at most one upload per second by default, with explicit skipped/overflow/rejection counters. Journal/spool limits bound retained payload bytes, not total SQLite/WAL filesystem overhead.

For a recorded capture, replace `--port ...` with `--capture /path/to/capture --source recorded_capture`. For synthetic input use `--stdin --source synthetic_fixture`. Neither mode can claim `live_usb`.

## Verification

```sh
node --test gateway/test/gateway.test.mjs
node scripts/test-d1.mjs
node scripts/test-device-d1.mjs
npm run db:generate   # only when intentionally changing schema
node <sites-plugin>/scripts/build-site.mjs
```

Actual results on 2026-10-16:

- 10/10 gateway tests passed: abrupt process death/reopen, atomic queue acknowledgement with concurrent enqueue, sequence/counter/source persistence, byte-for-byte raw capture including partial/non-ASCII input, HMAC forwarding, exact bearer target, finite EOF and offline backlog.
- 11/11 real local Miniflare D1 checks passed: authorization, stored measurement readback, out-of-order rejection, concurrent duplicate acceptance exactly once, source immutability, database outage retry, invalid/future timestamps, stale/fixture display, database persistence and replay rejection after worker restart.
- 13/13 direct-device Miniflare D1 checks passed: null sensor data, strict signed metadata and status, exact replay acknowledgement, atomic concurrency and persistent ordering, status authentication and clock bounds, outages, body limits, dashboard union and worker restart. These checks use fixtures, not physical sensor evidence.
- Official Sites five-stage production build passed.

A focused independent GPT-6.1 Sol review found no launch blockers and independently reran the original 9 gateway cases. A later proxy regression brings the gateway suite to 10 cases.

Earlier physical/cloud verification on 2026-10-16: 14 actual USB samples accepted by the owner-private cloud, including recovery of 7 readings held during the original network block. Cloud backlog reached zero. Replaying a physical event returned 409 with its original persisted server receipt. Six hosted authorization/persistence checks passed. The user confirmed the dashboard opens. These were bounded Mac gateway tests; that gateway was stopped before replacing the board firmware.

Direct-device work on 2026-10-16: a fresh 4 MB flash backup was verified before installing the reconstructed firmware. Firmware identity and ENS160 part ID were read back from the board. The saved SSID was detected on 2.4 GHz channel 6; provisioning, Wi-Fi association and time synchronization succeeded in the initial test. The board then received HTTP 403 from the cloud host and acknowledged zero reports. A direct Mac request also receives a Cloudflare block page. The deployed authenticated status route works through this Mac's existing proxy and confirms no direct report has arrived. No autonomous cloud upload or battery-powered unplug test is claimed. Sensor inactive-status recovery was added after the physical test; see the separate direct-device verification record for the final observation.

The installed firmware targets the actual Supabase project in SafeSix,
Singapore, quoted at $0/month. Routine reports run every 30 seconds, local sensing
every second. The latest `ens160-recovery-dns-20261016` build removes repeated
sensor resets, reads status before the full AQI/TVOC/estimated-CO2 block, and
adds USB diagnostics without changing the signed cloud protocol. Application-only
flashing and hash verification passed at 115200 baud after long backup reads hit
serial errors. Existing full backups and the previous firmware were rehashed.

Fresh readback confirms one sensor initialization, zero I²C failures and correct
part/mode, but the ENS160 still reports inactive with a null sample. DNS succeeds;
the secure connection resets with -80 before HTTP. Earlier actual queued reports
reached Supabase and were acknowledged; the new build's bounded observation saw
no new acknowledgement. The 128-report queue is retained. Valid sensing, sustained
uploads and battery-powered operation remain unverified. The larger lamp's
control is not mapped; Andy's description suggests a shared switched battery
rail. See the internal recovery verification record
and [hardware mapping](firmware/README.md).

The [Supabase receiver](backends/supabase/README.md) is deployed with a private
device secret, service-only database access and persistent replay protection.
Function version 3 serves signed status and dashboard snapshot requests: real
HTTP 200 checks returned the first board report; unsigned snapshots return 401.
SafeSix reconnection is verified. The existing owner-private dashboard is deployed
with runtime revision 2 and its Supabase URL activated. Hosted SQL checks passed
inside a rolled-back transaction; no fixture reports remain. Eleven local
embedded-PostgreSQL checks, ten dashboard checks, all 24 existing D1 checks and
the production build pass. Browser verification with the actual owner identity
and sustained/battery-powered device reporting remain separate gates.

Local tests use an isolated fixture key and temporary databases, not production credentials or physical sensor evidence. Local and hosted D1 databases are separate. See `operations/verification.json` for publication and physical-test results when recorded; creation of a Site or a passing build alone is not deployment evidence.

## Cloud storage

`.openai/hosting.json` binds `DB` to D1 and preserves the existing Site project ID. `db/schema.ts` and generated Drizzle SQL are schema-only; request handling creates the fictional metadata only after successful HMAC verification. No secret is stored in D1. Event insertion and replay checkpoint updates share a D1 atomic batch; the sequence/source predicate is part of the insert. Uncertain database outcomes return retryable 503. Only exact persisted duplicates receive a 409 acknowledgement.

This pilot is not an emergency alarm service or a government/fire-station integration.
