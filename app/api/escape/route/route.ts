import {z} from 'zod';
import {getChatGPTUser} from '../../../chatgpt-auth';
import venue from '../../../../public/models/escape/whole/venue.json';
import house from '../../../../public/models/escape/whole/review-house.json';
import {calculateVenueExercise,fullWalkDuration} from '../../../../lib/operations/venue-exercise.mjs';
import {buildVenueSmokeNetwork} from '../../../../lib/operations/venue-smoke.mjs';
import {buildVenueReview} from '../../../../lib/operations/venue-review.mjs';

const models={venue,house};
const graphs={venue:buildVenueReview(venue),house:buildVenueReview(house)};
const network=buildVenueSmokeNetwork(venue,graphs.venue);
const coordinate=z.number().finite().min(-20000).max(20000);
const floor=z.string().max(4);
const key=z.string().max(100);
const schema=z.object({
 building:z.enum(['venue','house']),
 fix:z.object({x:coordinate,y:coordinate,radius:z.number().min(0).max(400),
  height:z.number().min(-100).max(150),heightError:z.number().min(0).max(30)}).nullable(),
 fire:z.object({floor,point:z.tuple([coordinate,coordinate]),radius:z.number().min(0).max(1000),startedAt:z.number().finite().min(0).max(fullWalkDuration).optional(),
  spreadStopsAt:z.number().finite().min(0).max(fullWalkDuration).optional()
 }).refine(fire=>fire.spreadStopsAt===undefined||fire.spreadStopsAt>=(fire.startedAt??0)).nullable(),
 airReadings:z.array(z.object({
  id:key,floor,point:z.tuple([coordinate,coordinate]),tvoc:z.number().finite().min(0).max(65000),
  baselineTvoc:z.number().finite().min(0).max(65000),eco2:z.number().finite().min(0).max(65000),
  status:z.enum(['ready','warming']),atSecond:z.number().finite().min(0).max(fullWalkDuration).optional(),
 })).max(24).optional(),
 alarmEvents:z.array(z.object({
  address:key,atSecond:z.number().finite().min(0).max(fullWalkDuration),state:z.enum(['alarm','trouble']),
 })).max(48).optional(),
 walkCursor:z.object({edgeId:key,progress:z.number().finite().min(0).max(1),direction:z.union([z.literal(-1),z.literal(1)]).optional(),roomId:key.optional()}).optional(),
 heading:z.object({
  degrees:z.number().finite().min(0).lt(360),accuracy:z.number().finite().min(0).max(180),
  observedAt:z.number().finite().min(0).max(fullWalkDuration),planNorth:z.number().finite().min(0).lt(360).optional(),
 }).optional(),
 walkRooms:z.boolean().optional(),
 elapsed:z.number().finite().min(0).max(fullWalkDuration).default(0),
 useMasks:z.boolean().default(true),
 downwardAirflow:z.boolean().default(false),
 closedGates:z.array(z.number().int().min(1).max(30)).max(30),
 closedLinks:z.array(key).max(250),
 corrections:z.array(key).max(250),
 mode:z.enum(['exercise','documented']),
});
function json(value:unknown,status=200){
 return Response.json(value,{status,headers:{'cache-control':'no-store'}});
}

export async function POST(request:Request){
 if(!await getChatGPTUser())return json({error:'Sign in required.'},401);
 if(Number(request.headers.get('content-length'))>65536)return json({error:'Simulation input too large.'},413);
 const body=await request.text();
 if(body.length>65536)return json({error:'Simulation input too large.'},413);
 let raw:unknown;
 try{raw=JSON.parse(body);}catch{return json({error:'Malformed simulation input.'},400);}
 const input=schema.safeParse(raw);
 if(!input.success)return json({error:'Invalid simulation input.'},400);
 const {building,fix,fire,airReadings,elapsed,useMasks,...settings}=input.data;
 const model=models[building];
 const floors=new Set(model.floors.map(level=>level.id));
 if(fire&&!floors.has(fire.floor)||airReadings?.some(reading=>!floors.has(reading.floor)))
  return json({error:'Floor is unavailable in this model.'},400);
 const result=calculateVenueExercise(model,graphs[building],building==='venue'?network:null,
  fix,fire,airReadings,elapsed,useMasks,settings);
 return json({...result,solver:'server'});
}
