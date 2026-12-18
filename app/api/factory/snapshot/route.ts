import { env } from "cloudflare:workers";
import { getChatGPTUser } from "../../../chatgpt-auth";
import { factoryRequest, FactoryCloudError } from "../../../../lib/factory-cloud";
export const dynamic="force-dynamic";
export async function GET(){
  if(!await getChatGPTUser())return Response.json({error:"authentication_required"},{status:401});
  try{return Response.json(await factoryRequest(env,"/snapshot"),{headers:{"cache-control":"no-store"}});}
  catch(e){return Response.json({error:e instanceof FactoryCloudError?e.code:"cloud_unavailable"},{status:e instanceof FactoryCloudError?e.status:503,headers:{"cache-control":"no-store"}});}
}

