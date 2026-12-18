import {buildVenuePacket,consoleRows} from '../backends/supabase-v2/functions/firemask-venue-live/packets.mjs';

// Both the SQL seed and the offline viewer use the same 18 sets of five packets.
export function scenarioPackets(stage) {
 const rows=consoleRows(stage>=16?0:stage);
 if(stage===0||stage>=16){
  for(const row of rows)Object.assign(row,{sos:false,tvoc:45,eco2:475});
 }
 return rows.map(row=>{
  const {measured_at,...packet}=buildVenuePacket(row,'2000-01-01T00:00:00.000Z');
  return packet;
 });
}
