#pragma once
#include <cstdint>

// Inactive status alone is not evidence that mode configuration failed.
// Preserve continuous warm-up; recover only from a sustained bus/mode/error fault.
class FiremaskSensorRecovery {
 public:
  static constexpr uint32_t RETRY_MS = 30000;
  bool configured = false;
  bool attempted = false;
  bool faultPending = false;
  uint32_t lastAttempt = 0;
  uint32_t faultSince = 0;

  bool shouldInitialize(uint32_t now) const {
    if (attempted && uint32_t(now - lastAttempt) < RETRY_MS) return false;
    return !configured || (faultPending && uint32_t(now - faultSince) >= RETRY_MS);
  }
  void afterInitialize(uint32_t now, bool ok) {
    attempted = true;
    lastAttempt = now;
    configured = ok;
    faultPending = false;
  }
  void confirmConfigured() {
    configured = true;
    faultPending = false;
  }
  void observeFault(uint32_t now, bool fault) {
    if (!configured || !fault) { faultPending = false; return; }
    if (!faultPending) { faultPending = true; faultSince = now; }
  }
};
