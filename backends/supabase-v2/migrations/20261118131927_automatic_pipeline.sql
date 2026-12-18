-- Opt-in synthetic processing. Physical device intake retains its existing gate.
create table public.fm_pipeline_profiles (
  building_id text primary key,
  reference_id text not null unique,
  profile jsonb not null,
  provenance text not null,
  revision text not null
);
create table public.fm_pipeline_devices (
  device_id text primary key references public.fm_v2_devices,
  enabled boolean not null default false,
  freshness_seconds integer not null default 15 check (freshness_seconds between 5 and 120)
);
create table public.fm_pipeline_worker_keys (key_id text primary key,token_sha256 text not null);
alter table public.fm_pipeline_worker_keys enable row level security;
revoke all on public.fm_pipeline_worker_keys from public,anon,authenticated;
grant select on public.fm_pipeline_worker_keys to service_role;
create table public.fm_pipeline_inputs (
  input_id bigint generated always as identity primary key,
  device_id text not null references public.fm_pipeline_devices,
  stream_id text not null,
  seq bigint not null,
  packet jsonb not null,
  digest text not null,
  received_at timestamptz not null,
  unique(device_id,stream_id,seq)
);
create table public.fm_pipeline_jobs (
  input_id bigint primary key references public.fm_pipeline_inputs,
  model_version text not null default 'floorlab-synthetic-v1',
  status text not null default 'queued' check(status in ('queued','processing','done','dead')),
  attempts integer not null default 0,
  available_at timestamptz not null default clock_timestamp(),
  lease_id uuid,
  lease_until timestamptz,
  last_error text,
  completed_at timestamptz
);
create index fm_pipeline_jobs_ready on public.fm_pipeline_jobs(status,available_at,input_id);
create table public.fm_pipeline_estimates (
  input_id bigint primary key references public.fm_pipeline_inputs,
  model_version text not null,
  result jsonb not null,
  computed_at timestamptz not null default clock_timestamp()
);
create table public.fm_pipeline_current (
  device_id text primary key references public.fm_pipeline_devices,
  input_id bigint not null references public.fm_pipeline_inputs,
  stream_id text not null,
  seq bigint not null,
  sample_time timestamptz not null,
  result jsonb not null,
  computed_at timestamptz not null default clock_timestamp()
);
create table public.fm_pipeline_runs (
  run_id uuid primary key default gen_random_uuid(),
  device_id text not null references public.fm_pipeline_devices,
  stream_id text not null unique,
  scenario text not null check(scenario in ('clear','dropout','ambiguous')),
  status text not null default 'running' check(status in ('running','stopped','completed','expired')),
  next_seq integer not null default 1,
  pending_packet jsonb,
  started_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null default clock_timestamp() + interval '5 minutes',
  lease_id uuid,
  lease_until timestamptz,
  actor text not null,
  last_error text
);
create unique index fm_pipeline_one_run on public.fm_pipeline_runs(device_id) where status='running';

do $$ declare name text; begin
  foreach name in array array['profiles','devices','inputs','jobs','estimates','current','runs'] loop
    execute format('alter table public.%I enable row level security','fm_pipeline_'||name);
    execute format('revoke all on public.%I from public,anon,authenticated','fm_pipeline_'||name);
    execute format('grant select,insert,update on public.%I to service_role','fm_pipeline_'||name);
  end loop;
end $$;
grant usage,select on sequence public.fm_pipeline_inputs_input_id_seq to service_role;

