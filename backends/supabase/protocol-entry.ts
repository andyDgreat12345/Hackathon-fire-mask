// Bundle the authoritative existing protocol for the Deno function. Do not
// maintain a second, subtly different copy of the ESP32 validation rules.
export {
  DEVICE_FIRMWARE_VERSION, DEVICE_REPORT_MAX_BYTES, canonicalDeviceReport,
  canonicalDeviceStatus, readDeviceReportBody, sensorConsistency,
  validateDeviceReport, DEVICE_STATUS_CLOCK_SKEW_MS,
} from '../../lib/device-report';
export {validateHostClock, PINNED_DEVICE_ID} from '../../lib/ingest';
export {verifySignature, computeLiveStatus} from '../../lib/wire';
