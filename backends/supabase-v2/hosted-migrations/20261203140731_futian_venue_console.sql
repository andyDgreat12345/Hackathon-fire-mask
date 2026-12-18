create table firemask_private.venue_console_batches (
 run_id uuid not null,
 sequence integer not null check (sequence>0),
 received_at timestamptz not null,
 packets jsonb not null check (jsonb_typeof(packets)='array' and jsonb_array_length(packets)=5),
 primary key(run_id,sequence)
);
create index venue_console_received_idx on firemask_private.venue_console_batches (received_at);
create table firemask_private.venue_console_selection (
 singleton boolean primary key default true check(singleton),
 run_id uuid not null,
 sequence integer not null,
 foreign key(run_id,sequence) references firemask_private.venue_console_batches (run_id,sequence)
);
alter table firemask_private.venue_console_batches enable row level security;
alter table firemask_private.venue_console_selection enable row level security;
grant select,insert,update,delete on firemask_private.venue_console_selection to service_role;
grant select,insert,delete on firemask_private.venue_console_batches to service_role;

create function public.fm_pipeline_venue_receive(p_request jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare
 run uuid := (p_request->>'run_id')::uuid;
 seq integer := (p_request->>'sequence')::integer;
 payload jsonb := p_request->'packets';
 moment timestamptz := clock_timestamp();
 old_packet jsonb;
 previous integer;
begin
 perform pg_catalog.pg_advisory_xact_lock(15019167);
 select packets,received_at into old_packet,moment from firemask_private.venue_console_batches where run_id=run and sequence=seq;
 if found then
  if old_packet<>payload then return jsonb_build_object('status','rejected','reason','changed_retry'); end if;
  return jsonb_build_object('status','duplicate','run_id',run,'sequence',seq,'accepted',5,'received_at',moment);
 end if;
 select max(sequence) into previous from firemask_private.venue_console_batches where run_id=run;
 if previous is not null and seq<=previous then return jsonb_build_object('status','rejected','reason','older_sequence'); end if;
 moment := clock_timestamp();
 insert into firemask_private.venue_console_batches values (run,seq,moment,payload);
 insert into firemask_private.venue_console_selection values (true,run,seq)
 on conflict(singleton) do update set run_id=excluded.run_id,sequence=excluded.sequence;
 delete from firemask_private.venue_console_batches where received_at<moment-interval '2 hours'
   and not (run_id=run and sequence=seq);
 return jsonb_build_object('status','accepted','run_id',run,'sequence',seq,'accepted',5,'received_at',moment);
end $$;

create function public.fm_pipeline_venue_release() returns jsonb
language plpgsql security invoker set search_path='' as $$
begin
 perform pg_catalog.pg_advisory_xact_lock(15019167);
 delete from firemask_private.venue_console_selection;
 return jsonb_build_object('status','scheduled');
end $$;

create or replace function public.fm_pipeline_venue_snapshot() returns jsonb
language sql security invoker set search_path='' as $$
 with console as (
  select b.* from firemask_private.venue_console_selection s
   join firemask_private.venue_console_batches b using(run_id,sequence)
 )
 select jsonb_build_object(
  'server_time',statement_timestamp(),
  'producer',case when exists(select 1 from console) then 'console' else 'scheduled' end,
  'sequence',(select sequence from console),
  'reports',coalesce(
    (select jsonb_agg(packet||jsonb_build_object('received_at',console.received_at) order by packet->>'mask_id')
     from console cross join lateral jsonb_array_elements(console.packets) packet),
    (select jsonb_agg(to_jsonb(report) order by report.mask_id) from firemask_private.venue_reports report
     where tick=(select max(tick) from firemask_private.venue_reports)),
    '[]'::jsonb)
 );
$$;
revoke all on function public.fm_pipeline_venue_receive(jsonb),public.fm_pipeline_venue_release() from public,anon,authenticated;
grant execute on function public.fm_pipeline_venue_receive(jsonb),public.fm_pipeline_venue_release() to service_role;
