import assert from 'node:assert/strict';
import test from 'node:test';
import model from '../../lib/operations/data/nist-fire-model.json' with {type:'json'};
import cases from '../../lib/operations/data/nist-fire-replays.json' with {type:'json'};
import {nistFireReplay,replayFloorEvidence} from '../../lib/operations/nist-fire-replay.mjs';

test('the dashboard scorer agrees with the archived independent NIST evaluation',()=>{
 for(const id of ['flaming','smoldering','cooking','stir-fry','toast','steam','cotton-transfer']){
  const replay=nistFireReplay(id);
  const witness=replay.trials.find(trial=>trial.floor===replay.assignedFloor);
  const result=[...model.evaluation.trials,...model.evaluation.transfer.flatMap(row=>row.stationA?[row.stationA]:[])]
   .find(trial=>trial.id===witness.trial);
  const source=cases[id].streams.find(stream=>stream.trial===witness.trial);
  const timeline=replayFloorEvidence([source]);
  const actualPeak=Math.max(...timeline.flatMap(frame=>frame.probability===null?[]:[frame.probability]));
  assert.ok(Math.abs(actualPeak-result.peak)<0.00001,id);
  assert.equal(timeline.find(frame=>frame.alert)?.time??null,result.crossedAt,id);
  assert.equal(timeline.find(frame=>frame.likelyFloor)?.time??null,result.floorAt,id);
 }
 assert.equal(nistFireReplay('invalid'),null);
 assert.equal(replayFloorEvidence([{floor:'2F',frames:[[0,0.1,1,null]]}])[0].probability,null);
});

test('transfer replays match the independent same-floor station audit and withhold a fire floor',()=>{
 for(const [id,label] of [['cotton-stations','MHN46'],['foam-stations','MHN42'],['wood-stations','MHN44'],['bacon-stations','MHN09']]){
  const replay=nistFireReplay(id);
  const trial=[...model.evaluation.transfer,...model.evaluation.additionalTransfer].find(row=>row.id===label);
  const advisory=replay.frames.find(frame=>frame.alert);
  assert.equal(advisory?.time??null,trial.crossedAt,id);
  if(advisory)assert.deepEqual(advisory.floors[0].coWitnesses,trial.witnesses,id);
  assert.ok(replay.frames.every(frame=>frame.likelyFloor===null),id);
 }
});

test('station fusion rejects duplicate witnesses and CO readings on other floors',()=>{
 const streams=cases['cotton-stations'].streams.filter(stream=>['B','F','G'].includes(stream.station))
  .map(stream=>({...stream,frames:stream.frames.filter(([second])=>second<=300)}));
 assert.ok(replayFloorEvidence(streams,{transfer:true}).some(frame=>frame.alert));
 const isolated=streams.map(stream=>({...stream,floor:stream.station==='B'?'3F':'2F'}));
 assert.ok(replayFloorEvidence(isolated,{transfer:true}).every(frame=>!frame.alert));
 const duplicated=streams.filter(stream=>stream.station==='B');
 assert.ok(replayFloorEvidence([...duplicated,...duplicated,...duplicated],{transfer:true}).every(frame=>!frame.alert));
});

test('the weak-CO watch agrees with audited optical recordings and leaves the fire floor unknown',()=>{
 for(const [id,expected,advisory,stations] of [
  ['wood-stations',null,null,[]],
  ['wood-extended',1035,1080,['A','D']],
  ['wood-fan-extended',1155,null,['B','D']],
  ['foam-weak',210,null,['A','D']],
  ['bacon-stations',null,110,[]],
  ['toast-stations',265,null,['A','C']],
 ]){
  const frames=nistFireReplay(id).frames;
  const watch=frames.find(frame=>frame.smokeWatch.length);
  assert.equal(watch?.time??null,expected,id);
  assert.deepEqual(watch?.smokeWatch[0].stations??[],stations,id);
  assert.equal(frames.find(frame=>frame.alert)?.time??null,advisory,id);
  assert.ok(frames.every(frame=>frame.likelyFloor===null),id);
 }
});

test('smoke watches use fresh optical samples from distinct stations on one floor, even with no CO samples',()=>{
 const opticalFrames=[0,5,10,15,20,25,30].map(time=>[time,0.5]);
 const streams=['A','B'].map(station=>({station,floor:'3F',frames:[],opticalFrames}));
 const run=inputs=>replayFloorEvidence(inputs,{transfer:true});
 const watch=run(streams).find(frame=>frame.smokeWatch.length);
 assert.equal(watch.time,30);
 assert.deepEqual(watch.smokeWatch,[{sensorFloor:'3F',stations:['A','B']}]);
 assert.equal(watch.alert,false);
 assert.equal(watch.likelyFloor,null);
 assert.ok(run([streams[0],streams[0]]).every(frame=>!frame.smokeWatch.length));
 assert.ok(run([streams[0],{...streams[1],floor:'2F'}]).every(frame=>!frame.smokeWatch.length));
 const sparse=streams.map(stream=>({...stream,opticalFrames:stream.opticalFrames.map(([t,value])=>[t*3,value])}));
 assert.ok(run(sparse).every(frame=>!frame.smokeWatch.length));
});

test('mixed floors track the true fire, and later cooking advisories withhold the floor',()=>{
 const flag=id=>nistFireReplay(id).frames.find(frame=>frame.likelyFloor);
 assert.equal(flag('flaming').likelyFloor,'4F');
 assert.equal(flag('smoldering').likelyFloor,'3F');
 assert.ok(nistFireReplay('smoldering').frames.every(frame=>frame.likelyFloor!=='2F'));
 assert.equal(nistFireReplay('smoldering').frames.find(frame=>frame.alert).time,975);
 assert.equal(flag('cooking'),undefined);
 assert.ok(nistFireReplay('stir-fry').frames.some(frame=>frame.alert));
 assert.equal(flag('stir-fry'),undefined);
 assert.equal(flag('toast'),undefined);
 assert.equal(flag('steam'),undefined);
 assert.equal(flag('cotton-transfer'),undefined);
 assert.ok(nistFireReplay('cotton-transfer').frames.every(frame=>!frame.alert));
});

test('floor selection withholds closely competing or interrupted observations',()=>{
 const frames=cases.flaming.streams[0].frames;
 const twin=replayFloorEvidence([{floor:'2F',frames},{floor:'4F',frames}]);
 assert.equal(twin.at(-1).likelyFloor,null);
 assert.ok(twin.some(frame=>frame.ambiguous));
 const gap=replayFloorEvidence([{floor:'2F',frames:[[0,4,15,3],[5,4,15,3],[20,4,15,3]]}]);
 assert.equal(gap.at(-1).likelyFloor,null);
});
