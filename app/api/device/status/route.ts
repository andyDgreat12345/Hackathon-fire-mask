import {env} from 'cloudflare:workers';
import {handleDeviceStatus} from '../../../../lib/device-report';

export const dynamic = 'force-dynamic';
export async function GET(request: Request) {
  // HMAC status is scoped to this prototype; normal user read routes retain
  // their existing ChatGPT identity checks. Sites still requires its bearer.
  if (!env.DB) return Response.json({status: 'error', reason: 'database_unavailable'}, {status: 503});
  const secret = (env as unknown as {FIREMASK_DEVICE_SECRET?: string}).FIREMASK_DEVICE_SECRET ?? '';
  const result = await handleDeviceStatus(env.DB, request.headers.get('x-firemask-signature') ?? '', request.headers.get('x-firemask-time') ?? '', Date.now(), {deviceSecret: secret});
  return Response.json(result.body, {status: result.status, headers: {'cache-control': 'no-store'}});
}
