# Firemask ESP32 firmware

For the **older 3D-printed prototype DEV-3DP-01**, not the newer factory mask.
The inspected chip is ESP32-D0WD-V3 with 4 MB flash. The compatible Arduino target
is `esp32:esp32:dfrobot_firebeetle2_esp32e:PartitionScheme=no_ota` using Espressif
Arduino core 3.3.12 and ArduinoJson 7.4.3. The exact printed board SKU remains
unconfirmed. No OTA updater is installed.

## Connections reconstructed from the installed firmware

| Part | Connection | Firmware behavior |
| --- | --- | --- |
| ENS160 | SDA 21, SCL 22; I2C address 0x53, part ID 0x0160 | Checked TVOC register reads and validity/status reporting |
| Ten addressable LEDs | GPIO 26; GRB, 800 kHz | >7,000 yellow; >10,000 red; amber blink for invalid sensor data |
| Buzzer | GPIO 14 | 587 Hz, 200 ms chirp each second above 10,000 |
| Computer setup | Upper USB-C on black main board | 115200 baud JSON status and private provisioning |

The TVOC thresholds and fixed 25°C/50% RH compensation inputs were reconstructed
from installed code. They are not calibrated fire thresholds or measured ambient
temperature/humidity. The old buzzer duration enum could not be resolved; the
200 ms nonblocking chirp is explicit prototype behavior. No CO, oxygen or other
sensor readings are invented.

## Direct cloud path

`ENS160 → ESP32 → 2.4 GHz Wi-Fi → Supabase HTTPS Edge Function → PostgreSQL → private dashboard`

The installed default transport targets the existing Firemask Supabase project.
Reports are sent every 30 seconds; local sampling stays at one second.
`backend_config.h` holds only the fixed public endpoint. Supabase builds exclude
Sites bearer loading, storage and headers. The previous Sites transport requires
an explicit compile-time selection. The dashboard snapshot route is deployed and activated; see the backend
verification record.

Local sensing and alarm timing run independently of the network task. Failed
sensor reads produce a null value and an explicit state. The device uses NTP,
certificate-verified HTTPS and HMAC signatures. It never follows redirects or
disables certificate verification. Public GTS Root R1/R4 trust anchors expire in
June 2036 and must be maintained before expiry or a server certificate-chain change.

Sensor setup uses reset → idle → fixed compensation → standard with settling
delays and mode readback. A successful mode readback establishes configuration;
readiness is observed separately. Inactive status alone never triggers a reset.
Persistent I²C, wrong-mode or device-error faults must last 30 seconds before
recovery; a later healthy active poll can also confirm configuration after a
transient initialization failure. Active warm-up/startup states remain uninterrupted. This follows
the manufacturer's [reference driver](https://github.com/sciosense/ENS160_driver/blob/master/src/ScioSense_ENS160.cpp)
and DFRobot's [20 ms mode settling](https://github.com/DFRobot/DFRobot_ENS160/blob/main/DFRobot_ENS160.cpp).
The driver reads DEVICE_STATUS first and, for a normal active NEWDAT result,
reads the full five-byte AQI/TVOC/eCO2 block. AQI outside 1–5 or an incomplete
read produces null/read_error. TVOC remains the cloud sample. AQI and eCO2 appear
in USB diagnostics only; eCO2 is a VOC-derived estimate, not a direct CO2 or CO
measurement. The signed cloud payload remains the existing strict 12 fields.

USB status adds the build label `ens160-recovery-dns-20261016`, initialization and
I²C fault counters, inactive duration, DNS result/time, secure-transport error,
POST-to-headers duration, RSSI and heap. The protocol firmware version stays
`firemask-wifi-0.1.0` for compatibility with the pinned receiver. DNS succeeds
only when the installed resolver returns exactly 1 and a usable address. The
client preserves the original hostname for SNI/certificate checks; TLS validation
is unchanged. A negative secure-transport error may include TCP/socket failures
and does not by itself establish a certificate failure.

Up to 128 immutable reports are queued on flash. Sequences reserve blocks of 256
in NVS before use; unused numbers are skipped after reboot. Only an exact
accepted/duplicate acknowledgement removes a report. Retry delay increases to
60 seconds. Invalid packets are quarantined with a 16-file cap; queue overflow
and rejected packets increment a durable drop counter. Later filesystem mount
failures do not trigger automatic formatting. This is bounded prototype storage,
not unlimited outage retention. Reports cannot be timestamped until the device
has a valid clock; after loss of power it needs time synchronization again.

