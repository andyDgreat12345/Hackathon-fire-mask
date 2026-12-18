# Firemask / SafeSix — Conrad Challenge cloud platform

**Competition dashboard:** [Open Firemask](https://andydgreat12345.github.io/Hackathon-fire-mask/conrad/)

**Product overview:** [Fire Guardians](https://andydgreat12345.github.io/Hackathon-fire-mask/)

Source baseline: hosted Site version 76 (commit 8be2b06d2845c4a23b372fd15071ffa0b66761ce), with the competition frontend and read-only API added.

The judges' dashboard uses the Futian district model and the Convention & Exhibition Center's detailed model. Five independently identified synthetic masks report position, height, air composition, SOS and heading. The cloud calculates location confidence, smoke regions, building evacuation state, per-mask route choices and compass-relative voice guidance. The NIST replay panel uses measured experimental datasets and reports both detections and false advisories.

## Demonstration

- Competition scenario: a repeating three-minute scenario based on 18 saved PostgreSQL frames, with five simulated device readings, paired smoke/heat detector events, individual guidance and a modeled all-clear. The dashboard labels the readings as synthetic. Each 10-second scenario frame holds the same pose and sensor values while the simulator samples it every two seconds. The six-second heading expiry still applies to the input. Voice plays on request from Building details. If the Supabase feed becomes unavailable, the competition page shows “Offline replay” and runs the same stored scenario locally while retrying the connection.
- Console feed: displays the existing five-mask operator-console stream with its original timestamps and incident latch. It is read-only. An offline sender produces a dated historical view with current guidance paused.
- Click Convention Center on the district map and open its building detail view. Switch floors, inspect the routes, select any mask and play the current voice instruction.
- Open NIST tests to compare controlled fires, cooking and steam. The probability model is experimental; field calibration and building-route validation remain outstanding.

## Deployment architecture

GitHub Pages serves the bundled frontend. Supabase/PostgreSQL stores the synthetic frames and the existing venue telemetry. A public, read-only Supabase Edge Function at
`https://rwjegnjgjmbrbczzcirj.supabase.co/functions/v1/firemask-conrad-demo?mode=demo`
reads server-side using the configured service credential, projects only the five synthetic devices and runs the same location, alarm, smoke, routing and voice logic as the private operator application. The `mode=live` variant reads the existing console stream. It never accepts writes. Anonymous callers cannot directly execute its new database RPC.

No production access tokens, passwords, operator user records or private database exports are included. The operator application, firmware, public building context, models, algorithms, migrations and tests are in this source snapshot. Authenticated management, uploads, and device ingestion stay on the separate operator deployment. The operator must supply their own hosting identity and production secrets for a fresh deployment. The checked-in .openai/hosting.json uses a placeholder for local builds.

## Reproduce

Node 24 is the tested runtime.

```sh
npm run install:ci
npm run test:operations
npm run build:judge
npm run build:judge-api
```

The static build is emitted in `judge-dist` and uses the deployed GitHub Pages base path. For a different repository, change the base in `judge/vite.config.mjs`. The original server and setup are described in [the hardware pilot notes](PILOT.md) and [the internal server guide](tools/internal-server/README.md).

Apply the [simulator sampling update](backends/supabase-v2/hosted-migrations/20261218172807_conrad_simulated_sample_cadence.sql) after the baseline. The competition database migration is [20261218000000_conrad_demo.sql](backends/supabase-v2/hosted-migrations/20261218000000_conrad_demo.sql); the edge implementation is [index.ts](backends/supabase-v2/functions/firemask-conrad-demo/index.ts). Deploy the bundled output as the `firemask-conrad-demo` Edge Function with `index.mjs` as its entry point. This public read endpoint accepts only GET and OPTIONS and derives its database credentials from the Supabase runtime. Configure an actual Supabase project and apply the existing migration history before the new migration. Set the frontend endpoint in `judge/main.tsx` to that project's function.

Context sources and license information are stored with the maps. OpenStreetMap contributor attribution is retained, and published/reconstructed building-plan evidence is identified in the interface. NIST replay results are laboratory evidence. Route geometry, simulated wearers and alarms are demonstration inputs and require field verification before emergency use.

Historical physical-device verification records are omitted from this public package. The implementation and reproducible test inputs remain included.
