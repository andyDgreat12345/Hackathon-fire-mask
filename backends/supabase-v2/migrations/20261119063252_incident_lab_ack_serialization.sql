-- Concurrent retries must observe the committed prior action, not race its insert.
create or replace function public.fm_pipeline_lab_ack(p_request jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare old public.fm_lab_actions%rowtype; c public.fm_lab_cases%rowtype;
begin
 perform pg_advisory_xact_lock(hashtext(p_request->>'operation_id'));
 select * into old from public.fm_lab_actions where operation_id=(p_request->>'operation_id')::uuid;
 if found then
  if old.case_id<>(p_request->>'case_id')::bigint or old.actor<>p_request->>'actor' or old.note<>p_request->>'note'
    then return jsonb_build_object('status',409,'error','operation_conflict'); end if;
  return jsonb_build_object('status',200,'duplicate',true);
 end if;
 select * into c from public.fm_lab_cases where case_id=(p_request->>'case_id')::bigint for update;
 if not found then return jsonb_build_object('status',404,'error','case_not_found'); end if;
 insert into public.fm_lab_actions(operation_id,case_id,actor,note) values((p_request->>'operation_id')::uuid,c.case_id,p_request->>'actor',p_request->>'note');
 update public.fm_lab_cases set acknowledged_at=coalesce(acknowledged_at,clock_timestamp()),acknowledged_by=coalesce(acknowledged_by,p_request->>'actor') where case_id=c.case_id;
 return jsonb_build_object('status',200,'duplicate',false);
end $$;
revoke all on function public.fm_pipeline_lab_ack(jsonb) from public,anon,authenticated;
grant execute on function public.fm_pipeline_lab_ack(jsonb) to service_role;
