"""Bounded USB setup for the identified Firemask firmware; never prints secrets."""
import argparse
import fcntl
import json
import os
from pathlib import Path
import select
import stat
import sys
import termios
import time

VERSION = 'firemask-wifi-0.1.0'
DEVICE = 'DEV-3DP-01'
PRIVATE = Path.home() / 'Library/Application Support/AgentDeck/Cloud/Firemask'
CLOUD_TARGETS = {
    'supabase': 'https://rwjegnjgjmbrbczzcirj.supabase.co/functions/v1/firemask-device/report',
    'sites': 'https://firemask-building-pilot.secretjam1.chatgpt.site/api/device/report',
}
STATUS_FIELDS = (
    'type', 'firmware_version', 'device_id', 'configured', 'wifi_connected',
    'clock_ready', 'phase', 'last_http_status', 'reports_acked_this_boot',
    'pending', 'dropped_reports', 'last_acked_seq', 'sensor_state',
    'sensor_status', 'sensor_part_id', 'sensor_opmode', 'raw_sample',
    'uptime_ms', 'wifi_status_code', 'persistent_stream_id',
    'last_queued_seq_this_boot', 'filesystem_ready', 'sequence_ready',
    'cloud_backend', 'cloud_endpoint',
    'firmware_build', 'sensor_configured', 'sensor_init_stage', 'sensor_init_count',
    'sensor_i2c_failures', 'sensor_last_register', 'sensor_last_io_result',
    'sensor_inactive_ms', 'sensor_aqi', 'sensor_eco2_estimate_ppm',
    'dns_result', 'dns_address_valid', 'dns_duration_ms', 'tls_error',
    'upload_duration_ms', 'upload_attempts', 'wifi_rssi_dbm',
    'free_heap_bytes', 'min_free_heap_bytes',
)


def cloud_target(status, expected_backend=None):
    """Recognize only fixed official targets; old firmware is the Sites build."""
    if status.get('firmware_version') != VERSION or status.get('device_id') != DEVICE:
        raise ValueError('Unexpected firmware identity; credentials were not sent.')
    if 'cloud_backend' not in status and 'cloud_endpoint' not in status:
        backend, endpoint = 'sites', CLOUD_TARGETS['sites']
    else:
        backend, endpoint = status.get('cloud_backend'), status.get('cloud_endpoint')
        if not isinstance(backend, str) or CLOUD_TARGETS.get(backend) != endpoint:
            raise ValueError('Unexpected cloud target; credentials were not sent.')
    if expected_backend is not None and backend != expected_backend:
        raise ValueError('Firmware cloud backend differs from the requested backend.')
    return backend, endpoint


def private_text(path):
    fd = os.open(path, os.O_RDONLY | getattr(os, 'O_NOFOLLOW', 0))
    try:
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077:
            raise ValueError('Credential file must be owned by you and private (0600).')
        if info.st_size > 4096:
            raise ValueError('Credential file is unexpectedly large.')
        return os.read(fd, 4097).decode('utf-8').strip()
    finally:
        os.close(fd)


class Serial:
    def __init__(self, path):
        self.fd = os.open(path, os.O_RDWR | os.O_NOCTTY | os.O_NONBLOCK)
        self.buffer = b''
        try:
            fcntl.ioctl(self.fd, termios.TIOCEXCL)
            attrs = termios.tcgetattr(self.fd)
            attrs[0] = attrs[1] = attrs[3] = 0
            attrs[2] = (attrs[2] & ~(termios.CSIZE | termios.PARENB | termios.CSTOPB |
                        termios.HUPCL | getattr(termios, 'CRTSCTS', 0))) | termios.CS8 | termios.CREAD | termios.CLOCAL
            attrs[4] = attrs[5] = termios.B115200
            attrs[6][termios.VMIN] = attrs[6][termios.VTIME] = 0
            termios.tcsetattr(self.fd, termios.TCSANOW, attrs)
        except BaseException:
            os.close(self.fd)
            raise

    def close(self):
        os.close(self.fd)

    def send(self, value):
        data = json.dumps(value, separators=(',', ':'), ensure_ascii=True).encode() + b'\n'
        if len(data) > 2048:
            raise ValueError('USB command is too large.')
        end = time.monotonic() + 5
        while data:
            remaining = end - time.monotonic()
            if remaining <= 0:
                raise TimeoutError('USB write timed out.')
            if select.select([], [self.fd], [], min(0.2, remaining))[1]:
                try:
                    data = data[os.write(self.fd, data):]
                except BlockingIOError:
                    pass

    def receive(self, predicate, seconds):
        end = time.monotonic() + seconds
        while time.monotonic() < end:
            while b'\n' in self.buffer:
                line, self.buffer = self.buffer.split(b'\n', 1)
                try:
                    item = json.loads(line)
                except (ValueError, UnicodeError):
                    continue
                if isinstance(item, dict) and predicate(item):
                    return item
            if len(self.buffer) > 8192:
                self.buffer = b''
            if select.select([self.fd], [], [], min(0.2, max(0, end - time.monotonic())))[0]:
                try:
                    chunk = os.read(self.fd, 4096)
                except BlockingIOError:
                    continue
                if not chunk:
                    raise OSError('USB disconnected.')
                self.buffer += chunk
        raise TimeoutError('No expected Firemask USB response before timeout.')

    def identity(self):
        # No credentials are sent until this exact application identifies itself.
        self.send({'command': 'status'})
        result = self.receive(lambda d: d.get('type') == 'firemask_status', 20)
        if result.get('firmware_version') != VERSION or result.get('device_id') != DEVICE:
            raise ValueError('Unexpected firmware identity; credentials were not sent.')
        return result

    def scan(self):
        self.send({'command': 'scan_wifi'})
        result = self.receive(lambda d: d.get('type') == 'wifi_scan' or 'error' in d, 25)
        if result.get('type') != 'wifi_scan' or not isinstance(result.get('networks'), list):
            raise ValueError('Wi-Fi scan is unavailable on this configured firmware.')
        return result['networks'][:30]


