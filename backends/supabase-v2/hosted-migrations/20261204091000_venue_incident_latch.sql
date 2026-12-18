create table firemask_private.venue_incidents (
 id uuid primary key default gen_random_uuid(),
 opened_at timestamptz not null,
 alarm_events jsonb not null check (jsonb_array_length(alarm_events) between 1 and 128),
 cleared_at timestamptz,
 clearance_note text
);
create unique index venue_one_open_incident
 on firemask_private.venue_incidents ((true)) where cleared_at is null;
create index venue_recent_clearances
 on firemask_private.venue_incidents (cleared_at) where cleared_at is not null;
alter table firemask_private.venue_incidents enable row level security;
grant select,insert,update on firemask_private.venue_incidents to service_role;

-- Match the modeled detector registry, not an arbitrary submitted address.
create function firemask_private.venue_registered_alarms(events jsonb) returns setof jsonb
language sql immutable security invoker set search_path='' as $$
 select event
 from jsonb_array_elements(events) as e(event)
 where event->>'state'='alarm'
   and split_part(event->>'address','/',2) in ('smoke','heat')
   and split_part(event->>'address','/',3)=''
   and split_part(event->>'address','/',1) = any(array[
    'hall-1','hall-2','hall-3','hall-4','hall-5','hall-6','hall-7','hall-8','hall-9',
    '2F-concourse','2F-north','3F-west','3F-central','3F-east','3F-south-west','3F-south-central','3F-south-east',
    '4F-west','4F-central','4F-east','4F-south-west','4F-south-central','4F-south-east',
    '5F-plum-blossom','5F-chrysanthemum','5F-camellia','5F-peony','5F-central','5F-sunflower-west','5F-sunflower-east',
    '5F-rose-3','5F-rose-2','5F-rose-1','5F-orchid','5F-bougainvillea',
    '6F-tulip','6F-narcissus','6F-jasmine','6F-osmanthus',
    'b1-a','b1-b','b1-c','b1-d','b1-e','b1-west-aisle','b1-east-aisle',
    'b2-plaza','b2-west','b2-east','b2-south','b2-junction'
   ]);
$$;

create function firemask_private.venue_capture_incident() returns trigger
language plpgsql security invoker set search_path='' as $$
declare
 incoming jsonb;
begin
 select jsonb_agg(event) into incoming
 from firemask_private.venue_registered_alarms(new.alarm_events) as a(event)
 where not exists (
  select 1 from firemask_private.venue_incidents prior
  where prior.cleared_at >= new.received_at - interval '5 minutes'
    and prior.alarm_events @> jsonb_build_array(event)
 );
 if incoming is null then return new; end if;
 insert into firemask_private.venue_incidents as incident(opened_at,alarm_events)
 values (new.received_at,incoming)
 on conflict ((true)) where cleared_at is null do update set alarm_events=(
  select jsonb_agg(event order by event->>'observed_at',event->>'address')
  from (
   select event from (
    select distinct event from jsonb_array_elements(incident.alarm_events || excluded.alarm_events) as e(event)
   ) as unique_events
   order by event->>'observed_at',event->>'address' limit 128
  ) as first_events
 );
 return new;
end $$;

create trigger venue_capture_incident after insert on firemask_private.venue_console_batches
 for each row execute function firemask_private.venue_capture_incident();

create function public.fm_pipeline_venue_all_clear(p_incident uuid,p_note text) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare
 moment timestamptz := clock_timestamp();
 existing firemask_private.venue_incidents%rowtype;
begin
 if p_note is null or char_length(btrim(p_note)) not between 8 and 240 then
  return jsonb_build_object('status','rejected','reason','clearance_note_required');
 end if;
 perform pg_catalog.pg_advisory_xact_lock(15019167);
 select * into existing from firemask_private.venue_incidents where id=p_incident;
 if not found then return jsonb_build_object('status','rejected','reason','incident_changed'); end if;
 if existing.cleared_at is not null then
  return jsonb_build_object('status','cleared','incident_id',p_incident,'cleared_at',existing.cleared_at);
 end if;
 if exists (
  select 1 from firemask_private.venue_console_selection s
  join firemask_private.venue_console_batches b using(run_id,sequence)
  cross join lateral firemask_private.venue_registered_alarms(b.alarm_events)
  where not s.paused and b.received_at > moment - interval '32 seconds'
 ) then return jsonb_build_object('status','rejected','reason','panel_still_reporting'); end if;
 update firemask_private.venue_incidents set cleared_at=moment,clearance_note=btrim(p_note)
 where id=p_incident;
 return jsonb_build_object('status','cleared','incident_id',p_incident,'cleared_at',moment);
end $$;
revoke all on function public.fm_pipeline_venue_all_clear(uuid,text) from public,anon,authenticated;
grant execute on function public.fm_pipeline_venue_all_clear(uuid,text) to service_role;

alter function public.fm_pipeline_venue_snapshot() rename to fm_pipeline_venue_telemetry;

create function public.fm_pipeline_venue_snapshot() returns jsonb
language sql security invoker set search_path='' as $$
 select public.fm_pipeline_venue_telemetry() || jsonb_build_object('incident',(
  select jsonb_build_object('id',id,'opened_at',opened_at,'alarm_events',alarm_events)
  from firemask_private.venue_incidents where cleared_at is null
 ));
$$;
revoke all on function public.fm_pipeline_venue_snapshot() from public,anon,authenticated;
grant execute on function public.fm_pipeline_venue_snapshot() to service_role;
