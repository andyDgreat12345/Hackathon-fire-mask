import {createDeviceHandler} from './handler.mjs';

// These stay inside Supabase. Never put a service/admin key on the ESP32.
let secretKey = '';
try {secretKey = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}').default ?? '';} catch { /* Fail closed below. */ }
const handler = createDeviceHandler({
  projectUrl: Deno.env.get('SUPABASE_URL') ?? '',
  serviceKey: secretKey || Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '',
  deviceSecret: Deno.env.get('FIREMASK_DEVICE_SECRET') ?? '',
});
Deno.serve(handler);