-- Receipt, queue entry and SOS creation commit together. No browser is involved.
create function public.fm_pipeline_receive(p_body text,p_credential_id text,p_priority boolean) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare p jsonb:=p_body::jsonb; r jsonb; input bigint; body_digest text;
begin
  if exists(select 1 from public.fm_pipeline_inputs i where i.device_id=p->>'device_id'
    and i.stream_id=p->>'stream_id' and i.seq=(p->>'seq')::bigint
    and i.digest<>encode(sha256(convert_to(p_body,'UTF8')),'hex')) then
    return jsonb_build_object('status',422,'body',jsonb_build_object('reason','pipeline_sequence_payload_conflict'));
  end if;
  if p->>'source_mode'='synthetic_fixture' and exists(
    select 1 from jsonb_array_elements(p->'events') e where e->>'kind'='manual_alarm' and e->>'state'='pressed'
  ) then
    r:=public.fm_v2_exercise_receive(p_body,p_credential_id,p_priority);
  else
    r:=public.fm_v2_admit(p_body,p_credential_id);
  end if;
  if (r->>'status')::int not in (202,409) then return r; end if;
  if p->>'source_mode'='synthetic_fixture' and exists(
    select 1 from public.fm_pipeline_devices where device_id=p->>'device_id' and enabled
  ) then
    body_digest:=r->'body'->>'report_sha256';
    insert into public.fm_pipeline_inputs(device_id,stream_id,seq,packet,digest,received_at)
      values(p->>'device_id',p->>'stream_id',(p->>'seq')::bigint,p,body_digest,(r->'body'->>'server_received_at')::timestamptz)
      on conflict(device_id,stream_id,seq) do nothing returning input_id into input;
    if input is not null then
      insert into public.fm_pipeline_jobs(input_id) values(input);
    elsif not exists(select 1 from public.fm_pipeline_inputs i where i.device_id=p->>'device_id'
      and i.stream_id=p->>'stream_id' and i.seq=(p->>'seq')::bigint and i.digest=body_digest) then
      raise exception 'pipeline_receipt_conflict';
    end if;
    update public.fm_pipeline_runs set next_seq=next_seq+1,pending_packet=null,
      status=case when next_seq>=case scenario when 'clear' then 21 when 'dropout' then 29 else 25 end then 'completed' else status end
      where device_id=p->>'device_id' and stream_id=p->>'stream_id' and status='running'
        and next_seq=(p->>'seq')::integer and pending_packet=p;
  end if;
  return r;
end $$;

-- A lease prevents concurrent processors; later samples wait for earlier jobs in their stream.
create function public.fm_pipeline_claim() returns jsonb
language plpgsql security invoker set search_path='' as $$
declare j public.fm_pipeline_jobs%rowtype; i public.fm_pipeline_inputs%rowtype;
begin
  update public.fm_pipeline_jobs set status='dead',last_error='attempt_limit'
    where attempts>=5 and status in ('queued','processing') and coalesce(lease_until,available_at)<clock_timestamp();
  select job.* into j from public.fm_pipeline_jobs job join public.fm_pipeline_inputs src using(input_id)
    where (job.status='queued' and job.available_at<=clock_timestamp() or job.status='processing' and job.lease_until<clock_timestamp())
      and job.attempts<5 and not exists(
        select 1 from public.fm_pipeline_jobs earlier join public.fm_pipeline_inputs prev using(input_id)
        where prev.device_id=src.device_id and prev.stream_id=src.stream_id and prev.seq<src.seq
          and earlier.status in ('queued','processing'))
    order by job.input_id for update of job skip locked limit 1;
  if not found then return null; end if;
  update public.fm_pipeline_jobs set status='processing',attempts=attempts+1,lease_id=gen_random_uuid(),
    lease_until=clock_timestamp()+interval '30 seconds' where input_id=j.input_id returning * into j;
  select * into strict i from public.fm_pipeline_inputs where input_id=j.input_id;
  return jsonb_build_object('job',to_jsonb(j),'input',to_jsonb(i),
    'history',(select coalesce(jsonb_agg(x.packet order by x.seq),'[]') from
      (select packet,seq from public.fm_pipeline_inputs where device_id=i.device_id and stream_id=i.stream_id
        and seq<=i.seq order by seq desc limit 12) x),
    'profiles',(select coalesce(jsonb_agg(to_jsonb(p)),'[]') from public.fm_pipeline_profiles p),
    'previous',(select result from public.fm_pipeline_current where device_id=i.device_id and stream_id=i.stream_id),
    'freshness_seconds',(select freshness_seconds from public.fm_pipeline_devices where device_id=i.device_id));
end $$;

