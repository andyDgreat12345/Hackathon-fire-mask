import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {checkHall,checkPlanAlignment,demoMask} from '../../lib/operations/hall-crosscheck.mjs';
import {hallDemoCases} from '../../lib/operations/hall-demo.mjs';
import {matchVenueRoom} from '../../lib/operations/venue-plan.mjs';
const one=id=>hallDemoCases.find(s=>s.id===id);
const analyze=s=>checkHall(s.primary,s.witness,checkPlanAlignment(s.offset),demoMask);
test('Original +355 px case keeps the independent receiver fixed. A shared shift can still agree on a wrong hall.',()=>{
 const clear=one('three'),shifted=one('shift-355'),both=one('shared-bias');
 assert.equal(shifted.primary.x-clear.primary.x,355);assert.deepEqual(shifted.witness,clear.witness);
 assert.deepEqual(analyze(clear).ids,[3]);assert.deepEqual(matchVenueRoom(shifted.primary).ids,[4]);
 assert.deepEqual(analyze(shifted).ids,[]);assert.equal(analyze(shifted).code,'conflict');
 assert.deepEqual(analyze(both).ids,[4]);assert.equal(analyze(both).state,'identified');
});
test('Fail closed on a recycled source, implausible timing, wrong mask or absent registration',()=>{
 const {primary:p,witness:w}=one('three'),check=checkPlanAlignment();
 for(const bad of [{...w,origin:p.origin},{...w,channel:p.channel},{...w,origin:' '},{...w,ageMs:5001},{...w,ageMs:2001},{...w,ageMs:-1},{...w,ageMs:NaN},{...w,mask:'other'},{...w,sheet:'other'},{...w,floor:null},{...w,radius:-2},null])
  assert.equal(checkHall(p,bad,check,demoMask).state,'unknown');
 assert.equal(checkHall(p,w,check,'another').state,'unknown');
 assert.equal(checkHall(p,w,null,demoMask).state,'unknown');
 assert.ok(check.error<1);assert.equal(analyze(one('bad-map')).code,'registration');
});
test('Boundary keeps multiple halls and complete signal loss remains unassigned',()=>{
 assert.deepEqual(analyze(one('boundary')).ids,[3,4]);
 assert.equal(analyze(one('boundary')).state,'possible');
 assert.deepEqual(analyze(one('no-fix')).ids,[]);
});
test('Recomputed evaluation matches the scorecard displayed to judges, including shared-bias failures',()=>{
 const result=JSON.parse(execFileSync(process.execPath,['tools/operations/score-hall-crosscheck.mjs']));
 const {results,...summary}=result;
 assert.deepEqual(summary,JSON.parse(readFileSync('lib/operations/data/hall-crosscheck-score.json','utf8')));
 assert.equal(results.length,new Set(results.map(s=>s.id)).size);
 assert.equal(summary.total,24);assert.equal(summary.checked.wrongSingle,2);
 assert.deepEqual(results.filter(r=>r.after.state==='identified'&&r.after.ids[0]!==r.truthHall).map(r=>r.id),
  ['both-plus-355-from-hall-3','both-minus-355-from-hall-4']);
});
