-- Only synthetic alarms enter this exercise desk. Routine telemetry keeps v2 admission semantics.
create table public.fm_v2_exercise_incidents (
  case_id bigint generated always as identity primary key,
  device_id text not null references public.fm_v2_devices on delete cascade,
  stream_id text not null,
  event_id text not null,
  occurred_at timestamptz,
  received_at timestamptz not null default clock_timestamp(),
  position jsonb not null,
  acknowledged_at timestamptz,
  acknowledged_by text,
  unique (device_id, stream_id, event_id)
);

create table public.fm_v2_exercise_receipts (
  device_id text not null references public.fm_v2_devices on delete cascade,
  stream_id text not null,
  seq bigint not null,
  digest text not null,
  received_at timestamptz not null,
  primary key (device_id, stream_id, seq)
);

alter table public.fm_v2_exercise_incidents enable row level security;
alter table public.fm_v2_exercise_receipts enable row level security;
revoke all on public.fm_v2_exercise_incidents, public.fm_v2_exercise_receipts from public, anon, authenticated;
grant select, insert, update on public.fm_v2_exercise_incidents to service_role;
grant select, insert on public.fm_v2_exercise_receipts to service_role;

create function public.fm_v2_exercise_receive(p_body text, p_credential_id text, p_priority boolean) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare
  packet jsonb := p_body::jsonb;
  device text := packet->>'device_id';
  stream text := packet->>'stream_id';
  seqno bigint := (packet->>'seq')::bigint;
  body_hash text := encode(sha256(convert_to(p_body,'UTF8')),'hex');
  receipt public.fm_v2_exercise_receipts%rowtype;
  result jsonb;
  arrived timestamptz;
  event jsonb;
  code integer := 202;
  stamp text;
begin
  -- Existing service API owns device credential resolution. No public grants to these tables/RPCs.
  if packet->>'source_mode' is distinct from 'synthetic_fixture'
     or not (jsonb_build_object('device_id',device,'issuer_id',packet->>'issuer_id',
         'profile_id',packet->>'profile_id','source_mode','synthetic_fixture') <@ coalesce(public.fm_v2_credential(p_credential_id),'{}'::jsonb)) then
    return jsonb_build_object('status',403,'body',jsonb_build_object('reason','not_exercise_device'));
  end if;
  if p_priority then
    arrived := clock_timestamp();
    insert into public.fm_v2_exercise_receipts (device_id,stream_id,seq,digest,received_at)
      values (device,stream,seqno,body_hash,arrived) on conflict do nothing;
    if not found then
      select * into strict receipt from public.fm_v2_exercise_receipts r
        where r.device_id=device and r.stream_id=stream and r.seq=seqno;
      if receipt.digest <> body_hash then
        return jsonb_build_object('status',422,'body',jsonb_build_object('reason','exercise_payload_conflict'));
      end if;
      arrived := receipt.received_at;
      code := 409;
    end if;
    stamp := to_char(arrived at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
    result := jsonb_build_object('status',code,'body',jsonb_build_object(
      'status',case when code=202 then 'accepted' else 'duplicate' end,'device_id',device,'stream_id',stream,
      'seq',seqno,'source_mode','synthetic_fixture','report_sha256',body_hash,'server_received_at',stamp));
  else
    result := public.fm_v2_admit(p_body,p_credential_id);
    code := (result->>'status')::int;
    if code in (202,409) then
      arrived := (result->'body'->>'server_received_at')::timestamptz;
    elsif code=429 or result->'body'->>'reason'='replayed_sequence_or_retired_stream' then
      -- Keep the transport rejection for telemetry. Preserve the SOS independently.
      arrived := clock_timestamp();
    else
      return result;
    end if;
  end if;

  for event in select value from jsonb_array_elements(packet->'events') loop
    if event->>'kind'='manual_alarm' and event->>'state'='pressed' then
      insert into public.fm_v2_exercise_incidents (device_id,stream_id,event_id,occurred_at,received_at,position)
      values (device,stream,event->>'event_id',(event->>'occurred_at')::timestamptz,arrived,packet->'position')
      on conflict (device_id,stream_id,event_id) do nothing;
    end if;
  end loop;
  return result;
end $$;

create view public.fm_v2_exercise_case_record with (security_invoker=true) as
select case_id::text as id, device_id, stream_id, event_id, occurred_at, received_at, position,
       acknowledged_at, acknowledged_by
from public.fm_v2_exercise_incidents;
revoke all on public.fm_v2_exercise_case_record from public, anon, authenticated;
grant select on public.fm_v2_exercise_case_record to service_role;

create function public.fm_v2_exercise_cases() returns jsonb
language sql stable security invoker set search_path='' as $$
  select coalesce(jsonb_agg(to_jsonb(c) order by c.received_at desc,c.id desc),'[]'::jsonb)
  from (select * from public.fm_v2_exercise_case_record order by received_at desc,id desc limit 30) c;
$$;

create function public.fm_v2_exercise_ack(p_case_id text,p_actor text) returns jsonb
language plpgsql security invoker set search_path='' as $$
begin
  update public.fm_v2_exercise_incidents
    set acknowledged_at=clock_timestamp(),acknowledged_by=p_actor
    where case_id=p_case_id::bigint and acknowledged_at is null;
  return (select to_jsonb(c) from public.fm_v2_exercise_case_record c where c.id=p_case_id);
end $$;

revoke all on function public.fm_v2_exercise_receive(text,text,boolean),public.fm_v2_exercise_cases(),
  public.fm_v2_exercise_ack(text,text) from public,anon,authenticated;
grant execute on function public.fm_v2_exercise_receive(text,text,boolean),public.fm_v2_exercise_cases(),
  public.fm_v2_exercise_ack(text,text) to service_role;