The current chip does **not** support 5 GHz Wi-Fi or cellular by itself. A router
broadcasting both bands under one name can work through its 2.4 GHz radio. A
cellular phone hotspot also needs 2.4 GHz compatibility. A SIM slot in a later
mask requires identifying its actual modem and firmware interface before adding
a cellular transport. This firmware does not claim that hardware is present.

## Build and install

Keep a full, verified 4 MB flash backup before replacing the factory program.
Do not put backups, Wi-Fi passwords, Site bearer tokens or device keys in this
source tree. The firmware binary contains no provisioned credentials.

```sh
arduino-cli compile --fqbn esp32:esp32:dfrobot_firebeetle2_esp32e:PartitionScheme=no_ota \
  --build-path /private/build/directory firmware/firemask_esp32
arduino-cli upload --fqbn esp32:esp32:dfrobot_firebeetle2_esp32e:PartitionScheme=no_ota \
  --port /dev/cu.wchusbserial310 --input-dir /private/build/directory --verify
```

The Supabase schema and version 3 receiver are deployed. The same device HMAC
key is configured in its secret store and verified by an authenticated status
read. See `backends/supabase/README.md`. Preserve the existing D1 migrations for
the historical gateway path.

## Private local setup

```sh
python3 firmware/tools/wifi_setup.py --port 49216
python3 firmware/tools/provision.py --scan
python3 firmware/tools/provision.py --provision
python3 firmware/tools/provision.py --status --watch-seconds 10
```

The loopback setup form writes only to the user's private AgentDeck configuration
directory. The USB helper checks firmware identity and exact selected backend before sending credentials,
compares the saved SSID to a board scan, and refuses automatic provisioning when
it is not detected on 2.4 GHz. It prints status and a visibility result without
printing network names, passwords or cloud credentials. A scan does not prove
authentication or internet access.

Credentials are stored in device NVS after provisioning. Flash encryption and
secure boot are not enabled in this prototype. Keep the mask and raw backups
private; physical access may expose credentials. A production fleet needs
per-device credentials, revocation, secure provisioning, firmware updates and
separate cellular hardware support as applicable.

## Acceptance evidence

A successful compile and local database tests establish software checks. They
do not establish a physical sensor, internet access or operation without USB.
Require actual board status, a matching cloud receipt and fresh post-unplug
reports while battery powered before claiming autonomous operation.

## Latest physical observation

The `ens160-recovery-dns-20261016` build compiled (1,163,188 sketch bytes,
52,992 static RAM bytes) and uploaded at 115200 baud. Only the application at
0x10000 was written; its flash hash verified. Both existing full 4 MB backups and
the previous application binary were rehashed before upload. New full backup
reads at 460800 and 230400 failed with serial transfer errors; those partial
files are not verified backups. NVS and the filesystem were excluded from the
application write.

Fresh USB readback at 230,702 ms uptime confirms the build, one sensor
initialization, zero I²C failures, correct part ID 0x0160 and OPMODE 2. The chip
still reports inactive status 1 and a null sample. The previous reset loop is
removed; valid sensing remains unverified. Wi-Fi and clock are ready, DNS
resolution succeeds, but the secure connection is reset with error -80 after
about 299 ms. This is a secure-transport/socket error and does not identify
which network hop causes the reset. No new acknowledgement was seen in this
observation; earlier real cloud receipts remain stored. The flash queue remains
at its 128-report cap with durable drops recorded. A battery-powered cloud test
has not passed. See `operations/ens160-recovery-verification.json` and
`operations/direct-device-verification.json` for exact sanitized observations.

## Current prototype inventory and larger lamp

Andy describes this version as an air-quality sensor, LEDs, ESP32 board, lithium
battery, charging board and larger lamp described as smoke-penetrating. The
ENS160 and GPIO26 addressable LEDs are mapped in code. The recovered program
also configures GPIO14 as a buzzer output; a physically installed buzzer has not
been independently confirmed. `OUT+`/`OUT−` markings on the smaller USB-C board
are consistent with a charging/protection module's power outputs. Its exact
model, cell specification and power wiring remain unverified. Andy reports the larger lamp's red lead shares connections with the buzzer and
physical switch before the charging board, while its black lead runs to the
charging board. This suggests shared switched battery power; an ESP32 GPIO or
controllable driver connection is not established. This update adds no control
for that lamp. Charging need cannot be inferred from a null sensor reading.

## Recovery regression check

`firmware/tools/test_sensor_recovery.cpp` executes the actual recovery policy
header: uninterrupted inactive startup, sustained versus transient faults, retry
spacing, later active confirmation and unsigned millisecond rollover. It passed
with Apple clang and the MacOSX15.4 SDK; the default MacOSX27 SDK hit a local
linker incompatibility. Physical sensor activation is a separate check.
