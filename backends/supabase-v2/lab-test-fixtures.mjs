// Unit-test context only. Production challenges are issued and read from private PostgreSQL.
import {labFrame} from './functions/firemask-v2/lab-simulation.mjs';
// Geometry-only unit tests inject preverified context. Integration/auth tests use real signatures.
export const unitAuthentication={version:'unit-test-context',state:'supported',mask:{valid:true,key_id:'unit-mask',reason:'Unit-test preverified context'},anchors:{valid:true,checked:10,invalid:0,signers:['A1','A2','A3','A4','A5']}};
export function checkpointFixture(){
 const id=crypto.randomUUID(),time=Date.now();
 const challenge={device_id:'LAB-05',stream_id:'lab-'+id,seq:1,radio_tag_id:'radio-LAB-05',challenge_id:crypto.randomUUID(),issued_at:new Date(time).toISOString()};
 const frame=labFrame({next_tick:0,mask_count:20,run_id:id,scenario:'combined'},time,[challenge])[4];
 return {frame,challenge};
}

// Independent, explicit normal observation for geometry-only unit tests.
export function unitBuildingObserver(packet){return {registration:{visual_tag_id:'visual-'+packet.device_id,observer_id:'exercise-optical-observer-a'},observations:[{run_id:packet.stream_id.slice(4),device_id:packet.device_id,stream_id:packet.stream_id,seq:packet.seq,building_id:'tower-a',source_mode:'synthetic_fixture',observer_id:'exercise-optical-observer-a',visual_tag_id:'visual-'+packet.device_id,registry_version:'exercise-building-observer-v1',zone_id:'tower-a-zone-05',floors:['5'],observed_at:packet.sample_time}],transitions:[]};}
