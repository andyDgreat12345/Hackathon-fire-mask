// Server-only bridge. Browser never receives ingestion or dashboard credentials.
export const FACTORY_BASE = "https://rwjegnjgjmbrbczzcirj.supabase.co/functions/v1/firemask-v2";
export type FactoryEnvironment = {
  FIREMASK_V2_READ_SECRET?: string;
  FIREMASK_V2_ADMIN_SECRET?: string;
  FIREMASK_V2_OPERATOR_EMAIL?: string;
  FIREMASK_V2_EXERCISE_SECRET?: string;
};
export class FactoryCloudError extends Error {
  constructor(public code: string, public status = 503) { super(code); }
}
export function factoryCanWrite(user: {email: string} | null, env: FactoryEnvironment) {
  return !!user && !!env.FIREMASK_V2_OPERATOR_EMAIL && user.email.trim().toLowerCase() === env.FIREMASK_V2_OPERATOR_EMAIL.trim().toLowerCase();
}
export function validateBrowserMutation(request: Request) {
  const origin = request.headers.get("origin");
  if (!origin || origin !== new URL(request.url).origin || request.headers.get("sec-fetch-site") === "cross-site") throw new FactoryCloudError("same_origin_required",403);
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") throw new FactoryCloudError("json_required",415);
}
async function boundedText(response: Response, maximum: number): Promise<string> {
  const length = response.headers.get("content-length");
  if (length && (!/^\d+$/.test(length) || Number(length) > maximum)) throw new FactoryCloudError("response_limit");
  const reader = response.body?.getReader(); if (!reader) throw new FactoryCloudError("empty_response");
  const parts: Uint8Array[]=[]; let total=0;
  try {
    while (true) {
      const {value,done}=await reader.read(); if(done)break;
      total+=value.byteLength;
      if(total>maximum){await reader.cancel();throw new FactoryCloudError("response_limit");}
      parts.push(value);
    }
  } finally { reader.releaseLock(); }
  const all=new Uint8Array(total);let offset=0;for(const part of parts){all.set(part,offset);offset+=part.length;}
  return new TextDecoder("utf-8",{fatal:true}).decode(all);
}
export async function readBrowserBody(request: Request): Promise<Record<string,unknown>> {
  if(Number(request.headers.get("content-length")||0)>8192)throw new FactoryCloudError("request_limit",413);
  let text:string;
  try{text=await boundedText(new Response(request.body,{headers:request.headers}),8192);}catch{throw new FactoryCloudError("request_limit",413);}
  let obj:unknown;try{obj=JSON.parse(text);}catch{throw new FactoryCloudError("invalid_json",400);}
  if(!obj||typeof obj!=="object"||Array.isArray(obj))throw new FactoryCloudError("invalid_body",400);
  return obj as Record<string,unknown>;
}
export async function factorySignature(secret:string,method:string,route:string,keyId:string,time:string,body:string) {
  const encoder=new TextEncoder();
  const hash=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",encoder.encode(body))),b=>b.toString(16).padStart(2,"0")).join("");
  const canonical=["firemask-v2-request",method,route,keyId,time,hash].join("\n");
  const key=await crypto.subtle.importKey("raw",encoder.encode(secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
  return Array.from(new Uint8Array(await crypto.subtle.sign("HMAC",key,encoder.encode(canonical))),b=>b.toString(16).padStart(2,"0")).join("");
}
export async function factoryRequest(env:FactoryEnvironment,route:string,method:"GET"|"POST"="GET",payload?:unknown,deps:{fetcher?:typeof fetch;now?:number;timeoutMs?:number}={}):Promise<unknown> {
  const admin=method==="POST";
  if ((!admin && !/^\/(snapshot|venue\/live|pipeline\/snapshot|lab\/snapshot(?:\?run_id=[a-f0-9-]{36})?|lab\/report\?run_id=[a-f0-9-]{36}|learning\/snapshot|learning\/export\?after=\d{1,18}&limit=100(?:&as_of=\d{1,18})?|evacuation\/cases|history\?device_id=[A-Za-z0-9._%:-]+&limit=(?:[1-9]|[1-9][0-9]))$/.test(route)) ||
      (admin && !["/admin/maintenance","/admin/faults/ack","/admin/evacuation/ack","/admin/pipeline/control","/admin/pipeline/case-action","/admin/learning/review","/admin/lab/control","/admin/lab/ack","/venue/packets","/venue/release","/venue/control"].includes(route))) throw new FactoryCloudError("invalid_route",400);
  const secret=admin?env.FIREMASK_V2_ADMIN_SECRET:env.FIREMASK_V2_READ_SECRET;
  if(!secret||!/^[a-f0-9]{64}$/.test(secret))throw new FactoryCloudError("cloud_not_configured");
  const keyId=admin?"dashboard-admin":"dashboard-read";
  const time=new Date(deps.now??Date.now()).toISOString();
  const body=payload===undefined?"":JSON.stringify(payload);
  const signature=await factorySignature(secret,method,route,keyId,time,body);
  const controller=new AbortController(); const timeout=setTimeout(()=>controller.abort(),Math.min(deps.timeoutMs??8000,8000));
  try {
    const base=route.startsWith('/venue/')?FACTORY_BASE.replace(/firemask-v2$/,'firemask-venue-live'):FACTORY_BASE;
    const response=await (deps.fetcher??fetch)(base+route,{method,redirect:"manual",cache:"no-store",credentials:"omit",signal:controller.signal,
      headers:{"accept":"application/json","content-type":"application/json","x-firemask-key-id":keyId,"x-firemask-time":time,"x-firemask-signature":signature},...(method==="POST"?{body}:{})});
    if(response.status>=300&&response.status<400||response.redirected)throw new FactoryCloudError("cloud_redirect_refused");
    if(response.headers.get("content-type")?.split(";")[0].trim()!=="application/json")throw new FactoryCloudError("invalid_cloud_response");
    const data=JSON.parse(await boundedText(response,524288));
    if(!response.ok){
      const venueConflict=route.startsWith('/venue/')&&response.status===409&&
        ['sender_active','sender_changed','run_closed','older_sequence','changed_retry','incident_changed','panel_still_reporting','clearance_note_required'].includes(data?.reason);
      throw new FactoryCloudError(venueConflict?data.reason:"cloud_request_rejected",
        [400,401,403,404,409,422,429].includes(response.status)?response.status:503);
    }
    if(!data||typeof data!=="object"||Array.isArray(data))throw new FactoryCloudError("invalid_cloud_response");
    return data;
  } catch(error) {
    if(error instanceof FactoryCloudError)throw error;
    throw new FactoryCloudError("cloud_unavailable");
  } finally { clearTimeout(timeout); controller.abort(); }
}

