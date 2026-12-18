// Public regional context stays outside the indoor incident workflow.
import saved from "../../../../lib/shenzhen/data/eonet-snapshot.json";

export const dynamic="force-dynamic";
const url="https://eonet.gsfc.nasa.gov/api/v3/events?category=wildfires&status=open&days=30&bbox=111.5,24.5,116.5,21.5&limit=25";

export async function GET(){
  try{
    const result=await fetch(url,{headers:{accept:"application/json"},redirect:"error",signal:AbortSignal.timeout(4500)});
    if(!result.ok) throw new Error("Unsuccessful context request");
    const raw=await result.json() as {events?: {id:string;title:string;geometry?:{date:string}[]}[]};
    if(!Array.isArray(raw.events)) throw new Error("Invalid context response");
    const events=raw.events.slice(0,25).flatMap(event=>{
      const latest=event.geometry?.at(-1);
      if(!latest||typeof event.id!=="string"||typeof event.title!=="string"||typeof latest.date!=="string")return [];
      return [{id:event.id.slice(0,80),title:event.title.slice(0,180),observedAt:latest.date.slice(0,50)}];
    });
    return Response.json({...saved,fetchedAt:new Date().toISOString(),events,kind:"live_query"},{
      headers:{"cache-control":"private,max-age=180"},
    });
  }catch{
    return Response.json({...saved,kind:"saved_snapshot"},{headers:{"cache-control":"no-store"}});
  }
}
