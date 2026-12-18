import {test} from 'node:test';
import assert from 'node:assert/strict';
import {catalogWithUploads} from '../../lib/operations/catalog.mjs';
import {floorView,planExamples} from '../../lib/operations/map-floors.mjs';
import {matchingZones,trainingFixes} from '../../lib/operations/zone-example.mjs';
import {predictSimulatedFloor} from '../../lib/operations/floor-prediction.mjs';
test('Public diagrams bind to named footprints, conflicting scope withholds level lines and wearer estimates',()=>{
 const rows=catalogWithUploads();
 for(const example of planExamples){
  const b=rows.find(row=>row.id===example.id);assert.ok(b);
  if(!example.review)continue;
  assert.deepEqual(floorView(b).floors,[]);assert.equal(b.planning_prediction.state,'source_conflict');
  const t=new Date().toISOString();
  const a=predictSimulatedFloor(b,{source_mode:'simulation',device_id:'SIM-REF',gps_state:'available',sos:true,calibrated:true,datum:'entry_relative_m',sample_time:t,reference_time:t,height_m:5,uncertainty_m:1,reference_height_m:5,reference_uncertainty_m:1});
  assert.equal(a.state,'unknown');assert.equal(a.sos,true);
 }
});
test('A reported floor count gives a schematic stack, while explicit elevations preserve uneven storeys and labels',()=>{
 const simple=floorView({height_m:10,levels:2,floor_labels:['B1','L1']});
 assert.deepEqual(simple.floors.map(x=>[x.label,x.bottom]),[['Storey 1',0],['Storey 2',5]]);
 const profile=floorView({floor_profile:[{label:'G',bottom_m:0,top_m:6},{label:'M',bottom_m:6,top_m:8.2}]});
 assert.deepEqual(profile.floors[1],{label:'M',bottom:6,top:8.2});
 assert.equal(floorView({height_m:18,planning_prediction:{state:'experimental',estimated_storeys:6,range:{min:1,max:15}}}).floors.length,6);
});
test('Horizontal uncertainty spans one, multiple or unknown fictional galleries',()=>{
 assert.deepEqual(trainingFixes.map(matchingZones),[['West gallery'],['West gallery','East gallery'],[]]);
 assert.deepEqual(matchingZones({x:40,y:20,radius:1}),[]);
});
