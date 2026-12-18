import { fleetSnapshot, fleetStates, groups } from "../../../../lib/shenzhen/fleet.mjs";
import { getScenario } from "../../../../lib/shenzhen/replay.mjs";

export const dynamic="force-dynamic";

export function GET(request:Request){
  const params=new URL(request.url).searchParams;
  const scenario=getScenario(params.get("scenario"));
  const raw=params.get("step")??"";
  const pageText=params.get("page")??"1";
  const group=params.get("group")??"";
  const state=params.get("state")??"";
  const search=params.get("search")??"";
  if(!scenario||!/^\d{1,2}$/.test(raw)||Number(raw)>scenario.seconds||
      !/^[1-9]\d{0,2}$/.test(pageText)||Number(pageText)>500||
      (group&&!groups.includes(group))||(state&&!fleetStates.includes(state))||!/^[a-zA-Z0-9 -]{0,30}$/.test(search)) {
    return Response.json({error:"invalid_fleet_query"},{status:400});
  }
  return Response.json(fleetSnapshot({scenario:scenario.id,step:Number(raw),page:Number(pageText),group,state,search}),{
    headers:{"cache-control":"no-store"},
  });
}