create function public.fm_pipeline_finish(p_input_id bigint,p_lease uuid,p_result jsonb) returns boolean
language plpgsql security invoker set search_path='' as $$
declare i public.fm_pipeline_inputs%rowtype; j public.fm_pipeline_jobs%rowtype;
begin
  select * into j from public.fm_pipeline_jobs where input_id=p_input_id for update;
  if j.status<>'processing' or j.lease_id is distinct from p_lease or j.lease_until<clock_timestamp() then return false; end if;
  select * into strict i from public.fm_pipeline_inputs where input_id=p_input_id;
  if p_result->>'device_id' is distinct from i.device_id or p_result->>'stream_id' is distinct from i.stream_id
    or (p_result->>'seq')::bigint is distinct from i.seq or p_result->>'model_version' is distinct from j.model_version
    or p_result->>'source_mode' is distinct from 'synthetic_fixture' then raise exception 'analysis_identity_mismatch'; end if;
  insert into public.fm_pipeline_estimates(input_id,model_version,result) values(p_input_id,j.model_version,p_result)
    on conflict(input_id) do nothing;
  insert into public.fm_pipeline_current(device_id,input_id,stream_id,seq,sample_time,result)
    values(i.device_id,i.input_id,i.stream_id,i.seq,(i.packet->>'sample_time')::timestamptz,p_result)
    on conflict(device_id) do update set input_id=excluded.input_id,stream_id=excluded.stream_id,seq=excluded.seq,
      sample_time=excluded.sample_time,result=excluded.result,computed_at=clock_timestamp()
    where (excluded.stream_id=fm_pipeline_current.stream_id and excluded.seq>fm_pipeline_current.seq
      and excluded.sample_time>=fm_pipeline_current.sample_time) or
      (excluded.stream_id<>fm_pipeline_current.stream_id and excluded.sample_time>fm_pipeline_current.sample_time);
  update public.fm_pipeline_jobs set status='done',completed_at=clock_timestamp(),lease_until=null,last_error=null where input_id=p_input_id;
  return true;
end $$;

create function public.fm_pipeline_fail(p_input_id bigint,p_lease uuid,p_error text) returns boolean
language plpgsql security invoker set search_path='' as $$
begin
  update public.fm_pipeline_jobs set status=case when attempts>=5 then 'dead' else 'queued' end,
    available_at=clock_timestamp()+make_interval(secs=>least(60,attempts*2)),lease_until=null,last_error=left(p_error,120)
    where input_id=p_input_id and lease_id=p_lease and status='processing';
  return found;
end $$;

create function public.fm_pipeline_control(p_action text,p_scenario text,p_actor text) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare r public.fm_pipeline_runs%rowtype;
begin
  if p_action not in ('start','stop') or p_actor is null or length(p_actor)>120 then raise exception 'invalid_control'; end if;
  perform 1 from public.fm_pipeline_devices where device_id='SIM-SHENZHEN-01' and enabled for update;
  if not found then raise exception 'pipeline_not_provisioned'; end if;
  update public.fm_pipeline_runs set status='stopped',lease_until=null where device_id='SIM-SHENZHEN-01' and status='running';
  if p_action='start' then
    if p_scenario not in ('clear','dropout','ambiguous') then raise exception 'invalid_scenario'; end if;
    insert into public.fm_pipeline_runs(device_id,stream_id,scenario,actor)
      values('SIM-SHENZHEN-01','cloud-'||gen_random_uuid()::text,p_scenario,p_actor) returning * into r;
  end if;
  return jsonb_build_object('run',case when r.run_id is null then null else to_jsonb(r)-'pending_packet'-'lease_id' end);
end $$;

create function public.fm_pipeline_sim_claim() returns jsonb
language plpgsql security invoker set search_path='' as $$
declare r public.fm_pipeline_runs%rowtype;
begin
  update public.fm_pipeline_runs set status='expired',lease_until=null where status='running' and expires_at<clock_timestamp();
  select * into r from public.fm_pipeline_runs where status='running' and (lease_until is null or lease_until<clock_timestamp())
    order by started_at for update skip locked limit 1;
  if not found then return null; end if;
  update public.fm_pipeline_runs set lease_id=gen_random_uuid(),lease_until=clock_timestamp()+interval '45 seconds'
    where run_id=r.run_id returning * into r;
  return to_jsonb(r);
end $$;

