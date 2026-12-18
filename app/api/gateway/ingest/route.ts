import {env} from 'cloudflare:workers';
import {handleIngest} from '../../../../lib/ingest';
export const dynamic='force-dynamic';
export async function POST(request:Request){
 if(!env.DB)return Response.json({status:'error',reason:'database_unavailable'},{status:503});
 const secret=(env as unknown as {FIREMASK_DEVICE_SECRET?:string}).FIREMASK_DEVICE_SECRET;
 if(!secret)return Response.json({status:'error',reason:'gateway_credential_not_configured'},{status:503});
 let body:unknown;
 try{
   const reader=request.body?.getReader();if(!reader)return Response.json({status:'rejected',reason:'invalid_json'},{status:400});
   const chunks:Uint8Array[]=[];let size=0;
   for(;;){const item=await reader.read();if(item.done)break;size+=item.value.length;if(size>4096){await reader.cancel();return Response.json({status:'rejected',reason:'payload_too_large'},{status:413});}chunks.push(item.value);}
   const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}
   body=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
 }catch{return Response.json({status:'rejected',reason:'invalid_json'},{status:400});}
 const result=await handleIngest(env.DB,request.headers.get('x-firemask-signature')??'',body,Date.now(),{deviceSecret:secret});
 return Response.json(result.body,{status:result.status,headers:{'cache-control':'no-store'}});
}
