import {env} from 'cloudflare:workers';
import {handleDeviceReport, readDeviceReportBody} from '../../../../lib/device-report';

export const dynamic = 'force-dynamic';
export async function POST(request: Request) {
  // Owner-private Sites outer bearer authentication remains enforced by the
  // hosting layer. Device HMAC permits only this single prototype write.
  if (!env.DB) return Response.json({status: 'error', reason: 'database_unavailable'}, {status: 503});
  const secret = (env as unknown as {FIREMASK_DEVICE_SECRET?: string}).FIREMASK_DEVICE_SECRET;
  if (!secret) return Response.json({status: 'error', reason: 'device_credential_not_configured'}, {status: 503});
  const parsed = await readDeviceReportBody(request);
  const result = parsed.ok ? await handleDeviceReport(env.DB, request.headers.get('x-firemask-signature') ?? '', parsed.body, Date.now(), {deviceSecret: secret}) : parsed.result;
  return Response.json(result.body, {status: result.status, headers: {'cache-control': 'no-store'}});
}
