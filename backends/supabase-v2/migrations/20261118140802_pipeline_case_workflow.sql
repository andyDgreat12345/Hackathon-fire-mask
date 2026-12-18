-- Operator outcomes are independent of sensor inference. No automatic escape confirmation.
create table public.fm_pipeline_case_outcomes (
  case_id bigint primary key references public.fm_v2_exercise_incidents on delete cascade,
  resolved_at timestamptz,
  resolved_by text,
  outcome text check(outcome in ('exit_confirmed','assistance_completed','test_completed')),
  note text,
  check ((resolved_at is null and resolved_by is null and outcome is null and note is null)
    or (resolved_at is not null and resolved_by is not null and outcome is not null and length(note) between 8 and 500))
);
create table public.fm_pipeline_case_actions (
  operation_id uuid primary key,
  case_id bigint not null references public.fm_v2_exercise_incidents on delete cascade,
  action text not null check(action in ('resolve','reopen')),
  outcome text,
  note text not null check(length(note) between 8 and 500),
  actor text not null,
  occurred_at timestamptz not null default clock_timestamp(),
  request jsonb not null
);
create index fm_pipeline_case_actions_history on public.fm_pipeline_case_actions(case_id,occurred_at);
alter table public.fm_pipeline_case_outcomes enable row level security;
alter table public.fm_pipeline_case_actions enable row level security;
revoke all on public.fm_pipeline_case_outcomes,public.fm_pipeline_case_actions from public,anon,authenticated;
grant select,insert,update on public.fm_pipeline_case_outcomes to service_role;
grant select,insert on public.fm_pipeline_case_actions to service_role;

create function public.fm_pipeline_case_action(p_request jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare
  incident public.fm_v2_exercise_incidents%rowtype;
  old_action public.fm_pipeline_case_actions%rowtype;
  closed public.fm_pipeline_case_outcomes%rowtype;
  stamp timestamptz := clock_timestamp();
  cid bigint := (p_request->>'case_id')::bigint;
  op uuid := (p_request->>'operation_id')::uuid;
  verb text := p_request->>'action';
begin
  if op is null or cid is null or verb is null or verb not in ('resolve','reopen') or p_request->>'note' is null or length(trim(p_request->>'note')) not between 8 and 500
    or p_request->>'actor' is null or length(p_request->>'actor') not between 1 and 100
    or (verb='resolve' and (p_request->>'outcome' is null or p_request->>'outcome' not in ('exit_confirmed','assistance_completed','test_completed')))
    or (verb='reopen' and p_request->>'outcome' is not null) then
    return jsonb_build_object('status',422,'reason','invalid_case_action');
  end if;
  perform pg_advisory_xact_lock(hashtextextended(op::text,0));
  select c.* into incident from public.fm_v2_exercise_incidents c
    join public.fm_pipeline_devices pd using(device_id)
    where c.case_id=cid and exists(select 1 from public.fm_pipeline_inputs i
      where i.device_id=c.device_id and i.stream_id=c.stream_id and i.packet->>'source_mode'='synthetic_fixture'
      and exists(select 1 from jsonb_array_elements(i.packet->'events') e where e->>'event_id'=c.event_id))
    for update of c;
  if not found then return jsonb_build_object('status',404,'reason','case_not_found'); end if;
  select * into old_action from public.fm_pipeline_case_actions where operation_id=op;
  if found then
    if old_action.request<>p_request then return jsonb_build_object('status',409,'reason','operation_conflict'); end if;
    return jsonb_build_object('status',200,'duplicate',true,'operation_id',op);
  end if;
  select * into closed from public.fm_pipeline_case_outcomes where case_id=cid;
  if verb='resolve' then
    if incident.acknowledged_at is null then return jsonb_build_object('status',409,'reason','acknowledge_first'); end if;
    if closed.resolved_at is not null then return jsonb_build_object('status',409,'reason','case_already_resolved'); end if;
    insert into public.fm_pipeline_case_outcomes(case_id,resolved_at,resolved_by,outcome,note)
      values(cid,stamp,p_request->>'actor',p_request->>'outcome',p_request->>'note')
      on conflict(case_id) do update set resolved_at=excluded.resolved_at,resolved_by=excluded.resolved_by,
        outcome=excluded.outcome,note=excluded.note;
  else
    if closed.resolved_at is null then return jsonb_build_object('status',409,'reason','case_not_resolved'); end if;
    update public.fm_pipeline_case_outcomes set resolved_at=null,resolved_by=null,outcome=null,note=null where case_id=cid;
  end if;
  insert into public.fm_pipeline_case_actions(operation_id,case_id,action,outcome,note,actor,occurred_at,request)
    values(op,cid,verb,p_request->>'outcome',p_request->>'note',p_request->>'actor',stamp,p_request);
  return jsonb_build_object('status',200,'duplicate',false,'operation_id',op);
end $$;

alter function public.fm_pipeline_snapshot() rename to fm_pipeline_snapshot_core;
create function public.fm_pipeline_snapshot() returns jsonb
language sql stable security invoker set search_path='' as $$
with base as (select public.fm_pipeline_snapshot_core() body), cases as (
  select coalesce(jsonb_agg(c || jsonb_build_object(
    'workflow_status',case when o.resolved_at is not null then 'resolved' when c->>'acknowledged_at' is not null then 'acknowledged' else 'open' end,
    'resolved_at',o.resolved_at,'resolved_by',o.resolved_by,'outcome',o.outcome,'resolution_note',o.note,
    'timeline',(select jsonb_agg(event order by event->>'at') from (
      select jsonb_build_object('action','received','at',c->>'received_at','actor','signed-mask-receiver','note','Synthetic SOS received') event
      union all select jsonb_build_object('action','acknowledged','at',c->>'acknowledged_at','actor',c->>'acknowledged_by','note','Operator acknowledged SOS') where c->>'acknowledged_at' is not null
      union all select jsonb_build_object('action',a.action,'at',a.occurred_at,'actor',a.actor,'note',a.note,'outcome',a.outcome)
        from public.fm_pipeline_case_actions a where a.case_id=(c->>'id')::bigint
    ) events)
  ) order by c->>'received_at' desc),'[]'::jsonb) body
  from base,jsonb_array_elements(base.body->'cases') c
  left join public.fm_pipeline_case_outcomes o on o.case_id=(c->>'id')::bigint
)
select jsonb_set(base.body,'{cases}',cases.body) from base,cases;
$$;
revoke all on function public.fm_pipeline_case_action(jsonb),public.fm_pipeline_snapshot() from public,anon,authenticated;
grant execute on function public.fm_pipeline_case_action(jsonb),public.fm_pipeline_snapshot() to service_role;
