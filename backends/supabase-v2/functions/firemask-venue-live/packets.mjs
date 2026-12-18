export const maskIds=['FM-01','FM-02','FM-03','FM-04','FM-05'];
export const contract='firemask-venue/1';
export const venueId='szcec-futian';
const bounds=[482,846,3633,2536];
// The exercise boundary includes the venue geometry and its outdoor checkpoints.
/** @type {{x:[number,number],y:[number,number]}} */
export const venuePositionLimits={x:[-290,4450],y:[160,3190]};
// Approximate plan fit to the district OSM footprint. Height uses the model's entry datum.
const geodetic=[114.0520723,22.5321711,114.0574217,22.5348725];

export function venueCoordinate(x,y){
 const [left,top,right,bottom]=bounds;
 const [west,south,east,north]=geodetic;
 return {
  longitude:+(west+(x-left)*(east-west)/(right-left)).toFixed(7),
  latitude:+(north-(y-top)*(north-south)/(bottom-top)).toFixed(7),
 };
}

export function buildVenuePacket(row,sentAt){
 const {id,x,y,height,heading,tvoc,eco2,sensorReady,sos,fixValid}=row;
 return {
  mask_id:id,measured_at:sentAt,source_mode:'synthetic_fixture',venue_id:venueId,
  x,y,...venueCoordinate(x,y),height,height_datum:'building_entry_m',height_error:.35,radius:5,heading,
  tvoc,eco2,sensor_ready:sensorReady,sos,fix_valid:fixValid,
 };
}

const range=(value,min,max)=>Number.isFinite(value)&&value>=min&&value<=max;
const keys=(value,names)=>value&&typeof value==='object'&&Object.keys(value).sort().join(',')===names;
const batchKeys=['contract,packets,run_id,sequence','alarm_events,contract,packets,run_id,sequence'];
const detectorKeys='address,observed_at,state';
const alarmAddress=/^[a-zA-Z0-9-]{1,48}\/(smoke|heat)$/;
const validAlarmPacket=(event,now)=>keys(event,detectorKeys)&&typeof event.address==='string'&&
 alarmAddress.test(event.address)&&['alarm','trouble'].includes(event.state)&&
 typeof event.observed_at==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(event.observed_at)&&
 range(now-Date.parse(event.observed_at),-1500,240000);
const packetKeys='eco2,fix_valid,heading,height,height_datum,height_error,latitude,longitude,mask_id,measured_at,radius,sensor_ready,sos,source_mode,tvoc,venue_id,x,y';
export const parseVenueBatch=(input,now=Date.now())=>{
 if(!batchKeys.some(names=>keys(input,names))||input.contract!==contract||
  !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(input.run_id??'')||
  !Number.isSafeInteger(input.sequence)||input.sequence<1||input.sequence>1e8||
  !Array.isArray(input.packets)||input.packets.length!==5||
  new Set(input.packets.map(packet=>packet?.mask_id)).size!==5)return null;
 if('alarm_events' in input&&(!Array.isArray(input.alarm_events)||input.alarm_events.length>8||
  !input.alarm_events.every(event=>validAlarmPacket(event,now))))return null;
 for(const packet of input.packets){
  if(!keys(packet,packetKeys)||!maskIds.includes(packet.mask_id)||packet.venue_id!==venueId||packet.source_mode!=='synthetic_fixture'||
   packet.height_datum!=='building_entry_m'||!range(packet.x,...venuePositionLimits.x)||!range(packet.y,...venuePositionLimits.y)||
   !range(packet.height,-10,30)||!range(packet.height_error,0,12)||!range(packet.radius,0,100)||
   !range(packet.heading,0,359.99)||!Number.isInteger(packet.tvoc)||!range(packet.tvoc,0,65000)||
   !Number.isInteger(packet.eco2)||!range(packet.eco2,0,65000)||
   ![packet.sensor_ready,packet.sos,packet.fix_valid].every(value=>typeof value==='boolean')||
   !/^[0-9TZ:.-]+$/.test(packet.measured_at??'')||
   !range(now-Date.parse(packet.measured_at),-1500,60000))return null;
  const geographic=venueCoordinate(packet.x,packet.y);
  if(!Number.isFinite(packet.latitude)||!Number.isFinite(packet.longitude)||
   packet.latitude!==geographic.latitude||packet.longitude!==geographic.longitude)return null;
 }
 return input;
};

export function consoleRows(stage=0){
 const elevated=(level)=>stage>=level&&stage<=13;
 return [
  [2059,1506.5,16,180,false,true,stage>=2&&stage<=14,stage!==12],
  [1680,1540,16,270,elevated(3),true,false,true],
  [1680,1572,16,180,elevated(4),true,false,true],
  [2845,1506.5,12,90,false,true,false,true],
  [660,1150,0,0,false,stage!==5,false,true],
 ].map(([x,y,height,heading,high,sensorReady,sos,fixValid],i)=>({
  id:maskIds[i],x:i===0&&stage>=3?2030+Math.max(0,Math.min(stage-6,7))*27:x,
  y:i===0&&stage>=3?1632:y,height,heading:i===0&&stage>=6?90:heading,
  tvoc:(high?735:45)+stage,eco2:(high?2050:475)+stage,sensorReady,sos,fixValid,
 }));
}
