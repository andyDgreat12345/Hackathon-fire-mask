import { env } from "cloudflare:workers";
import { getChatGPTUser } from "../../../app/chatgpt-auth";
import { loadActiveDashboardData } from "../../../lib/supabase-dashboard";

export const dynamic = "force-dynamic";

export async function GET() {
  const user = await getChatGPTUser();
  if (!user) {
    return Response.json({ error: "authentication_required" }, { status: 401, headers: {"cache-control": "no-store"} });
  }
  try {
    const data = await loadActiveDashboardData(env, Date.now());
    return Response.json({
    device: data.device,
    live: data.live,
    last_live_receipt: data.lastLiveReceipt,
    last_live_server_receipt: data.lastLiveServerReceipt,
    events: data.events,
    totals: data.totals,
    totals_scope: data.storage ? "legacy_d1_only" : "d1",
    ...(data.storage ? {storage: data.storage, live_candidates: data.liveCandidates} : {}),
    per_source: data.perSource,
    value_unverified: true,
    note: "Raw ENS160 TVOC wire integers. Not calibrated ppb, not a safety or fire prediction. Device validity unverified.",
    }, {headers: {"cache-control": "no-store"}});
  } catch (error) {
    return Response.json({error: error instanceof Error && error.message === "database_unavailable" ? "database_unavailable" : "dashboard_unavailable"}, {status: 503, headers: {"cache-control": "no-store"}});
  }
}
