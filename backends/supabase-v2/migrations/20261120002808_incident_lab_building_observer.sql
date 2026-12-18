-- Simulation of a separately commissioned optical building feed. No device/anchor
-- credential can insert here. This is not a physical camera or independent operator.
alter table public.fm_lab_runs drop constraint fm_lab_runs_scenario_check;
alter table public.fm_lab_runs add constraint fm_lab_runs_scenario_check check(scenario in
 ('combined','gps_loss','offline_sos','conflicting','height_calibration','common_height_bias','placement_proximity','device_auth','independent_checks'));
create table public.fm_lab_building_tags(device_id text primary key,visual_tag_id text unique not null,observer_id text not null);
insert into public.fm_lab_building_tags select 'LAB-'||lpad(i::text,2,'0'),'visual-LAB-'||lpad(i::text,2,'0'),'exercise-optical-observer-a' from generate_series(1,50) i;
create table public.fm_lab_building_zones(zone_id text primary key,floors jsonb not null,building_id text not null default 'tower-a');
insert into public.fm_lab_building_zones select 'tower-a-zone-'||lpad(i::text,2,'0'),jsonb_build_array(i::text),'tower-a' from generate_series(1,10) i;
insert into public.fm_lab_building_zones values('tower-a-wide-zone','["1","2","3","4","5","6","7","8","9","10"]','tower-a');
insert into public.fm_lab_building_zones values('tower-a-zone-10b','["10"]','tower-a');
create table public.fm_lab_building_ticks(run_id uuid references public.fm_lab_runs,seq int,observed_at timestamptz not null,primary key(run_id,seq));
create table public.fm_lab_building_observations(
 run_id uuid not null references public.fm_lab_runs,device_id text not null,seq int not null,stream_id text not null,
 observer_id text not null,visual_tag_id text not null,zone_id text not null references public.fm_lab_building_zones,
 building_id text not null,observed_at timestamptz not null,source_mode text not null check(source_mode='synthetic_fixture'),
 registry_version text not null,primary key(run_id,device_id,seq,zone_id));
create table public.fm_lab_building_transitions(
 run_id uuid not null references public.fm_lab_runs,device_id text not null,visual_tag_id text not null,observer_id text not null,
 building_id text not null,from_zone text not null references public.fm_lab_building_zones,to_zone text not null references public.fm_lab_building_zones,
 observed_at timestamptz not null,source_mode text not null check(source_mode='synthetic_fixture'),primary key(run_id,device_id,observed_at));
create function public.fm_pipeline_lab_building_immutable() returns trigger language plpgsql security invoker set search_path='' as $$begin
 raise exception 'building_evidence_immutable';end $$;
