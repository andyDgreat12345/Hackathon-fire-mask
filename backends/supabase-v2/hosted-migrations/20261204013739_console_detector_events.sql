-- A sender batch atomically stores the five mask readings and its detector reports.
alter table firemask_private.venue_console_batches add column alarm_events jsonb not null default '[]'::jsonb
 check (case when jsonb_typeof(alarm_events)='array' then jsonb_array_length(alarm_events)<=8 else false end);

create or replace function public.fm_pipeline_venue_receive(p_request jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare
 run uuid := (p_request->>'run_id')::uuid;
 seq integer := (p_request->>'sequence')::integer;
 payload jsonb := p_request->'packets';
 detectors jsonb := coalesce(p_request->'alarm_events','[]'::jsonb);
 moment timestamptz;
 old_packet jsonb;
 old_detectors jsonb;
 previous integer;
 active_run uuid;
 active_time timestamptz;
 active_paused boolean;
begin
 perform pg_catalog.pg_advisory_xact_lock(15019167);
 select packets,alarm_events,received_at into old_packet,old_detectors,moment from firemask_private.venue_console_batches where run_id=run and sequence=seq;
 if found then
  if old_packet<>payload or old_detectors<>detectors then return jsonb_build_object('status','rejected','reason','changed_retry'); end if;
  return jsonb_build_object('status','duplicate','run_id',run,'sequence',seq,'accepted',5,'received_at',moment);
 end if;
 if exists(select 1 from firemask_private.venue_console_closed_runs where run_id=run)
  then return jsonb_build_object('status','rejected','reason','run_closed'); end if;

 moment := clock_timestamp();
 select s.run_id,b.received_at,s.paused into active_run,active_time,active_paused
  from firemask_private.venue_console_selection s join firemask_private.venue_console_batches b using(run_id,sequence);
 if active_run is not null and active_run<>run then
  if not active_paused and active_time>moment-interval '20 seconds'
   then return jsonb_build_object('status','rejected','reason','sender_active'); end if;
  insert into firemask_private.venue_console_closed_runs values(active_run,moment) on conflict do nothing;
 end if;
 select max(sequence) into previous from firemask_private.venue_console_batches where run_id=run;
 if previous is not null and seq<=previous then return jsonb_build_object('status','rejected','reason','older_sequence'); end if;
 insert into firemask_private.venue_console_batches(run_id,sequence,received_at,packets,alarm_events)
 values (run,seq,moment,payload,detectors);
 insert into firemask_private.venue_console_selection(singleton,run_id,sequence,paused) values(true,run,seq,false)
  on conflict(singleton) do update set run_id=excluded.run_id,sequence=excluded.sequence,paused=false;
 delete from firemask_private.venue_console_batches where received_at<moment-interval '2 hours'
   and not (run_id=run and sequence=seq);
 delete from firemask_private.venue_console_closed_runs where closed_at<moment-interval '24 hours'
   and run_id is distinct from active_run;
 return jsonb_build_object('status','accepted','run_id',run,'sequence',seq,'accepted',5,'received_at',moment);
end $$;

create or replace function public.fm_pipeline_venue_snapshot() returns jsonb
language sql security invoker set search_path='' as $$
 with console as (
  select b.*,s.paused from firemask_private.venue_console_selection s
   join firemask_private.venue_console_batches b using(run_id,sequence)
 ), scheduled as (
  select * from firemask_private.venue_reports where tick=(select max(tick) from firemask_private.venue_reports)
 )
 select jsonb_build_object(
  'server_time',statement_timestamp(),
  'producer',case when exists(select 1 from console) then 'console' else 'scheduled' end,
  'sequence',(select sequence from console),'run_id',(select run_id from console),
  'alarm_events',coalesce((select alarm_events from console),'[]'::jsonb),
  'paused',coalesce((select paused from console),false),
  'last_packet_at',coalesce((select received_at from console),(select max(received_at) from scheduled)),
  'reports',coalesce(
    (select jsonb_agg(packet||jsonb_build_object('received_at',console.received_at) order by packet->>'mask_id')
     from console cross join lateral jsonb_array_elements(console.packets) packet),
    (select jsonb_agg(to_jsonb(report) order by report.mask_id) from scheduled report),
    '[]'::jsonb)
 );
$$;

-- The background feed keeps five masks visible. The sender owns incident scenarios.
create or replace function firemask_private.venue_produce() returns void
language plpgsql security invoker set search_path='' as $$
declare
  measured timestamptz := statement_timestamp();
  slot bigint := floor(extract(epoch from measured) / 10);
begin
  insert into firemask_private.venue_reports
    (tick,mask_id,measured_at,x,y,height,height_error,radius,heading,tvoc,eco2,sensor_ready,sos,fix_valid)
  select slot,reading.mask_id,measured,reading.x,reading.y,reading.height,.35,5,reading.heading,
    45 + (slot % 12)::integer,475 + (slot % 16)::integer,
    true,false,true
  from (values
    ('FM-01',2059,1506.5,16,180),
    ('FM-02',1680,1540,16,270),
    ('FM-03',1680,1572,16,180),
    ('FM-04',2845,1506.5,12,90),
    ('FM-05',660,1150,0,0)
  ) as reading(mask_id,x,y,height,heading)
  on conflict (tick,mask_id) do nothing;
  delete from firemask_private.venue_reports where tick < slot-720;
end $$;

