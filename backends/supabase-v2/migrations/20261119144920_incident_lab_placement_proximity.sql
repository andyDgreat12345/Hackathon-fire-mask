alter table public.fm_lab_runs drop constraint fm_lab_runs_scenario_check;
alter table public.fm_lab_runs add constraint fm_lab_runs_scenario_check
 check(scenario in ('combined','gps_loss','offline_sos','conflicting','height_calibration','common_height_bias','placement_proximity'));

create table public.fm_lab_challenges (
 run_id uuid not null references public.fm_lab_runs,device_id text not null,seq int not null check(seq between 1 and 24),
 stream_id text not null,radio_tag_id text not null,challenge_id uuid not null default gen_random_uuid() unique,
 issued_at timestamptz not null default clock_timestamp(),primary key(run_id,device_id,seq)
);
alter table public.fm_lab_challenges enable row level security;
revoke all on public.fm_lab_challenges from public,anon,authenticated;
grant select,insert on public.fm_lab_challenges to service_role;
create function public.fm_pipeline_lab_challenges(p_run uuid,p_lease uuid,p_tick int,p_devices jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare r public.fm_lab_runs%rowtype;d text;
begin
 select * into r from public.fm_lab_runs where run_id=p_run for update;
 if not found or r.status<>'running' or r.lease_id is distinct from p_lease or r.lease_until<clock_timestamp() or r.next_tick<>p_tick
  then raise exception 'lab_lease_lost'; end if;
 if jsonb_typeof(p_devices)<>'array' or jsonb_array_length(p_devices)>r.mask_count or
  (select count(distinct value) from jsonb_array_elements_text(p_devices))<>jsonb_array_length(p_devices) then raise exception 'lab_challenge_devices';end if;
 for d in select value from jsonb_array_elements_text(p_devices) loop
  if d !~ '^LAB-[0-9]{2}$' or substring(d from 5)::int not between 1 and r.mask_count then raise exception 'lab_challenge_device';end if;
  insert into public.fm_lab_challenges(run_id,device_id,seq,stream_id,radio_tag_id)
   values(p_run,d,p_tick+1,'lab-'||p_run::text,'radio-'||d) on conflict do nothing;
 end loop;
 return (select coalesce(jsonb_agg(to_jsonb(c)),'[]') from public.fm_lab_challenges c
  where run_id=p_run and seq=p_tick+1 and device_id in(select value from jsonb_array_elements_text(p_devices)));
end $$;
revoke all on function public.fm_pipeline_lab_challenges(uuid,uuid,int,jsonb) from public,anon,authenticated;
grant execute on function public.fm_pipeline_lab_challenges(uuid,uuid,int,jsonb) to service_role;

create or replace function public.fm_pipeline_lab_jobs(p_run uuid) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare chosen bigint[]; contexts jsonb;
begin
 update public.fm_lab_readings set status='dead',lease_until=null where run_id=p_run and attempts>=5
  and status in ('queued','processing') and (lease_until is null or lease_until<clock_timestamp());
 select array_agg(input_id) into chosen from (
  select i.input_id from public.fm_lab_readings i where i.run_id=p_run and i.attempts<5
   and (i.status='queued' or i.status='processing' and i.lease_until<clock_timestamp()) and not exists(
     select 1 from public.fm_lab_readings earlier where earlier.run_id=i.run_id and earlier.device_id=i.device_id
      and earlier.seq<i.seq and earlier.status in ('queued','processing','outbox'))
   order by i.input_id for update skip locked limit 50) q;
 if chosen is null then return null; end if;
 update public.fm_lab_readings set status='processing',attempts=attempts+1,lease_id=gen_random_uuid(),lease_until=clock_timestamp()+interval '90 seconds'
  where input_id=any(chosen);
 select jsonb_agg(jsonb_build_object('input',jsonb_build_object('input_id',i.input_id,'packet',i.packet,'received_at',i.received_at),
  'lease_id',i.lease_id,'sources',i.sources,
  'challenge',(select to_jsonb(c) from public.fm_lab_challenges c where c.run_id=i.run_id and c.device_id=i.device_id and c.seq=i.seq),
  'history',(select jsonb_agg(h.packet order by h.seq) from
    (select x.packet,x.seq from public.fm_lab_readings x where x.run_id=p_run and x.device_id=i.device_id
      and x.seq<=i.seq and x.received_at is not null order by x.seq desc limit 12) h),
  'previous_fusion',(select x.fusion from public.fm_lab_readings x where x.run_id=p_run and x.device_id=i.device_id
    and x.seq<i.seq and x.status='done' order by x.seq desc limit 1)) order by i.input_id) into contexts
  from public.fm_lab_readings i where i.input_id=any(chosen);
 return jsonb_build_object('jobs',contexts,'profiles',(select jsonb_agg(to_jsonb(p)) from public.fm_pipeline_profiles p));
end $$;

create or replace function public.fm_pipeline_lab_score_data(p_run uuid) returns jsonb
language sql stable security invoker set search_path='' as $$
 select jsonb_build_object('run',(select to_jsonb(r)-'scorecard' from public.fm_lab_runs r where run_id=p_run),
 'readings',(select coalesce(jsonb_agg(jsonb_build_object('input_id',input_id,'device_id',device_id,'seq',seq,'tick',captured_tick,
  'status',status,'captured_at',captured_at,'received_at',received_at,'computed_at',computed_at,'delivered_tick',delivered_tick,
  'floors',fusion->'current'->'estimate'->'floors','last_known',fusion->'last_known','conflict',fusion->'conflict',
  'fusion_version',fusion->'version','calibration',fusion->'calibration','checkpoint',fusion->'checkpoint','sources',sources,
  'challenge',(select to_jsonb(c) from public.fm_lab_challenges c where c.run_id=i.run_id and c.device_id=i.device_id and c.seq=i.seq),
  'position',packet->'position','stream_id',packet->'stream_id','source_mode',packet->'source_mode',
  'model_height',result->'current'->'estimate'->'height','model_width',result->'current'->'estimate'->'width',
  'raw_unchanged',digest=encode(sha256(convert_to(raw_body,'UTF8')),'hex') and packet=raw_body::jsonb) order by input_id),'[]')
  from public.fm_lab_readings i where run_id=p_run),
 'cases',(select coalesce(jsonb_agg(to_jsonb(c)),'[]') from public.fm_lab_cases c where run_id=p_run),
 'exits',(select coalesce(jsonb_agg(jsonb_build_object('device_id',i.device_id,'seq',i.seq,'source',s)),'[]') from public.fm_lab_readings i
  cross join lateral jsonb_array_elements(i.sources) s where i.run_id=p_run and i.received_at is not null and s->>'kind'='exit_observer'));
$$;
revoke all on function public.fm_pipeline_lab_jobs(uuid),public.fm_pipeline_lab_score_data(uuid) from public,anon,authenticated;
grant execute on function public.fm_pipeline_lab_jobs(uuid),public.fm_pipeline_lab_score_data(uuid) to service_role;
