import { getScenario, replay } from "../../../lib/shenzhen/replay.mjs";

export const dynamic = "force-dynamic";

export function GET(request: Request) {
  const query = new URL(request.url).searchParams;
  const scenario = getScenario(query.get("scenario"));
  const raw = query.get("step") ?? "";
  const step = Number(raw);
  const method = query.get("method");
  if (!scenario || !/^(0|[1-9]\d?)$/.test(raw) || step > scenario.seconds || (method !== "median" && method !== "ai")) {
    return Response.json({ error: "Invalid scenario, step or method" }, { status: 400 });
  }
  const data = replay(scenario, step, method);
  return Response.json(data, {
    headers: { "cache-control": "no-store" },
  });
}
