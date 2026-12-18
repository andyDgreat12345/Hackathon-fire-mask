#pragma once

#include <Arduino.h>
#include <Network.h>
#include <NetworkClientSecure.h>
#include <cstring>
#include "backend_config.h"

// Arduino-ESP32 3.3.12 NetworkManager::hostByName returns 1 on success or an
// EAI error. NetworkClientSecure's host overload tests only !result, so a
// nonzero DNS error can fall through with the still-unspecified address.
// Resolve once and require success; the IP+hostname overload preserves SNI
// and certificate hostname verification (libraries/Network*/src in that core).
class FiremaskCloudClient : public NetworkClientSecure {
 public:
  using NetworkClientSecure::connect;

  int dnsResult = 0;
  uint32_t dnsMs = 0;
  bool resolvedAddressValid = false;

  int connect(const char* host, uint16_t port) override {
    return connect(host, port, _timeout);
  }

  int connect(const char* host, uint16_t port, int32_t timeout) override {
    if (fd() >= 0) stop();
    dnsResult = 0;
    dnsMs = 0;
    resolvedAddressValid = false;
    if (!firemaskCloudTargetAllowed() || !host ||
        std::strcmp(host, expectedHost()) != 0 || port != 443 || timeout <= 0 ||
        _use_insecure || !_CA_cert) return 0;

    IPAddress address;
    const uint32_t started = millis();
    dnsResult = Network.hostByName(host, address);
    dnsMs = uint32_t(millis() - started);
    resolvedAddressValid = dnsResult == 1 && usableAddress(address);
    if (!resolvedAddressValid) return 0;

    setConnectionTimeout(uint32_t(timeout));
    return NetworkClientSecure::connect(address, port, host, _CA_cert, _cert, _private_key);
  }

 private:
  static const char* expectedHost() {
#if FIREMASK_BACKEND == FIREMASK_BACKEND_SUPABASE
    return "rwjegnjgjmbrbczzcirj.supabase.co";
#else
    return "firemask-building-pilot.secretjam1.chatgpt.site";
#endif
  }

  static bool usableAddress(const IPAddress& address) {
    if (address.type() == IPv4) {
      return uint32_t(address) != 0 && uint32_t(address) != UINT32_MAX && address[0] < 224;
    }
    if (address.type() != IPv6 || address[0] == 0xff) return false;
    for (int index = 0; index < 16; ++index) if (address[index] != 0) return true;
    return false;
  }
};
