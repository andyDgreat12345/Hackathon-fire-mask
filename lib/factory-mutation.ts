import {factoryCanWrite,validateBrowserMutation,readBrowserBody,factoryRequest,FactoryCloudError,type FactoryEnvironment} from "./factory-cloud";
export async function handleFactoryMutation(request:Request,user:{userId:string;email:string}|null,env:FactoryEnvironment,kind:"maintenance"|"ack"){
  if(!user)return Response.json({error:"authentication_required"},{status:401});
  if(!factoryCanWrite(user,env))return Response.json({error:"operator_required"},{status:403});
  try{
    validateBrowserMutation(request);
    const body=await readBrowserBody(request);
    const allowed=kind==="ack"?["device_id","fault_id","operation_id"]:["device_id","kind","installed_at","expires_at","expiry_basis","operation_id"];
    if(Object.keys(body).some(key=>!allowed.includes(key)))throw new FactoryCloudError("unknown_field",400);
    if(typeof body.device_id!=="string"||!/^[A-Za-z0-9._:-]{1,80}$/.test(body.device_id)||typeof body.operation_id!=="string"||!/^[A-Za-z0-9_-]{8,100}$/.test(body.operation_id))throw new FactoryCloudError("invalid_identifiers",400);
    const data=await factoryRequest(env,kind==="ack"?"/admin/faults/ack":"/admin/maintenance","POST",{...body,actor:user.userId});
    return Response.json(data,{headers:{"cache-control":"no-store"}});
  }catch(e){return Response.json({error:e instanceof FactoryCloudError?e.code:"cloud_unavailable"},{status:e instanceof FactoryCloudError?e.status:503,headers:{"cache-control":"no-store"}});}
}

