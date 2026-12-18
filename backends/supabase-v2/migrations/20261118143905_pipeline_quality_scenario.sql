alter table public.fm_pipeline_runs drop constraint fm_pipeline_runs_scenario_check;
alter table public.fm_pipeline_runs add constraint fm_pipeline_runs_scenario_check
  check(scenario in ('clear','dropout','ambiguous','quality'));

create or replace function public.fm_pipeline_control(p_action text,p_scenario text,p_actor text) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare r public.fm_pipeline_runs%rowtype;
begin
  if p_action is null or p_action not in ('start','stop') or p_actor is null or length(p_actor)>120 then raise exception 'invalid_control'; end if;
  if p_action='start' and (p_scenario is null or p_scenario not in ('clear','dropout','ambiguous','quality')) then raise exception 'invalid_scenario'; end if;
  perform 1 from public.fm_pipeline_devices where device_id='SIM-SHENZHEN-01' and enabled for update;
  if not found then raise exception 'pipeline_not_provisioned'; end if;
  update public.fm_pipeline_runs set status='stopped',lease_until=null where device_id='SIM-SHENZHEN-01' and status='running';
  if p_action='start' then
    insert into public.fm_pipeline_runs(device_id,stream_id,scenario,actor)
      values('SIM-SHENZHEN-01','cloud-'||gen_random_uuid()::text,p_scenario,p_actor) returning * into r;
  end if;
  return jsonb_build_object('run',case when r.run_id is null then null else to_jsonb(r)-'pending_packet'-'lease_id' end);
end $$;
