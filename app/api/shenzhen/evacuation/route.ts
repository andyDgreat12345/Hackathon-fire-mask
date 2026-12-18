import { env } from "cloudflare:workers";
import { getChatGPTUser } from "../../../chatgpt-auth";
import {
  FACTORY_BASE, FactoryCloudError, factoryCanWrite, factoryRequest,
  factorySignature, readBrowserBody, validateBrowserMutation,
} from "../../../../lib/factory-cloud";
import { getScenario, replay } from "../../../../lib/shenzhen/replay.mjs";
import { makeWireReport } from "../../../../tools/shenzhen/wire-report.mjs";

export const dynamic = "force-dynamic";
const exerciseKey="evacuation-simulator";
const exerciseDevice="SIM-EVACUATION-01";
const json = (data: unknown, status=200) => Response.json(data, {status, headers:{"cache-control":"no-store"}});
const fail = (error: unknown) => error instanceof FactoryCloudError
  ? json({error:error.code}, error.status) : json({error:"cloud_unavailable"},503);

export async function GET() {
  const user = await getChatGPTUser();
  if (!user) return json({error:"authentication_required"}, 401);
  if (!factoryCanWrite(user,env)) return json({error:"operator_required"},403);
  try { return json(await factoryRequest(env,"/evacuation/cases")); }
  catch (error) { return fail(error); }
}

export async function POST(request: Request) {
  const user = await getChatGPTUser();
  if (!user) return json({error:"authentication_required"}, 401);
  if (!factoryCanWrite(user,env)) return json({error:"operator_required"},403);
  try {
    validateBrowserMutation(request);
    const input=await readBrowserBody(request);
    if (input.action==="ack" && typeof input.id==="string" && /^\d{1,18}$/.test(input.id)) {
      const actor="site-"+Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(user.userId))), b=>b.toString(16).padStart(2,"0")).join("");
      return json(await factoryRequest(env,"/admin/evacuation/ack","POST",{case_id:input.id,actor}));
    }
    if (input.action!=="test" || typeof input.run!=="string" || !/^[a-f0-9-]{36}$/.test(input.run) ||
      typeof input.time!=="string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(input.time) ||
      !Number.isFinite(Date.parse(input.time)) || Math.abs(Date.now()-Date.parse(input.time))>86400000) {
      return json({error:"invalid_exercise_request"},400);
    }
    const secret=env.FIREMASK_V2_EXERCISE_SECRET;
    if (!secret || !/^[a-f0-9]{64}$/.test(secret)) return json({error:"simulator_not_configured"},503);
    const scenario=getScenario("dropout")!;
    const frame=replay(scenario,scenario.sos,"median")!.frame;
    const packet=makeWireReport(frame,{time:input.time,streamId:"evac-"+input.run});
    packet.observations=[];
    packet.device_id=exerciseDevice;
    packet.issuer_id=exerciseKey;
    const body=JSON.stringify(packet), target="/sos";
    const signature=await factorySignature(secret,"POST",target,exerciseKey,"",body);
    const response=await fetch(FACTORY_BASE+target,{method:"POST",body,redirect:"error",signal:AbortSignal.timeout(10000),
      headers:{"content-type":"application/json","x-firemask-key-id":exerciseKey,"x-firemask-signature":signature}});
    if (![202,409].includes(response.status)) return json({error:"exercise_sos_not_received"},503);
    const acknowledgement=await response.json() as {status:string;device_id:string;stream_id:string;seq:number;server_received_at:string;source_mode:string;report_sha256:string};
    const digest=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(body))), b=>b.toString(16).padStart(2,"0")).join("");
    if (acknowledgement.source_mode!=="synthetic_fixture" || acknowledgement.report_sha256!==digest ||
      acknowledgement.status!==(response.status===202?"accepted":"duplicate") ||
      acknowledgement.device_id!==packet.device_id || acknowledgement.stream_id!==packet.stream_id ||
      acknowledgement.seq!==packet.seq || !Number.isFinite(Date.parse(acknowledgement.server_received_at))) {
      return json({error:"exercise_receipt_mismatch"},503);
    }
    return json({receipt:acknowledgement});
  } catch (error) { return fail(error); }
}
