alter table firemask_private.venue_console_selection add column paused boolean not null default false;

create table firemask_private.venue_console_closed_runs (
 run_id uuid primary key,
 closed_at timestamptz not null
);
alter table firemask_private.venue_console_closed_runs enable row level security;
grant select,insert,delete on firemask_private.venue_console_closed_runs to service_role;

create or replace function public.fm_pipeline_venue_receive(p_request jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare
 run uuid := (p_request->>'run_id')::uuid;
 seq integer := (p_request->>'sequence')::integer;
 payload jsonb := p_request->'packets';
 moment timestamptz;
 old_packet jsonb;
 previous integer;
 active_run uuid;
 active_time timestamptz;
 active_paused boolean;
begin
 perform pg_catalog.pg_advisory_xact_lock(15019167);
 select packets,received_at into old_packet,moment from firemask_private.venue_console_batches where run_id=run and sequence=seq;
 if found then
  if old_packet<>payload then return jsonb_build_object('status','rejected','reason','changed_retry'); end if;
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
 insert into firemask_private.venue_console_batches values (run,seq,moment,payload);
 insert into firemask_private.venue_console_selection(singleton,run_id,sequence,paused) values(true,run,seq,false)
  on conflict(singleton) do update set run_id=excluded.run_id,sequence=excluded.sequence,paused=false;
 delete from firemask_private.venue_console_batches where received_at<moment-interval '2 hours'
   and not (run_id=run and sequence=seq);
 delete from firemask_private.venue_console_closed_runs where closed_at<moment-interval '24 hours'
   and run_id is distinct from active_run;
 return jsonb_build_object('status','accepted','run_id',run,'sequence',seq,'accepted',5,'received_at',moment);
end $$;

create function public.fm_pipeline_venue_control(p_run uuid,p_action text) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare
 active_run uuid;
begin
 if p_action not in ('pause','release') then return jsonb_build_object('status','rejected','reason','invalid_action'); end if;
 perform pg_catalog.pg_advisory_xact_lock(15019167);
 select run_id into active_run from firemask_private.venue_console_selection;
 if active_run is null then
  insert into firemask_private.venue_console_closed_runs values(p_run,clock_timestamp()) on conflict do nothing;
  return jsonb_build_object('status','scheduled');
 end if;
 if active_run is distinct from p_run then return jsonb_build_object('status','rejected','reason','sender_changed'); end if;
 insert into firemask_private.venue_console_closed_runs values(active_run,clock_timestamp()) on conflict do nothing;
 if p_action='pause' then
  update firemask_private.venue_console_selection set paused=true where run_id=active_run;
  return jsonb_build_object('status','paused','run_id',active_run);
 end if;
 delete from firemask_private.venue_console_selection where run_id=active_run;
 return jsonb_build_object('status','scheduled');
end $$;

-- Older Site builds are permitted to release paused or expired selections.
-- A legacy release request cannot stop a currently sending console.
create or replace function public.fm_pipeline_venue_release() returns jsonb
language plpgsql security invoker set search_path='' as $$
declare
 active_run uuid;
 active_time timestamptz;
 active_paused boolean;
begin
 perform pg_catalog.pg_advisory_xact_lock(15019167);
 select s.run_id,b.received_at,s.paused into active_run,active_time,active_paused
  from firemask_private.venue_console_selection s join firemask_private.venue_console_batches b using(run_id,sequence);
 if active_run is null then return jsonb_build_object('status','scheduled'); end if;
 if not active_paused and active_time>clock_timestamp()-interval '20 seconds'
  then return jsonb_build_object('status','rejected','reason','sender_active'); end if;
 return public.fm_pipeline_venue_control(active_run,'release');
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
  'paused',coalesce((select paused from console),false),
  'last_packet_at',coalesce((select received_at from console),(select max(received_at) from scheduled)),
  'reports',coalesce(
    (select jsonb_agg(packet||jsonb_build_object('received_at',console.received_at) order by packet->>'mask_id')
     from console cross join lateral jsonb_array_elements(console.packets) packet),
    (select jsonb_agg(to_jsonb(report) order by report.mask_id) from scheduled report),
    '[]'::jsonb)
 );
$$;

revoke all on function public.fm_pipeline_venue_control(uuid,text) from public,anon,authenticated;
grant execute on function public.fm_pipeline_venue_control(uuid,text) to service_role;
