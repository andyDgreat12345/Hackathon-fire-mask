import type {FactoryDevice, FactorySnapshot} from '../factory-dashboard';

export const FACTORY_MASK_ID = 'FACTORY-01';

export function selectFactoryMask(value: unknown): FactoryDevice | null {
  if (!value || typeof value !== 'object') throw new Error('invalid_factory_snapshot');
  const snapshot = value as FactorySnapshot;
  if (snapshot.schema_version !== 'firemask-v2' || !Array.isArray(snapshot.devices)) {
    throw new Error('invalid_factory_snapshot');
  }
  const device = snapshot.devices.find(row => row?.device_id === FACTORY_MASK_ID &&
    (row.source_mode === 'gateway_live' || row.source_mode === 'device_live'));
  return device && typeof device.connection?.state === 'string' && Array.isArray(device.channels) ? device : null;
}
