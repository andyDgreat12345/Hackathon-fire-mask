#include "../firemask_esp32/sensor_recovery.h"
#include <cassert>
#include <cstdio>

int main() {
  FiremaskSensorRecovery sensor;
  assert(sensor.shouldInitialize(0));
  sensor.afterInitialize(100, true);
  // An inactive but readable STANDARD sensor must never enter the old 5s loop.
  for (uint32_t now = 1000; now < 3600000; now += 1000) {
    sensor.observeFault(now, false);
    assert(!sensor.shouldInitialize(now));
  }
  sensor.observeFault(3600000, true);
  assert(!sensor.shouldInitialize(3629999));
  assert(sensor.shouldInitialize(3630000));
  sensor.observeFault(3630000, false);
  assert(!sensor.shouldInitialize(3630000));
  sensor.observeFault(3640000, true);
  sensor.observeFault(3641000, false);
  sensor.observeFault(3642000, true);
  assert(!sensor.shouldInitialize(3671999));
  assert(sensor.shouldInitialize(3672000));
  sensor.afterInitialize(3672000, false);
  assert(!sensor.shouldInitialize(3701999));
  assert(sensor.shouldInitialize(3702000));
  sensor.confirmConfigured();
  assert(!sensor.shouldInitialize(3702000));
  // Timer arithmetic must survive the Arduino millis() wrap.
  sensor.afterInitialize(UINT32_MAX - 10000, true);
  sensor.observeFault(UINT32_MAX - 1000, true);
  assert(!sensor.shouldInitialize(28998));
  assert(sensor.shouldInitialize(28999));
  std::puts("PASS sensor recovery: boot, uninterrupted startup, sustained fault, transient recovery, retry rate and timer wrap");
}
