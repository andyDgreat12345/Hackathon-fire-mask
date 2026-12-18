import venue from '../public/models/escape/whole/venue.json' with {type:'json'};
import {buildVenueReview} from '../lib/operations/venue-review.mjs';
import {buildVenueSmokeNetwork} from '../lib/operations/venue-smoke.mjs';
import {analyzeVenueFeed} from '../lib/operations/venue-feed.mjs';
import {exerciseDetectorEvents} from '../lib/operations/venue-alarm.mjs';
import {scenarioPackets} from './scenario-packets.mjs';

const graph=buildVenueReview(venue);
const network=buildVenueSmokeNetwork(venue,graph);

// Only the competition page can use this replay. A disconnected console stays offline.
export function localScenario(now){
 const sequence=Math.floor(now/10000);
 const stage=sequence%18;
 // Sample the simulated frame every two seconds, exactly as the demo RPC
 // does. The 10-second frame index and detector timestamps stay independent.
 const timestamp=new Date(Math.floor(now/2000)*2000).toISOString();
 const readings=scenarioPackets(stage).map(packet=>({
  ...packet,measured_at:timestamp,received_at:timestamp,
 }));
 const start=(sequence-stage+3)*10000;
 const alarm=stage>=3&&stage<=15;
 const alarmEvents=alarm?exerciseDetectorEvents('4F-west',start,true):[];
 const incident=alarm?{id:'offline-'+start,opened_at:new Date(start).toISOString()}:null;
 const feed=analyzeVenueFeed(venue,graph,readings,now,{alarmEvents,incident,network});
 return {...feed,delivery:'local-replay',sequence,lastPacketAt:timestamp};
}
