# Connect the factory Firemask

The private dashboard uses Supabase for device reports, observations, local events and maintenance records. The intended profile comes from the prototype list and slides. Device FACTORY-01 is reserved for a gateway connection and has intake disabled. DEMO-FACTORY-01 has a separate simulated source and key.

## Andy and David at intake

1. Photograph the board labels and record the exact MCU/module, PCB revision, firmware version, fitted sensors, and vendor-documented data interface. Request a sample payload and field definitions if the vendor provides a phone app or API. Keep a copy of the shipped firmware if the vendor supplies one.
2. Choose the connection supported by the actual hardware. For USB serial, BLE or a vendor API, use a trusted gateway that can read the documented interface and make outbound HTTPS requests. For a module that can sign HTTPS requests itself, register a separate direct-device identity using source mode `device_live`. Keep the mask’s local buttons, indicators and alerts on its own firmware.
3. Capture one bench payload. Use `templates/factory-mapping.template.json` to record field paths, units and states, and exercise the mapping offline with `map-capture`. Then adapt the documented transport into the report schema. The kit sends already-normalized reports and queues them durably. It does not implement a serial, BLE or vendor driver before the interface is identified.
4. Create a unique ingest key in Supabase Vault named `firemask_v2_<key-id>`. Register the confirmed hardware revision, issuer ID, key ID and supported channels through the signed `POST /admin/devices` operation. Use `gateway_live` for the reserved record. Enable only the channels present in the capture. Set `position_enabled` only for an actual, documented positioning source. Put the ingest secret in the gateway's private credential store.
5. Run a bench upload, compare values and units against the raw output, repeat the same report to verify deduplication, then test a disconnect and reconnect. Verify the dashboard shows a null value for a failed sensor and ages out old readings. Record the run before marking the integration validated.

ENS160 reports TVOC, equivalent CO₂ and AQI when supported by the fitted firmware. MAX30105 fields are raw optical counts. Ambient temperature and battery fields need a documented output and units. The positioning light is a local output. Filter dates in the dashboard come from maintenance entries.

## Sender commands

Use Node 22.13 or later. Run the CLI from the source directory. Generate and inspect a simulation fixture offline:

```sh
node integration-kit/cli.mjs make-fixture --out demo.json --case valid
node integration-kit/cli.mjs help
```

Set `FIREMASK_BASE_URL` to `https://rwjegnjgjmbrbczzcirj.supabase.co/functions/v1/firemask-v2`. Use the matching ingest key ID in `FIREMASK_INGEST_KEY_ID` and a private, permission-0600 secret file via `FIREMASK_INGEST_SECRET_FILE`. For a simulated upload, use the demo ingest key and `send-fixture`. For confirmed bench uploads, use `send-report --source-mode gateway_live --confirm-live-data` with the factory key. Both commands accept `--file` and `--spool-dir`. Use a different spool per device and stream; preserve it across restarts so uncertain sends can retry identical bytes. The receiver accepts fresh records no faster than once per second per device. Use a 5–15 second reporting interval for bench telemetry and respect retry responses.

The authenticated dashboard is the normal read path. The integration kit's headless `check-snapshot` accepts a separate dashboard read key for operator testing.

## Service endpoints

| Route | Credential | Purpose |
|---|---|---|
| POST /reports | Device ingest key | Submit one exact JSON report |
| GET /snapshot | Dashboard read | Device inventory, latest observations, events, faults and maintenance |
| GET /history?device_id=ID&limit=50 | Dashboard read | Latest 50 observations for a device |
| POST /admin/devices | Dashboard admin | Register or configure a device |
| POST /admin/maintenance | Dashboard admin | Record an inspection, battery check or filter replacement |
| POST /admin/faults/ack | Dashboard admin | Acknowledge an active fault |

Sign the UTF-8 bytes of `['firemask-v2-request', method, relativePathAndQuery, keyId, timestamp, sha256Hex(body)].join('\n')` with HMAC-SHA256. The secret is the ASCII 64-character hex string. Supply the lowercase hex signature as `x-firemask-signature` and the identifier as `x-firemask-key-id`. Leave the timestamp blank for device uploads. Dashboard and admin calls use `x-firemask-time` in UTC ISO 8601 with milliseconds, within 60 seconds of server time. A 202 means accepted. A 409 is a successful duplicate only when the acknowledgement's device, stream, sequence, source and exact body digest all match. Admin retries reuse the same operation ID and payload.

The prototype service keeps up to 1,000 reports and 500 events per device, and the dashboard displays the latest 50 observations. Review retention before collecting sustained test data.
