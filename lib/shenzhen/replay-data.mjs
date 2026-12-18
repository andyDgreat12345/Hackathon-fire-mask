import { profile as evacuationProfile } from './evacuation.mjs';
import benchmark from './floor-benchmark.json' with {type:'json'};

export const bounds = [114.045,22.525,114.075,22.555];
export const buildings = [
  {id:'tower-a', name:'Demo Tower A', lon:114.0608, lat:22.5384, halfLon:.00027, halfLat:.00021,
   floors:[0,4.3,7.4,10.5,13.6,16.7,19.8,22.9,26,29.1,32.2,35.3].map((height,i)=>({label:String(i+1),height}))},
  {id:'tower-b', name:'Demo Tower B', lon:114.06165, lat:22.53865, halfLon:.00024, halfLat:.00022,
   floors:evacuationProfile.levels.map(([label,height])=>({label:String(label),height:Number(height)}))},
];
export const scenarios = [
  {id:'clear', name:'Stable fix', detail:'A mask reports from a known floor and sends a manual SOS.', building:'tower-a', floor:'5', seconds:20, sos:12},
  {id:'dropout', name:'GPS loss during SOS', detail:'The satellite fix drops indoors while mask telemetry continues.', building:'tower-b', floor:'8', seconds:28, sos:13},
  {id:'ambiguous', name:'Two possible towers', detail:'A wide fix overlaps two buildings when an SOS arrives.', building:'tower-a', floor:'7', seconds:24, sos:10},
];

export { benchmark };
