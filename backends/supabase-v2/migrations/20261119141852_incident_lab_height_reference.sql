-- Evidence/reference diagnostics are additive; original runs, packets and analyses stay immutable.
alter table public.fm_lab_runs drop constraint fm_lab_runs_scenario_check;
alter table public.fm_lab_runs add constraint fm_lab_runs_scenario_check
 check(scenario in ('combined','gps_loss','offline_sos','conflicting','height_calibration'));

create or replace function public.fm_pipeline_lab_score_data(p_run uuid) returns jsonb
language sql stable security invoker set search_path='' as $$
 select jsonb_build_object('run',(select to_jsonb(r)-'scorecard' from public.fm_lab_runs r where run_id=p_run),
 'readings',(select coalesce(jsonb_agg(jsonb_build_object('input_id',input_id,'device_id',device_id,'seq',seq,'tick',captured_tick,
  'status',status,'captured_at',captured_at,'received_at',received_at,'computed_at',computed_at,'delivered_tick',delivered_tick,
  'floors',fusion->'current'->'estimate'->'floors','last_known',fusion->'last_known','conflict',fusion->'conflict',
  'fusion_version',fusion->'version','calibration',fusion->'calibration','sources',sources,
  'position',packet->'position','stream_id',packet->'stream_id','source_mode',packet->'source_mode',
  'model_height',result->'current'->'estimate'->'height','model_width',result->'current'->'estimate'->'width',
  'raw_unchanged',digest=encode(sha256(convert_to(raw_body,'UTF8')),'hex') and packet=raw_body::jsonb) order by input_id),'[]')
  from public.fm_lab_readings where run_id=p_run),
 'cases',(select coalesce(jsonb_agg(to_jsonb(c)),'[]') from public.fm_lab_cases c where run_id=p_run),
 'exits',(select coalesce(jsonb_agg(jsonb_build_object('device_id',i.device_id,'seq',i.seq,'source',s)),'[]') from public.fm_lab_readings i
  cross join lateral jsonb_array_elements(i.sources) s where i.run_id=p_run and i.received_at is not null and s->>'kind'='exit_observer'));
$$;
revoke all on function public.fm_pipeline_lab_score_data(uuid) from public,anon,authenticated;
grant execute on function public.fm_pipeline_lab_score_data(uuid) to service_role;
