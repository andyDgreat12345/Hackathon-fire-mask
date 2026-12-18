import { exampleBundle, correlate, handoff, exerciseReceipt } from "../../../../lib/shenzhen/partner-exchange.mjs";

export const dynamic="force-dynamic";
export function GET(request:Request){
  const query=new URL(request.url).searchParams;
  const bundle=exampleBundle(query.get("case"));
  const stage=query.get("stage")??"evidence";
  const json=(data:unknown,status=200)=>Response.json(data,{status,headers:{"cache-control":"no-store"}});
  if(!bundle||!["evidence","handoff","receipt"].includes(stage)) return json({error:"invalid_training_case"},400);
  const correlation=correlate(bundle);
  const packet=stage==="evidence"?null:handoff(bundle);
  if(stage!=="evidence"&&!packet) return json({error:"correlation_review_required"},409);
  return json({bundle,correlation,packet,receipt:stage==="receipt"?exerciseReceipt(packet):null});
}
