-- Bound forensic reads instead of repeatedly materializing a 14 MB grading response.
create index fm_lab_readings_run_input on public.fm_lab_readings(run_id,input_id);
create function public.fm_pipeline_lab_score_meta(p_run uuid) returns jsonb
language sql stable security invoker set search_path='' as $$
 select jsonb_build_object('run',(select to_jsonb(r)-'scorecard' from public.fm_lab_runs r where run_id=p_run),
 'credentials',public.fm_pipeline_lab_public_keys(p_run),
 'cases',(select coalesce(jsonb_agg(to_jsonb(c)),'[]') from public.fm_lab_cases c where run_id=p_run),
 'exits',(select coalesce(jsonb_agg(jsonb_build_object('device_id',i.device_id,'seq',i.seq,'source',s)),'[]') from public.fm_lab_readings i
  cross join lateral jsonb_array_elements(i.sources) s where i.run_id=p_run and i.received_at is not null and s->>'kind'='exit_observer'));
$$;
create function public.fm_pipeline_lab_score_page(p_run uuid,p_after bigint) returns jsonb
language sql stable security invoker set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('input_id',i.input_id,'device_id',i.device_id,'seq',i.seq,'tick',i.captured_tick,
  'status',i.status,'captured_at',i.captured_at,'received_at',i.received_at,'computed_at',i.computed_at,'delivered_tick',i.delivered_tick,
  'floors',i.fusion->'current'->'estimate'->'floors','last_known',i.fusion->'last_known','conflict',i.fusion->'conflict',
  'calibration',i.fusion->'calibration','checkpoint',i.fusion->'checkpoint','sources',i.sources,
  'challenge',(select to_jsonb(c) from public.fm_lab_challenges c where c.run_id=i.run_id and c.device_id=i.device_id and c.seq=i.seq),
  'position',i.packet->'position','stream_id',i.packet->'stream_id','source_mode',i.packet->'source_mode',
  'model_height',i.result->'current'->'estimate'->'height','model_width',i.result->'current'->'estimate'->'width',
  'raw_body',i.raw_body,'packet',i.packet,'authentication',i.fusion->'authentication',
  'raw_unchanged',i.digest=encode(sha256(convert_to(i.raw_body,'UTF8')),'hex') and i.packet=i.raw_body::jsonb) order by i.input_id),'[]')
 from (select * from public.fm_lab_readings where run_id=p_run and input_id>p_after order by input_id limit 50) i;
$$;
create or replace function public.fm_pipeline_lab_snapshot(p_run uuid default null) returns jsonb
language plpgsql stable security invoker set search_path='' as $$declare b jsonb;rid uuid;begin
 b:=public.fm_pipeline_lab_snapshot_v4(p_run);rid:=(b->'run'->>'run_id')::uuid;
 return b||jsonb_build_object('cases',(select coalesce(jsonb_agg(c||jsonb_build_object('fusion',
  ((c->'fusion')-'evidence'-'checkpoint'-'calibration'-'interpretation')||jsonb_build_object('evidence','[]'::jsonb))),'[]') from jsonb_array_elements(b->'cases') c),
 'unverified_sos',(select coalesce(jsonb_agg(x),'[]') from (
  select input_id,device_id,seq,captured_at,received_at,fusion->'authentication'->'mask'->>'reason' as reason
  from public.fm_lab_readings where run_id=rid and status='done' and result->'authentication'->'mask'->>'valid'='false'
   and exists(select 1 from jsonb_array_elements(packet->'events') e where e->>'kind'='manual_alarm' and e->>'state'='pressed')
  order by input_id desc limit 20) x));
end $$;
revoke all on function public.fm_pipeline_lab_score_meta(uuid),public.fm_pipeline_lab_score_page(uuid,bigint),public.fm_pipeline_lab_snapshot(uuid) from public,anon,authenticated;
grant execute on function public.fm_pipeline_lab_score_meta(uuid),public.fm_pipeline_lab_score_page(uuid,bigint),public.fm_pipeline_lab_snapshot(uuid) to service_role;