create function public.fm_pipeline_sim_packet(p_run uuid,p_lease uuid,p_packet jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare r public.fm_pipeline_runs%rowtype;
begin
  select * into r from public.fm_pipeline_runs where run_id=p_run for update;
  if r.status<>'running' or r.lease_id is distinct from p_lease or r.lease_until<clock_timestamp() or r.expires_at<clock_timestamp() then return null; end if;
  if r.pending_packet is not null then return r.pending_packet; end if;
  if p_packet->>'source_mode' is distinct from 'synthetic_fixture' or p_packet->>'device_id' is distinct from r.device_id
    or p_packet->>'stream_id' is distinct from r.stream_id or (p_packet->>'seq')::int is distinct from r.next_seq then raise exception 'invalid_simulation_packet'; end if;
  update public.fm_pipeline_runs set pending_packet=p_packet where run_id=p_run;
  return p_packet;
end $$;

create function public.fm_pipeline_sim_release(p_run uuid,p_lease uuid,p_error text) returns void
language sql security invoker set search_path='' as $$
  update public.fm_pipeline_runs set lease_until=null,last_error=left(p_error,120) where run_id=p_run and lease_id=p_lease;
$$;

create function public.fm_pipeline_snapshot() returns jsonb
language sql stable security invoker set search_path='' as $$
select jsonb_build_object('source_mode','synthetic_fixture','server_time',clock_timestamp(),
  'devices',(select coalesce(jsonb_agg(to_jsonb(c) order by c.device_id),'[]') from public.fm_pipeline_current c),
  'run',(select to_jsonb(r)-'pending_packet'-'lease_id' from public.fm_pipeline_runs r order by started_at desc limit 1),
  'queue',(select jsonb_build_object('queued',count(*) filter(where status='queued'),
    'processing',count(*) filter(where status='processing'),'done',count(*) filter(where status='done'),
    'dead',count(*) filter(where status='dead')) from public.fm_pipeline_jobs),
  'cases',(select coalesce(jsonb_agg(to_jsonb(c)||jsonb_build_object('analysis',
    (select e.result from public.fm_pipeline_inputs i join public.fm_pipeline_estimates e using(input_id)
      where i.device_id=c.device_id and i.stream_id=c.stream_id and exists(
        select 1 from jsonb_array_elements(i.packet->'events') ev where ev->>'event_id'=c.event_id)
      order by i.input_id limit 1)) order by c.received_at desc),'[]')
    from (select c.* from public.fm_v2_exercise_case_record c join public.fm_pipeline_devices d using(device_id)
      order by c.received_at desc limit 30) c));
$$;

create function public.fm_pipeline_worker_auth(p_token text) returns boolean
language sql stable security invoker set search_path='' as $$
  select length(p_token)=64 and exists(select 1 from public.fm_pipeline_worker_keys
    where key_id='worker' and token_sha256=
      encode(sha256(convert_to(p_token,'UTF8')),'hex'));
$$;

insert into public.fm_pipeline_profiles values
('tower-a','demo-tower-a-entry-v1','{"id":"tower-a","name":"Demo Tower A","lon":114.0608,"lat":22.5384,"halfLon":0.00027,"halfLat":0.00021,"floors":[{"label":"1","height":0},{"label":"2","height":4.3},{"label":"3","height":7.4},{"label":"4","height":10.5},{"label":"5","height":13.6},{"label":"6","height":16.7},{"label":"7","height":19.8},{"label":"8","height":22.9},{"label":"9","height":26},{"label":"10","height":29.1},{"label":"11","height":32.2},{"label":"12","height":35.3}]}','Fictional tower and entrance reference; synthetic exercise only','demo-v1'),
('tower-b','demo-tower-b-entry-v1','{"id":"tower-b","name":"Demo Tower B","lon":114.06165,"lat":22.53865,"halfLon":0.00024,"halfLat":0.00022,"floors":[{"label":"B1","height":-3.5},{"label":"1","height":0},{"label":"2","height":4.8},{"label":"3","height":8},{"label":"4","height":11.2},{"label":"5","height":14.4},{"label":"6","height":17.6},{"label":"7","height":20.8},{"label":"8","height":24},{"label":"9","height":27.2},{"label":"10","height":30.4},{"label":"11","height":33.6},{"label":"12","height":36.8}]}','Fictional tower and entrance reference; synthetic exercise only','demo-v1');
insert into public.fm_pipeline_devices(device_id,enabled)
  select device_id,true from public.fm_v2_devices where device_id='SIM-SHENZHEN-01' and source_mode='synthetic_fixture';

-- Only the authenticated server can invoke these APIs; exposed tables remain private.
do $$ declare f record; begin
  for f in select p.oid::regprocedure as signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname like 'fm_pipeline_%' loop
    execute format('revoke all on function %s from public,anon,authenticated',f.signature);
    execute format('grant execute on function %s to service_role',f.signature);
  end loop;
end $$;