do $$declare t text;begin
 foreach t in array array['fm_lab_building_tags','fm_lab_building_zones','fm_lab_building_ticks','fm_lab_building_observations','fm_lab_building_transitions'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke all on public.%I from public,anon,authenticated',t);
  execute format('grant select on public.%I to service_role',t);
  execute format('create trigger building_immutable before update or delete on public.%I for each row execute function public.fm_pipeline_lab_building_immutable()',t);
 end loop;
end $$;
grant insert on public.fm_lab_building_ticks,public.fm_lab_building_observations,public.fm_lab_building_transitions to service_role;

-- Only fixed exercise facts are accepted: no packet, floors, ranges or zone argument.
create function public.fm_pipeline_lab_building_tick(p_run uuid,p_lease uuid,p_tick int) returns timestamptz
language plpgsql security invoker set search_path='' as $$
declare r public.fm_lab_runs%rowtype;at timestamptz;begin
 select * into r from public.fm_lab_runs where run_id=p_run for update;
 if not found or r.status<>'running' or r.lease_id is distinct from p_lease or r.lease_until<clock_timestamp() or r.next_tick<>p_tick then raise exception 'lab_lease_lost';end if;
 select observed_at into at from public.fm_lab_building_ticks where run_id=p_run and seq=p_tick+1;
 if found then return at;end if;
 at:=clock_timestamp();insert into public.fm_lab_building_ticks values(p_run,p_tick+1,at);
 insert into public.fm_lab_building_observations
 select p_run,t.device_id,p_tick+1,'lab-'||p_run::text,t.observer_id,
  case when r.scenario='independent_checks' and i=15 then 'visual-LAB-16' else t.visual_tag_id end,
  case when r.scenario='independent_checks' and i=35 then 'tower-a-wide-zone'
   when r.scenario='independent_checks' and i in(30,50) then 'tower-a-zone-08'
   when r.scenario='independent_checks' and i=40 and p_tick>0 then 'tower-a-zone-10b'
   else 'tower-a-zone-'||lpad((((i-1)%10)+1)::text,2,'0') end,
  'tower-a',at+case when r.scenario='independent_checks' and i=10 then interval '-5 seconds'
   when r.scenario='independent_checks' and i=45 then interval '5 seconds' else interval '0 seconds' end,
  'synthetic_fixture','exercise-building-observer-v1'
 from generate_series(1,r.mask_count) i join public.fm_lab_building_tags t on t.device_id='LAB-'||lpad(i::text,2,'0')
 where not(r.scenario='independent_checks' and i=20);
 if r.scenario='independent_checks' and r.mask_count>=25 then
  insert into public.fm_lab_building_observations values(p_run,'LAB-25',p_tick+1,'lab-'||p_run::text,
   'exercise-optical-observer-a','visual-LAB-25','tower-a-zone-08','tower-a',at,'synthetic_fixture','exercise-building-observer-v1');
 end if;
 return at;end $$;

create function public.fm_pipeline_lab_building_context(p_run uuid,p_device text,p_seq int) returns jsonb
language sql stable security invoker set search_path='' as $$
 select jsonb_build_object('registration',(select to_jsonb(t) from public.fm_lab_building_tags t where device_id=p_device),
 'observations',(select coalesce(jsonb_agg(to_jsonb(o)||jsonb_build_object('floors',z.floors)),'[]') from public.fm_lab_building_observations o
  join public.fm_lab_building_zones z on z.zone_id=o.zone_id and z.building_id=o.building_id where o.run_id=p_run and o.device_id=p_device and o.seq=p_seq),
 'transitions',(select coalesce(jsonb_agg(to_jsonb(t)),'[]') from public.fm_lab_building_transitions t where t.run_id=p_run and t.device_id=p_device
  and t.observed_at between (select observed_at-interval '2 seconds' from public.fm_lab_building_ticks where run_id=p_run and seq=p_seq)
  and (select observed_at from public.fm_lab_building_ticks where run_id=p_run and seq=p_seq)));
$$;
alter function public.fm_pipeline_lab_jobs(uuid) rename to fm_pipeline_lab_jobs_v5;
create function public.fm_pipeline_lab_jobs(p_run uuid) returns jsonb language plpgsql security invoker set search_path='' as $$declare b jsonb;begin
 b:=public.fm_pipeline_lab_jobs_v5(p_run);if b is null then return null;end if;
 return b||jsonb_build_object('jobs',(select jsonb_agg(j||jsonb_build_object('building_observer',public.fm_pipeline_lab_building_context(p_run,j->'input'->'packet'->>'device_id',(j->'input'->'packet'->>'seq')::int))) from jsonb_array_elements(b->'jobs') j));
end $$;
alter function public.fm_pipeline_lab_score_page(uuid,bigint) rename to fm_pipeline_lab_score_page_v5;
create function public.fm_pipeline_lab_score_page(p_run uuid,p_after bigint) returns jsonb language sql stable security invoker set search_path='' as $$
 select coalesce(jsonb_agg(j||jsonb_build_object('building_context',public.fm_pipeline_lab_building_context(p_run,j->>'device_id',(j->>'seq')::int),
 'building_observer',(select fusion->'building_observer' from public.fm_lab_readings where input_id=(j->>'input_id')::bigint))),'[]')
 from jsonb_array_elements(public.fm_pipeline_lab_score_page_v5(p_run,p_after)) j;
$$;
alter function public.fm_pipeline_lab_score_data(uuid) rename to fm_pipeline_lab_score_data_v5;
create function public.fm_pipeline_lab_score_data(p_run uuid) returns jsonb language plpgsql stable security invoker set search_path='' as $$declare b jsonb;begin
 b:=public.fm_pipeline_lab_score_data_v5(p_run);return b||jsonb_build_object('readings',(
 select jsonb_agg(j||jsonb_build_object('building_context',public.fm_pipeline_lab_building_context(p_run,j->>'device_id',(j->>'seq')::int),
 'building_observer',(select fusion->'building_observer' from public.fm_lab_readings where input_id=(j->>'input_id')::bigint))) from jsonb_array_elements(b->'readings') j));end $$;
do $$declare f record;begin
 for f in select p.oid::regprocedure signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname like 'fm_pipeline_lab_%' loop
  execute format('revoke all on function %s from public,anon,authenticated',f.signature);execute format('grant execute on function %s to service_role',f.signature);
 end loop;end $$;
