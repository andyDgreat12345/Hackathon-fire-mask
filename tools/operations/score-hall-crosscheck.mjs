import {readFileSync} from 'node:fs';
import {matchVenueRoom} from '../../lib/operations/venue-plan.mjs';
import {checkHall,checkPlanAlignment,demoMask} from '../../lib/operations/hall-crosscheck.mjs';
import {demoReading} from '../../lib/operations/hall-demo.mjs';

const fixture=JSON.parse(readFileSync(new URL('./hall-crosscheck-holdout.json',import.meta.url),'utf8'));
function counts(){return {correctSingle:0,wrongSingle:0,possible:0,unknown:0,matchingDecision:0};}
function tally(c,r,truth,expected,expectedIds){
 const correctHall=r.state==='identified'&&r.ids.length===1&&r.ids[0]===truth;
 if(r.state==='identified')c[correctHall?'correctSingle':'wrongSingle']++;
 else c[r.state]++;
 if(r.state===expected&&(r.state==='identified'?correctHall:r.state==='possible'?r.ids.length===expectedIds.length&&expectedIds.every(id=>r.ids.includes(id)):true))c.matchingDecision++;
}
const baseline=counts(),checked=counts();
const results=fixture.map(({id,primary,witness,registrationOk,truthHall,expected,expectedIds=[]})=>{
 const p=demoReading('mask',primary),w=demoReading('witness',witness);
 const before=matchVenueRoom(p),after=checkHall(p,w,checkPlanAlignment(registrationOk===false?[75,0]:[0,0]),demoMask);
 tally(baseline,before,truthHall,expected,expectedIds);tally(checked,after,truthHall,expected,expectedIds);
 return {id,truthHall,expected,before:{state:before.state,ids:before.ids},after:{state:after.state,ids:after.ids},reason:after.reason};
});
console.log(JSON.stringify({total:fixture.length,baseline,checked,results},null,2));
