import test from 'node:test';
import assert from 'node:assert/strict';
import { localScenario } from '../../judge/offline-scenario.mjs';
import { calculateVenueVoice } from '../../lib/operations/venue-voice.mjs';

const base=1800000000000;
test('Conrad keeps all 18 frames and samples five synthetic masks throughout each frame',()=>{
 for(let frame=0;frame<18;frame++){
  for(const offset of [0,1999,2000,6001,8888,9999]){
   const now=base+frame*10000+offset;
   const feed=localScenario(now);
   assert.equal(feed.sequence%18,frame);
   assert.equal(feed.sourceMode,'synthetic_fixture');
   assert.equal(new Set(feed.readings.map(m=>m.id)).size,5);
   assert.equal(Date.parse(feed.lastPacketAt),Math.floor(now/2000)*2000);
   assert.equal(Boolean(feed.evacuation),frame>=3&&frame<16);
   assert.equal(Boolean(feed.fire),frame*10000+offset>=40000&&frame<16);
   for(const m of feed.readings){
    assert.equal(m.measuredAt,feed.lastPacketAt);
    if(!feed.evacuation)continue;
    assert.equal(m.emergencyAlert,'evacuate');
    assert.ok(m.guidance?.cue?.text);
    assert.notEqual(m.guidance.cue.kind,'heading');
   }
   if(feed.fire){
    const [one,two,three,four,five]=feed.readings;
    if(frame===12){
     assert.equal(one.guidance.phase,'unlocated');
     assert.equal(one.guidance.route,null);
     assert.equal(one.guidance.cue.kind,'location');
    }else assert.equal(one.guidance.gate,'East Gate 7');
    for(const m of [two,three]){
     assert.equal(m.guidance.phase,'blocked');
     assert.equal(m.guidance.route,null);
     assert.equal(m.guidance.cue.kind,'hold');
    }
    assert.equal(four.guidance.gate,'East Gate 7');
    assert.equal(five.guidance.gate,'West Gate 10');
   }
  }
 }
});
test('A genuinely stale compass still suppresses walking instructions after six seconds',()=>{
 const model={unitMeters:1,gates:[],flights:[],stairs:[]};
 const solution={location:{state:'identified'},evaluation:{selected:{travel:[{a:[0,0],b:[9,0],kind:'hallway'}]}}};
 const sample={observedAt:100,degrees:90,accuracy:5};
 assert.equal(calculateVenueVoice(model,solution,sample,106).kind,'straight');
 assert.equal(calculateVenueVoice(model,solution,sample,106.01).kind,'heading');
});
