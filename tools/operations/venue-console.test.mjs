import test from 'node:test';
import assert from 'node:assert/strict';
import {buildVenuePacket,consoleRows,contract,parseVenueBatch} from '../../backends/supabase-v2/functions/firemask-venue-live/packets.mjs';

const now=Date.UTC(2026,11,3,12);
const testBatch=()=>{
 const measuredAt=new Date(now).toISOString();
 return {contract,run_id:'2ad49a77-5ace-41c5-835e-06dc613f9703',sequence:1,
  packets:consoleRows(4).map(row=>buildVenuePacket(row,measuredAt))};
};

test('console creates five distinct georeferenced synthetic packets',()=>{
 const batch=testBatch();
 assert.equal(parseVenueBatch(batch,now),batch);
 assert.equal(new Set(batch.packets.map(p=>p.longitude+','+p.latitude)).size,5);
 assert.deepEqual(batch.packets.map(p=>p.height),[16,16,16,12,0]);
 assert.equal(batch.packets.filter(p=>p.sos).length,1);
 assert.equal(batch.packets.filter(p=>p.tvoc>400).length,2);
});

test('sender rejects claimed physical source, duplicate identity, and mismatched geographic position',()=>{
 const variants=[
  {source_mode:'device_live'},
  {latitude:22.53},
  {mask_id:'FM-02'},
 ];
 for(const patch of variants){
  const batch=testBatch();
  Object.assign(batch.packets[0],patch);
  assert.equal(parseVenueBatch(batch,now),null);
 }
 assert.equal(parseVenueBatch(testBatch(),now+61000),null);
});

test('detector packets are optional, bounded, and time-checked with their mask batch',()=>{
 const batch={...testBatch(),alarm_events:[
  {address:'3F-west/smoke',observed_at:new Date(now-12000).toISOString(),state:'alarm'},
  {address:'3F-west/heat',observed_at:new Date(now-7000).toISOString(),state:'alarm'},
 ]};
 assert.equal(parseVenueBatch(batch,now),batch);
 for(const change of [{address:'3F-west/remote'},{observed_at:new Date(now-241000).toISOString()},
  {observed_at:new Date(now+2000).toISOString()},{state:'located'}]){
  assert.equal(parseVenueBatch({...batch,alarm_events:[{...batch.alarm_events[0],...change}]},now),null);
 }
});
