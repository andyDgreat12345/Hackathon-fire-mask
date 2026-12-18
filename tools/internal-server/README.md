# Internal Firemask server — prepared, not installed on the other Mac

The platform runs the same built application behind a local operator login. SQLite,
uploaded PDFs and source snapshots persist in a private local directory. Government
weather/context collectors run every five minutes even with the page closed. No GPU,
LLM account or Supabase account is required for those platform functions.

The factory receiver and historical mask labs retain their separate cloud contracts.
Their optional drawer remains disconnected unless existing dashboard credentials are
provided. Nothing turns a simulated mask into a physical measurement.

## Later installation

Use Node24 (tested major version) and the exact lockfile. From the source root:

```sh
npm run install:ci
npm run build
npm run setup:internal
npm run serve:internal
```

Setup asks for an operator username and a hidden password of at least12 characters.
It stores a salted scrypt password hash and random session secret in
`.firemask-server/admin.json` with file mode0600. It refuses to overwrite an existing
configuration. Keep this file private and outside source control. Setup itself was
exercised in a separate disposable test configuration.

Open `http://127.0.0.1:8788/shenzhen`. Sign in with the configured operator. Sessions expire
after eight hours, are revoked by sign-out, and do not survive a process restart. Failed
logins are rate-limited. Caller-supplied identity headers are stripped. API writes require
the same browser origin. No router or public network changes were made.

The default listener is loopback. For an eventual remote setup, put an authenticated HTTPS
reverse proxy in front and set `FIREMASK_ORIGIN` to its exact HTTPS origin. Do not publish
Miniflare's internal loopback port. Do not expose this HTTP listener directly to the public
internet. Remote access, HTTPS, reboot recovery, backups and power settings still need to
be tested on the target Mac; this task deliberately does not install there.

Configuration options:

- `PORT`: default8788.
- `FIREMASK_BIND`: default127.0.0.1.
- `FIREMASK_ORIGIN`: exact external origin, default derived from loopback/port.
- `FIREMASK_STATE`: private state directory; default `.firemask-server`.
- `FIREMASK_ADMIN_CONFIG`: optional absolute configuration path.
- `FIREMASK_PROJECT_ROOT`: optional absolute source/build root.
- `FIREMASK_V2_READ_SECRET` / `FIREMASK_V2_ADMIN_SECRET`: optional existing cloud-mask
  dashboard credentials, kept in environment only; not required for public data/uploads.

Migrations run once at startup; checksums reject changes to already applied migration
files. Stop the service before building/replacing its application files. A later app upgrade must keep the same state directory. Stop the server before
making a consistent backup of the entire state directory (database, documents and admin
configuration). Keep backup copies encrypted/private. A service manager, HTTPS deployment,
concurrent multi-operator roles and a restoration drill remain installation-stage work.

## Evidence workflow

1. Search/select a real building. Source-reported counts and heights are claims, not
   certified floor labels. Source discrepancies remain visible.
2. Upload CSV/JSON/GeoJSON building evidence. Preview validates the complete import before
   any write. Every row needs a source reference. Up to500 records/2MB per import.
   New polygons must be WGS84 inside the pilot box. Explicit other CRSs are rejected;
   convert GCJ-02/BD-09 before upload rather than relabeling coordinates.
3. Upload a supporting PDF to a selected building (5MB maximum). PDFs are stored and
   downloaded privately for review; automatic floor-plan extraction is not implemented.
4. Create an operator or clearly simulated report. At creation, the record pins the
   selected building evidence and available public-source timestamps/hashes/summaries.
5. Acknowledge, record response, record outcome, then close after review. Each step requires
   a note and expected revision. Exact retries do not duplicate audit events; changed or
   out-of-order retries fail. These steps do not dispatch119 or prove a rescue.
6. Export building CSV or full operational JSON, including source provenance and audit.

Uploaded claims stay unverified. Reported storey counts cannot establish actual floor
names, elevations, stairs, safe routes, or where someone is trapped. The floor-count
Random Forest failed its release criterion and is shadow-only. It cannot populate the
operational floor fields. See `../operations/TRAINING-EVALUATION.md`.

## Reproduce checks

```sh
npm run test:operations
node tools/operations/http-flow.mjs
```

The HTTP check creates a disposable operator/server, logs in, rejects forged identity and
cross-origin writes, previews/imports, stores/downloads a PDF, exercises the full incident
workflow and retries, exports, restarts, verifies persistence, signs out and removes its
own state. The source parser tests use dated actual public captures; network freshness is
checked separately. A passed software test is not external certification.