def safe_status(value):
    return {key: value[key] for key in STATUS_FIELDS if key in value}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--port', default='/dev/cu.wchusbserial310')
    parser.add_argument('--backend', choices=tuple(CLOUD_TARGETS),
                        help='Require this firmware backend before reading or sending credentials.')
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument('--status', action='store_true')
    mode.add_argument('--scan', action='store_true')
    mode.add_argument('--provision', action='store_true')
    parser.add_argument('--watch-seconds', type=int, default=35, choices=range(1, 61), metavar='1..60')
    args = parser.parse_args()
    serial = Serial(args.port)
    try:
        status = serial.identity()
        backend, endpoint = cloud_target(status, args.backend)
        result = {'firmwareIdentified': True, 'status': safe_status(status)}
        if args.scan or args.provision:
            wifi = json.loads(private_text(PRIVATE / 'device-wifi.json'))
            ssid, password = wifi.get('ssid'), wifi.get('password')
            if not isinstance(ssid, str) or not isinstance(password, str) or '\0' in ssid + password or not 1 <= len(ssid.encode()) <= 32 or not 8 <= len(password.encode()) <= 63:
                raise ValueError('Saved Wi-Fi configuration is invalid.')
            if not status.get('configured'):
                networks = serial.scan()
                matches = [n for n in networks if isinstance(n, dict) and n.get('ssid') == ssid and isinstance(n.get('channel'), int) and 1 <= n['channel'] <= 14]
                result.update(savedNetworkVisibleOn24GHz=bool(matches), networkCount=len(networks),
                              matchingChannels=sorted({n['channel'] for n in matches}))
                if args.provision and not matches:
                    result['provisioned'] = False
                    result['reason'] = 'saved_network_not_detected_on_2_4_GHz'
                    print(json.dumps(result))
                    return
            elif args.scan:
                result['scanSkipped'] = 'already_configured'
            if args.provision:
                key = private_text(PRIVATE / 'device.key')
                if len(key) != 64 or any(c not in '0123456789abcdefABCDEF' for c in key):
                    raise ValueError('Private cloud credentials have invalid lengths.')
                command = {'command': 'provision', 'ssid': ssid, 'password': password,
                           'cloud_backend': backend, 'cloud_endpoint': endpoint,
                           'device_key': key, 'epoch_ms': int(time.time() * 1000)}
                if backend == 'sites':
                    token = private_text(PRIVATE / 'sites.bearer')
                    if not 16 <= len(token.encode()) <= 256:
                        raise ValueError('Private cloud credentials have invalid lengths.')
                    command['site_token'] = token
                serial.send(command)
                ack = serial.receive(lambda d: d.get('provisioned') is True or 'error' in d, 10)
                if ack.get('provisioned') is not True:
                    raise ValueError('Device rejected provisioning; inspect local storage and lengths.')
                result['provisioned'] = True
                time.sleep(1)
        if args.watch_seconds and (args.provision and result.get('provisioned') or args.status):
            end = time.monotonic() + args.watch_seconds
            while time.monotonic() < end:
                serial.send({'command': 'status'})
                value = serial.receive(lambda d: d.get('type') == 'firemask_status', min(10, max(1, end-time.monotonic())))
                result['status'] = safe_status(value)
                if args.provision and value.get('reports_acked_this_boot', 0) > 0:
                    break
                time.sleep(min(2, max(0, end - time.monotonic())))
        print(json.dumps(result))
    finally:
        serial.close()


if __name__ == '__main__':
    try:
        main()
    except (OSError, ValueError, TimeoutError) as error:
        # Do not print untrusted serial bodies or credential parsing exceptions.
        print(json.dumps({'ok': False, 'errorType': type(error).__name__,
                          'message': 'Setup failed; check USB connection, firmware identity and private configuration.'}))
        sys.exit(1)
