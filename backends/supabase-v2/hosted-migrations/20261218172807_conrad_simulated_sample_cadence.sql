-- Only the synthetic competition producer changes. Each 10-second scenario
-- frame emits a new simulated sample at 0, 2, 4, 6 and 8 seconds. Position,
-- heading and sensor values hold until the next frame. No real data is restamped.
create or replace function public.fm_conrad_demo_snapshot() returns jsonb
language sql stable security invoker set search_path='' as $$
 with clock as (
  select statement_timestamp() as now, floor(extract(epoch from statement_timestamp())/10)::bigint as slot
 ), phase as (
  select now,slot, (slot%18)::integer as stage,
  to_timestamp(2*floor(extract(epoch from now)/2)) as tick_at,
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
