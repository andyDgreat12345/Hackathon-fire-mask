# Supabase receiver — Firemask prototype

The **Firemask Building Pilot** project exists under SafeSix in Singapore
(`ap-southeast-1`), quoted at **$0/month**. Project ref:
`rwjegnjgjmbrbczzcirj`. This is for the older 3D-printed `DEV-3DP-01` prototype.

## Verified hosted state

- Migration `20261016000000_device_reports.sql` is applied.
- Edge Function `firemask-device`, version 3, is active.
- The existing board HMAC key is configured as `FIREMASK_DEVICE_SECRET`.
- A real authenticated `GET /status` returns HTTP 200, with the first actual queued board report. Signed `/snapshot` returns HTTP 200
  and the exact retained count; unsigned requests return 401.
- Hosted rollback-only checks passed for admission, duplicate/conflict handling,
  replay after pruning, RLS and role privileges. Fixture rows/checkpoints were
  rolled back. Public reads and RPC execution are denied.
- The security advisor reports only informational RLS-without-policy findings;
  these tables intentionally allow service access only.

Report endpoint:
`https://rwjegnjgjmbrbczzcirj.supabase.co/functions/v1/firemask-device/report`

The flashed ESP32 selects this endpoint and 30-second reporting, preserving its
existing private NVS setup. Wi-Fi and time synchronization succeed, but physical
HTTPS is intermittent. One actual queued report reached PostgreSQL at
16:49:24.915 UTC on October 16, and the board independently confirmed one
acknowledgement at sequence 1. Its sample is null/read_error and its original
timestamp is 15:04:37.326 UTC, so the snapshot correctly reports offline despite
recent cloud delivery. The latest subsequent board status still reports `-1`.
Sustained reporting, valid sensor output and battery-powered operation remain
unverified. WLAN troubleshooting is deferred at Andy's request.

SafeSix account reconnection is complete and verified. The first report arrived
after function version 3 was deployed. This timing alone does not establish the
cause of the earlier network failures.

## Request path and credentials

`ESP32 → certificate-verified HTTPS → HMAC Edge Function → PostgreSQL RPC`

The deployed function provides:

- `POST /report`: strict 12-field signed device report.
- `GET /status`: timestamped single-device HMAC status request.
- `GET /snapshot`: timestamped dashboard HMAC request, latest 40 reports and exact retained count.

The shared protocol bundle comes from the existing Site implementation. The
function validates HMAC, field bounds, sensor state and clock before database
access. SQL validates canonical text again and locks the stream checkpoint before
admission. Only an exact retained report receives a duplicate acknowledgement.
Pruning never deletes or lowers a checkpoint.

`verify_jwt=false` is intentional because requests use the device HMAC.
`SUPABASE_URL` and the modern `SUPABASE_SECRET_KEYS.default` stay in the function
runtime. Modern secret keys are sent only as `apikey`; a legacy service-role JWT
fallback also uses its Authorization header. Neither credential goes to the board
or browser. Supabase builds exclude the historical Sites bearer entirely.

## Active dashboard connection

The deployed function provides authenticated `GET /snapshot`: the latest 40 direct reports and
an exact retained count, without private canonical payloads or database keys. It
uses the separate signing domain `firemask-device-snapshot-v1`, fixed device ID
and strict timestamp within 60 seconds. Remote freshness uses 75/180-second
thresholds for the 30-second reporting cadence. Original sample time and server
receipt must both be recent; uploading a backlog cannot make the device live.

The server-only Site adapter is activated only by setting
`FIREMASK_SUPABASE_URL=https://rwjegnjgjmbrbczzcirj.supabase.co` in Site runtime
configuration. It reuses the Site's existing device secret. Existing real ChatGPT
identity checks run before remote access. Fetches are bounded, refuse redirects,
and fail closed. Failed refreshes retain and age the previous client response;
they never substitute old data as a healthy Supabase response. Historical D1 data
retains its source and separate freshness policy. Remote duplicate/rejection
counts are unknown, rather than invented.

The snapshot update is deployed as function version 3. A signed live request
returned HTTP 200 with one retained report; an unsigned request returned 401.
The existing owner-private Site now uses runtime environment revision 2 with the
exact Supabase URL enabled. Deployment
`appgdep_6ad255f939448191872455513a648f05` succeeded. The HMAC key remains
server-only and the user audience is unchanged. Browser rendering still requires
verifying the real signed-in owner session.

## Quota and retention

The current free plan includes 500 MB database space and 500,000 function calls
per month, and can pause after a week of low activity. One routine report every
30 seconds produces 86,400 reports per 30 days before retries and dashboard reads.
Local sensing still runs every second. Monitor actual storage/call usage.

`firemask_prune_reports()` removes at most 1,000 records older than seven days
based on trusted server receipt. Stream checkpoints remain permanent. The RPC is
prepared and tested, but **no pruning schedule exists yet**. Free-tier use is a
prototype choice and does not establish emergency-service availability or managed
backups.

Official references: [platform](https://supabase.com/docs/guides/platform),
[pricing](https://supabase.com/pricing),
[function authentication](https://supabase.com/docs/guides/functions/auth),
[regions](https://supabase.com/docs/guides/platform/regions).

## Local verification

From the Site project root:

```sh
node backends/supabase/build-protocol.mjs
# With @electric-sql/pglite installed, or FIREMASK_PGLITE_PATH pointing to its entry:
node backends/supabase/test-backend.mjs
node scripts/test-supabase-dashboard.mjs
```

Eleven backend checks pass using PGlite 0.5.10 and an HTTP adapter standing in for
PostgREST. The suite executes the actual migration, null/zero validation, strict
parsing, duplicate/conflict admission, uncertain committed responses, permissions,
retention, database reopen, signed snapshots and modern key headers. It has one
database connection; real multi-connection contention remains untested.

Ten dashboard checks and the unchanged D1 suites (11 legacy + 13 direct-device)
pass. Software tests use fixture credentials and cannot prove physical readings,
ESP32 reachability or post-unplug autonomy. See `verification.json` and
`../../operations/direct-device-verification.json` for exact scope.
