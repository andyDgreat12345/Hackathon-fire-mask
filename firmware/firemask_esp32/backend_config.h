#pragma once

#include <cstdint>
#include <cstring>

// Public transport selection only. No credential belongs in this header.
// The default build targets Supabase. A Sites build must explicitly define
// FIREMASK_BACKEND=FIREMASK_BACKEND_SITES in its compiler flags.
#define FIREMASK_BACKEND_SUPABASE 1
#define FIREMASK_BACKEND_SITES 2
#ifndef FIREMASK_BACKEND
#define FIREMASK_BACKEND FIREMASK_BACKEND_SUPABASE
#endif

#if FIREMASK_BACKEND == FIREMASK_BACKEND_SUPABASE
static constexpr char FIREMASK_CLOUD_BACKEND[] = "supabase";
static constexpr char FIREMASK_CLOUD_ENDPOINT[] = "https://rwjegnjgjmbrbczzcirj.supabase.co/functions/v1/firemask-device/report";
#elif FIREMASK_BACKEND == FIREMASK_BACKEND_SITES
static constexpr char FIREMASK_CLOUD_BACKEND[] = "sites";
static constexpr char FIREMASK_CLOUD_ENDPOINT[] = "https://firemask-building-pilot.secretjam1.chatgpt.site/api/device/report";
#else
#error "Select FIREMASK_BACKEND_SUPABASE or FIREMASK_BACKEND_SITES."
#endif

static constexpr uint32_t FIREMASK_SAMPLE_INTERVAL_MS = 1000;
static constexpr uint32_t FIREMASK_REPORT_INTERVAL_MS = 30000;

// Fail closed if a selected backend is accidentally paired with another
// origin/path. Endpoint overrides and custom domains are not supported.
static inline bool firemaskCloudTargetAllowed() {
#if FIREMASK_BACKEND == FIREMASK_BACKEND_SUPABASE
  return std::strcmp(FIREMASK_CLOUD_BACKEND, "supabase") == 0 &&
    std::strcmp(FIREMASK_CLOUD_ENDPOINT, "https://rwjegnjgjmbrbczzcirj.supabase.co/functions/v1/firemask-device/report") == 0;
#else
  return std::strcmp(FIREMASK_CLOUD_BACKEND, "sites") == 0 &&
    std::strcmp(FIREMASK_CLOUD_ENDPOINT, "https://firemask-building-pilot.secretjam1.chatgpt.site/api/device/report") == 0;
#endif
}
