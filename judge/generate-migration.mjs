import {writeFileSync} from 'node:fs';
import {scenarioPackets} from './scenario-packets.mjs';

const values=Array.from({length:18},(_,stage)=>
 `(${stage},'${JSON.stringify(scenarioPackets(stage))}'::jsonb)`
).join(',\n');
const sql=`-- Public competition scenario. Independent of the operator's incident selection.
create table firemask_private.conrad_demo_frames (
 stage integer primary key check(stage between 0 and 17),
 packets jsonb not null check(jsonb_typeof(packets)='array' and jsonb_array_length(packets)=5)
);
alter table firemask_private.conrad_demo_frames enable row level security;
revoke all on firemask_private.conrad_demo_frames from public, anon, authenticated;
grant select on firemask_private.conrad_demo_frames to service_role;
insert into firemask_private.conrad_demo_frames(stage,packets) values
${values};

create function public.fm_conrad_demo_snapshot() returns jsonb
language sql stable security invoker set search_path='' as $$
 with clock as (
  select statement_timestamp() as now, floor(extract(epoch from statement_timestamp())/10)::bigint as slot
 ), phase as (
  select now,slot, (slot%18)::integer as stage, to_timestamp(slot*10) as tick_at,
  to_timestamp((slot-slot%18)*10) as cycle_at from clock
 ), frame as (
  select p.*,f.packets from phase p join firemask_private.conrad_demo_frames f using(stage)
 ), detector as (
  select stage, case when stage between 3 and 15 then
   jsonb_build_array(
    jsonb_build_object('address','4F-west/smoke','observed_at',cycle_at+interval '30 seconds','state','alarm'),
    jsonb_build_object('address','4F-west/heat','observed_at',cycle_at+interval '35 seconds','state','alarm'))
   else '[]'::jsonb end as events from frame
 )
 select jsonb_build_object('server_time',now,'producer','scheduled','sequence',slot,
  'paused',false,'last_packet_at',tick_at,'alarm_events',events,
  'incident',case when frame.stage between 3 and 15 then
    jsonb_build_object('id',md5(cycle_at::text)::uuid,'opened_at',cycle_at+interval '30 seconds','alarm_events',events)
    else null end,
  'reports',(select jsonb_agg(packet||jsonb_build_object('measured_at',tick_at,'received_at',tick_at) order by packet->>'mask_id')
     from jsonb_array_elements(packets) packet))
 from frame join detector using(stage);
$$;
revoke all on function public.fm_conrad_demo_snapshot() from public,anon,authenticated;
grant execute on function public.fm_conrad_demo_snapshot() to service_role;
`;
writeFileSync(new URL('../backends/supabase-v2/hosted-migrations/20261218000000_conrad_demo.sql',import.meta.url),sql);
