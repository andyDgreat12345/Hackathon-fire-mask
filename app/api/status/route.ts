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
    return Response.json(data, {headers: {"cache-control": "no-store"}});
  } catch (error) {
    return Response.json({ error: error instanceof Error && error.message === "database_unavailable" ? "database_unavailable" : "dashboard_unavailable" }, { status: 503, headers: {"cache-control": "no-store"} });
  }
}
