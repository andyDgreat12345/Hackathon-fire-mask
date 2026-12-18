import {env} from 'cloudflare:workers';
import {z} from 'zod';
import {getChatGPTUser} from '../../../chatgpt-auth';
import {FactoryCloudError,factoryRequest,factorySignature} from '../../../../lib/factory-cloud';
import {analyzeVenueFeed} from '../../../../lib/operations/venue-feed.mjs';
import {buildVenueSmokeNetwork} from '../../../../lib/operations/venue-smoke.mjs';
import {buildVenueReview} from '../../../../lib/operations/venue-review.mjs';
import venue from '../../../../public/models/escape/whole/venue.json';

export const dynamic='force-dynamic';
const graph=buildVenueReview(venue);
const network=buildVenueSmokeNetwork(venue,graph);
const timestamp=z.string().datetime({offset:true});
const detector=z.object({address:z.string().max(55),observed_at:timestamp,state:z.enum(['alarm','trouble'])});
const valid=z.object({
 server_time:timestamp,producer:z.enum(['console','scheduled']).default('scheduled'),sequence:z.number().int().nullable().optional(),
 run_id:z.string().uuid().nullable().optional(),paused:z.boolean().default(false),last_packet_at:timestamp.nullable().optional(),
 alarm_events:z.array(detector).max(8).default([]),
 incident:z.object({id:z.string().uuid(),opened_at:timestamp,alarm_events:z.array(detector).max(128)}).nullish(),
 reports:z.array(z.object({
  mask_id:z.string().regex(/^FM-0[1-5]$/),measured_at:timestamp,received_at:timestamp,
  source_mode:z.literal('synthetic_fixture'),x:z.number().finite(),y:z.number().finite(),height:z.number().finite(),
  longitude:z.number().finite().optional(),latitude:z.number().finite().optional(),
  height_error:z.number().min(0).max(12),radius:z.number().min(0).max(400),heading:z.number().min(0).lt(360),
  tvoc:z.number().int().min(0).max(65000),eco2:z.number().int().min(0).max(65000),
  sensor_ready:z.boolean(),sos:z.boolean(),fix_valid:z.boolean(),
 })).max(5),
});
const reply=(data:unknown,status=200)=>Response.json(data,{status,headers:{'cache-control':'no-store'}});
async function signedFeedReader(request:Request){
 const time=request.headers.get('x-firemask-time')??'',provided=request.headers.get('x-firemask-signature')??'';
 const secret=(env as unknown as {FIREMASK_V2_READ_SECRET?:string}).FIREMASK_V2_READ_SECRET;
 if(!secret||!/^[a-f0-9]{64}$/.test(provided)||!timestamp.safeParse(time).success||Math.abs(Date.now()-Date.parse(time))>60000)return false;
 const signature=await factorySignature(secret,'GET','/api/venue/live','dashboard-read',time,'');
 let difference=0;
 for(let i=0;i<64;i++)difference|=signature.charCodeAt(i)^provided.charCodeAt(i);
 return difference===0;
}
export async function GET(request:Request){
 if(!await getChatGPTUser()&&!await signedFeedReader(request))return reply({error:'sign_in_required'},401);
 try{
  const {reports,server_time,producer,sequence,run_id,paused,last_packet_at,alarm_events,incident}=valid.parse(await factoryRequest(env,'/venue/live'));
  const now=Date.parse(server_time);
  if(new Set(reports.map(report=>report.mask_id)).size!==reports.length||
   reports.some(report=>Date.parse(report.measured_at)>now+1000))return reply({error:'invalid_feed'},503);
  const panelEvidence=incident?.alarm_events??(incident===undefined&&producer==='console'?alarm_events:[]);
  return reply({...analyzeVenueFeed(venue,graph,reports,now,{alarmEvents:panelEvidence,incident,network}),producer,sequence,runId:run_id,paused,lastPacketAt:last_packet_at});
 }catch(error){
  const reason=error instanceof FactoryCloudError?error.code:'invalid_cloud_feed';
  console.warn('venue_feed_unavailable',reason);
  return reply({error:'venue_feed_unavailable',reason},503);
 }
}
