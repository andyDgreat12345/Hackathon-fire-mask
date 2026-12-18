import { env } from "cloudflare:workers";
import { getChatGPTUser } from "../../../chatgpt-auth";
import { factoryRequest, FactoryCloudError } from "../../../../lib/factory-cloud";
export const dynamic="force-dynamic";
export async function GET(request:Request){
  if(!await getChatGPTUser())return Response.json({error:"authentication_required"},{status:401});
  const params=new URL(request.url).searchParams;const device=params.get("device_id")||"";
  if(!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/.test(device))return Response.json({error:"invalid_device"},{status:400});
  const raw=params.get("limit")||"50";if(!/^\d{1,3}$/.test(raw)||Number(raw)<1||Number(raw)>50)return Response.json({error:"invalid_limit"},{status:400});
  try{return Response.json(await factoryRequest(env,"/history?device_id="+encodeURIComponent(device)+"&limit="+Number(raw)),{headers:{"cache-control":"no-store"}});}
  catch(e){return Response.json({error:e instanceof FactoryCloudError?e.code:"cloud_unavailable"},{status:e instanceof FactoryCloudError?e.status:503,headers:{"cache-control":"no-store"}});}
}

