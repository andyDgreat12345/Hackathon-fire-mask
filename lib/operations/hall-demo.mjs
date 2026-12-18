import {planReading,scenarios} from './venue-plan.mjs';
import {demoMask} from './hall-crosscheck.mjs';

// Producer identities and timestamps are synthetic. Each feed is fixed before
// comparison; moving a mask observation never moves the independent reading.
export function demoReading(channel,raw){
 if(!raw)return null;
 return {...planReading(raw.x,raw.y,raw.radius),mask:demoMask,ageMs:0,channel,
  origin:channel==='mask'?'sim-mask-estimator':'sim-separate-receiver',...raw};
}
const independent={
 five:[1523,1137],three:[623,1160],four:[1017,1157],boundary:[852,1169],
 unmapped:[2037,1181],'no-floor':[1516,1147]
};
const standard=scenarios.map(s=>{
 const p=independent[s.id],raw=p?{x:p[0],y:p[1],radius:s.id==='boundary'?32:19}:null;
 return {id:s.id,label:s.label,primary:demoReading('mask',s.fix),witness:demoReading('witness',raw),offset:[0,0]};
});
const hall3=standard.find(s=>s.id==='three');
if(!hall3)throw new Error('The Hall 3 reference case is missing');
const shift=fix=>({...fix,x:fix.x+355});
const shifted={...hall3,id:'shift-355',label:'Hall 3 · mask shifted 355 px',primary:shift(hall3.primary)};
export const hallDemoCases=[
 shifted,...standard.slice(0,4),
 {...hall3,id:'missing-witness',label:'Independent signal lost',witness:null},
 ...standard.slice(4),
 {...hall3,id:'bad-map',label:'Plan alignment error',offset:[75,0]},
 {...shifted,id:'shared-bias',label:'Both readings shifted 355 px',witness:shift(hall3.witness)}
];
