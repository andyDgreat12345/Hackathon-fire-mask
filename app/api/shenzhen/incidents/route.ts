import { env } from "cloudflare:workers";
import { getChatGPTUser } from "../../../chatgpt-auth";
import { FactoryCloudError, readBrowserBody, validateBrowserMutation } from "../../../../lib/factory-cloud";
import { listIncidents, saveIncident, validIncidentId } from "../../../../lib/shenzhen/incident-store";

export const dynamic = "force-dynamic";
const json=(data:unknown,status=200)=>Response.json(data,{status,headers:{"cache-control":"no-store"}});

export async function GET(){
  const user=await getChatGPTUser();
  if(!user) return json({error:"authentication_required"},401);
  if(!env.DB) return json({error:"database_unavailable"},503);
  try { return json({incidents:await listIncidents(env.DB,user.userId)}); }
  catch { return json({error:"database_unavailable"},503); }
}

export async function POST(request: Request){
  const user=await getChatGPTUser();
  if(!user) return json({error:"authentication_required"},401);
  if(!env.DB) return json({error:"database_unavailable"},503);
  try {
    validateBrowserMutation(request);
    const payload=await readBrowserBody(request);
    if(!validIncidentId(payload.id) || typeof payload.action!=="string" ||
        (payload.action==="open" && typeof payload.scenario!=="string")) return json({error:"invalid_request"},400);
    const result=await saveIncident(env.DB,user.userId,payload.id,payload.action,
      typeof payload.scenario==="string" ? payload.scenario : undefined);
    return json(result.incident ? {incident:result.incident} : {error:result.error},result.status);
  } catch (error) {
    if(error instanceof FactoryCloudError) return json({error:error.code},error.status);
    return json({error:"database_unavailable"},503);
  }
}
