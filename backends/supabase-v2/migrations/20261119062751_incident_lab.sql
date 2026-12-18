-- Bounded multi-device simulation. No device credential or factory gate is changed.
create table public.fm_lab_runs (
  run_id uuid primary key default gen_random_uuid(),
  scenario text not null check(scenario in ('combined','gps_loss','offline_sos','conflicting')),
  mask_count int not null check(mask_count between 20 and 50),
  next_tick int not null default 0 check(next_tick between 0 and 24),
  status text not null default 'running' check(status in ('running','draining','completed','stopped','expired')),
  actor text not null, operation_id uuid not null unique,
  started_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null default clock_timestamp()+interval '20 minutes',
  finished_at timestamptz, lease_id uuid, lease_until timestamptz,last_error text,scorecard jsonb
);
create unique index fm_lab_one_active on public.fm_lab_runs ((true)) where status in ('running','draining');
create table public.fm_lab_readings (
  input_id bigint generated always as identity primary key,
  run_id uuid not null references public.fm_lab_runs,
  device_id text not null,seq int not null check(seq between 1 and 24),
  captured_tick int not null, raw_body text not null,packet jsonb not null,digest text not null,sources jsonb not null,
  captured_at timestamptz not null,received_at timestamptz,delivered_tick int,
  status text not null default 'outbox' check(status in ('outbox','queued','processing','done','dead')),
  lease_id uuid,lease_until timestamptz,attempts int not null default 0,
  result jsonb,fusion jsonb,computed_at timestamptz,
  unique(run_id,device_id,seq)
);
create index fm_lab_readings_ready on public.fm_lab_readings(run_id,status,device_id,seq);
create table public.fm_lab_cases (
  case_id bigint generated always as identity primary key,
  run_id uuid not null references public.fm_lab_runs,
  input_id bigint not null references public.fm_lab_readings,
  device_id text not null,event_id text not null,
  occurred_at timestamptz not null,received_at timestamptz not null,delivered_tick int not null,
  acknowledged_at timestamptz,acknowledged_by text,
  unique(run_id,device_id,event_id)
);
create table public.fm_lab_actions (
  operation_id uuid primary key,case_id bigint not null references public.fm_lab_cases,
  actor text not null,note text not null,created_at timestamptz not null default clock_timestamp()
);
do $$ declare t text; begin
 foreach t in array array['runs','readings','cases','actions'] loop
  execute format('alter table public.%I enable row level security','fm_lab_'||t);
  execute format('revoke all on public.%I from public,anon,authenticated','fm_lab_'||t);
  execute format('grant select,insert,update on public.%I to service_role','fm_lab_'||t);
 end loop;
end $$;
revoke update on public.fm_lab_actions from service_role;
grant usage,select on sequence public.fm_lab_readings_input_id_seq, public.fm_lab_cases_case_id_seq to service_role;

create function public.fm_pipeline_lab_immutable() returns trigger
language plpgsql security invoker set search_path='' as $$ begin
 if row(new.run_id,new.device_id,new.seq,new.raw_body,new.packet,new.digest,new.sources,new.captured_at,new.captured_tick)
   is distinct from row(old.run_id,old.device_id,old.seq,old.raw_body,old.packet,old.digest,old.sources,old.captured_at,old.captured_tick)
 then raise exception 'lab_raw_immutable'; end if;
 if old.received_at is not null and row(new.received_at,new.delivered_tick) is distinct from row(old.received_at,old.delivered_tick)
 then raise exception 'lab_receipt_immutable'; end if;
 if old.status='done' and row(new.result,new.fusion,new.computed_at) is distinct from row(old.result,old.fusion,old.computed_at)
 then raise exception 'lab_analysis_immutable'; end if;
 return new;
end $$;
create trigger fm_lab_readings_immutable before update on public.fm_lab_readings
 for each row execute function public.fm_pipeline_lab_immutable();

create function public.fm_pipeline_lab_control(p_request jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare r public.fm_lab_runs%rowtype;
begin
 perform pg_advisory_xact_lock(512009,22);
 if p_request->>'action'='stop' then
  update public.fm_lab_runs set status='stopped',lease_until=null,finished_at=clock_timestamp()
    where status in ('running','draining');
  return jsonb_build_object('status','stopped');
 end if;
 select * into r from public.fm_lab_runs where operation_id=(p_request->>'operation_id')::uuid;
 if found then
  if r.scenario<>p_request->>'scenario' or r.mask_count<>(p_request->>'mask_count')::int or r.actor<>p_request->>'actor'
    then return jsonb_build_object('status',409,'error','operation_conflict'); end if;
  return jsonb_build_object('status',200,'run_id',r.run_id,'duplicate',true);
 end if;
 if exists(select 1 from public.fm_lab_runs where status in ('running','draining'))
  then return jsonb_build_object('status',409,'error','lab_already_running'); end if;
 insert into public.fm_lab_runs(scenario,mask_count,actor,operation_id)
  values(p_request->>'scenario',(p_request->>'mask_count')::int,p_request->>'actor',(p_request->>'operation_id')::uuid) returning * into r;
 return jsonb_build_object('status',201,'run_id',r.run_id,'duplicate',false);
end $$;

create function public.fm_pipeline_lab_claim() returns jsonb
language plpgsql security invoker set search_path='' as $$
declare r public.fm_lab_runs%rowtype;
begin
 update public.fm_lab_runs set status='expired',lease_until=null,finished_at=clock_timestamp()
  where status in ('running','draining') and expires_at<clock_timestamp();
 select * into r from public.fm_lab_runs where status in ('running','draining') and
  (lease_until is null or lease_until<clock_timestamp()) order by started_at for update skip locked limit 1;
 if not found then return null; end if;
 update public.fm_lab_runs set lease_id=gen_random_uuid(),lease_until=clock_timestamp()+interval '120 seconds'
  where run_id=r.run_id returning * into r;
 return to_jsonb(r)-'scorecard';
end $$;

-- A simulated device outbox is persisted first. Cloud receipt and SOS are created only on link-up.
create function public.fm_pipeline_lab_stage(p_run uuid,p_lease uuid,p_tick int,p_batch jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare r public.fm_lab_runs%rowtype; entry jsonb; p jsonb; dev text; received timestamptz:=clock_timestamp();
begin
 select * into r from public.fm_lab_runs where run_id=p_run for update;
 if r.status<>'running' or r.lease_id is distinct from p_lease or r.lease_until<received then raise exception 'lab_lease_lost'; end if;
 if jsonb_typeof(p_batch)<>'array' or jsonb_array_length(p_batch)<>r.mask_count then raise exception 'lab_batch_size'; end if;
 if p_tick<r.next_tick then
  if exists(select 1 from jsonb_array_elements(p_batch) e left join public.fm_lab_readings i on i.run_id=p_run and
    i.device_id=e->>'device_id' and i.seq=p_tick+1 where i.digest is distinct from encode(sha256(convert_to(e->>'raw_body','UTF8')),'hex'))
    then raise exception 'lab_retry_conflict'; end if;
  return jsonb_build_object('next_tick',r.next_tick,'duplicate',true);
 end if;
 if p_tick<>r.next_tick or p_tick>=24 or
   (select count(distinct e->>'device_id') from jsonb_array_elements(p_batch) e)<>r.mask_count then raise exception 'lab_tick_conflict'; end if;
 for entry in select * from jsonb_array_elements(p_batch) loop
  p:=(entry->>'raw_body')::jsonb; dev:=entry->>'device_id';
  if dev !~ '^LAB-[0-9]{2}$' or substring(dev from 5)::int not between 1 and r.mask_count
   or p->>'device_id' is distinct from dev or p->>'source_mode' is distinct from 'synthetic_fixture'
   or p->>'issuer_id' is distinct from 'incident-lab' or p->>'stream_id' is distinct from 'lab-'||p_run::text
   or (p->>'seq')::int is distinct from p_tick+1 or jsonb_typeof(entry->'sources') is distinct from 'array'
   or jsonb_typeof(entry->'link_up') is distinct from 'boolean' then raise exception 'lab_packet_binding'; end if;
  insert into public.fm_lab_readings(run_id,device_id,seq,captured_tick,raw_body,packet,digest,sources,captured_at)
   values(p_run,dev,p_tick+1,p_tick,entry->>'raw_body',p,encode(sha256(convert_to(entry->>'raw_body','UTF8')),'hex'),entry->'sources',(p->>'sample_time')::timestamptz);
 end loop;
 update public.fm_lab_readings i set status='queued',received_at=received,delivered_tick=p_tick
  where i.run_id=p_run and i.status='outbox' and exists(select 1 from jsonb_array_elements(p_batch) e
    where e->>'device_id'=i.device_id and (e->>'link_up')::boolean);
 insert into public.fm_lab_cases(run_id,input_id,device_id,event_id,occurred_at,received_at,delivered_tick)
  select i.run_id,i.input_id,i.device_id,e->>'event_id',(e->>'occurred_at')::timestamptz,i.received_at,i.delivered_tick
  from public.fm_lab_readings i cross join lateral jsonb_array_elements(i.packet->'events') e
  where i.run_id=p_run and i.received_at is not null and e->>'kind'='manual_alarm' and e->>'state'='pressed'
  on conflict(run_id,device_id,event_id) do nothing;
 update public.fm_lab_runs set next_tick=next_tick+1,status=case when next_tick=23 then 'draining' else status end
  where run_id=p_run;
 return jsonb_build_object('next_tick',p_tick+1,'duplicate',false);
end $$;

create function public.fm_pipeline_lab_jobs(p_run uuid) returns jsonb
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
  'lease_id',i.lease_id,'sources',i.sources,'history',(select jsonb_agg(h.packet order by h.seq) from
    (select x.packet,x.seq from public.fm_lab_readings x where x.run_id=p_run and x.device_id=i.device_id
      and x.seq<=i.seq and x.received_at is not null order by x.seq desc limit 12) h),
  'previous_fusion',(select x.fusion from public.fm_lab_readings x where x.run_id=p_run and x.device_id=i.device_id
    and x.seq<i.seq and x.status='done' order by x.seq desc limit 1)) order by i.input_id) into contexts
  from public.fm_lab_readings i where i.input_id=any(chosen);
 return jsonb_build_object('jobs',contexts,'profiles',(select jsonb_agg(to_jsonb(p)) from public.fm_pipeline_profiles p));
end $$;

create function public.fm_pipeline_lab_finish(p_results jsonb) returns int
language plpgsql security invoker set search_path='' as $$
declare e jsonb;i public.fm_lab_readings%rowtype;n int:=0;
begin
 if jsonb_array_length(p_results)>50 then raise exception 'lab_result_limit'; end if;
 for e in select * from jsonb_array_elements(p_results) loop
  select * into i from public.fm_lab_readings where input_id=(e->>'input_id')::bigint for update;
  if i.status<>'processing' or i.lease_id is distinct from (e->>'lease_id')::uuid or i.lease_until<clock_timestamp() then continue; end if;
  if e->'result'='null'::jsonb then
   update public.fm_lab_readings set status=case when attempts>=5 then 'dead' else 'queued' end,lease_until=null where input_id=i.input_id;
   continue;
  end if;
  if e->'result'->>'device_id' is distinct from i.device_id or (e->'result'->>'seq')::int is distinct from i.seq
   or e->'result'->>'stream_id' is distinct from i.packet->>'stream_id'
   or e->'result'->>'source_mode' is distinct from 'synthetic_fixture' then raise exception 'lab_result_identity'; end if;
  update public.fm_lab_readings set status='done',result=e->'result',fusion=e->'fusion',computed_at=clock_timestamp(),lease_until=null where input_id=i.input_id;
  n:=n+1;
 end loop;
 return n;
end $$;

create function public.fm_pipeline_lab_release(p_run uuid,p_lease uuid,p_error text) returns void
language sql security invoker set search_path='' as $$
 update public.fm_lab_runs set lease_until=null,last_error=left(p_error,150) where run_id=p_run and lease_id=p_lease;
$$;

-- Only delivered observations cross the cloud view boundary. Outbox content stays private.
create function public.fm_pipeline_lab_snapshot(p_run uuid default null) returns jsonb
language plpgsql stable security invoker set search_path='' as $$
declare r public.fm_lab_runs%rowtype;
begin
 select * into r from public.fm_lab_runs where p_run is null or run_id=p_run order by started_at desc limit 1;
 return jsonb_build_object('server_time',clock_timestamp(),'source_mode','synthetic_fixture',
 'run',case when r.run_id is null then null else to_jsonb(r)-'lease_id'-'lease_until'-'scorecard'-'operation_id' end,
 'runs',(select coalesce(jsonb_agg(x),'[]') from (select run_id,scenario,mask_count,status,started_at from public.fm_lab_runs order by started_at desc limit 8) x),
 'devices',(select coalesce(jsonb_agg(jsonb_build_object('device_id','LAB-'||lpad(s::text,2,'0'),
  'seq',i.seq,'input_id',i.input_id,'sample_time',i.captured_at,'received_at',i.received_at,'computed_at',i.computed_at,
  'fusion',i.fusion,'mask_estimate',i.result->'current'->'estimate','analysis_pending',exists(select 1 from public.fm_lab_readings q where q.run_id=r.run_id and q.device_id='LAB-'||lpad(s::text,2,'0') and q.status in ('queued','processing')),
  'exit_observation',(select ev from public.fm_lab_readings o cross join lateral jsonb_array_elements(o.sources) ev
    where o.run_id=r.run_id and o.device_id='LAB-'||lpad(s::text,2,'0') and o.received_at is not null and ev->>'kind'='exit_observer' order by o.seq desc limit 1)
  ) order by s),'[]') from generate_series(1,r.mask_count) s left join lateral
   (select * from public.fm_lab_readings x where x.run_id=r.run_id and x.device_id='LAB-'||lpad(s::text,2,'0') and x.status='done' order by x.seq desc limit 1) i on true),
 'cases',(select coalesce(jsonb_agg(to_jsonb(c)||jsonb_build_object('fusion',i.fusion) order by c.case_id),'[]') from public.fm_lab_cases c
   join public.fm_lab_readings i using(input_id) where c.run_id=r.run_id),
 'queue',(select jsonb_build_object('outbox',count(*) filter(where status='outbox'),'queued',count(*) filter(where status in ('queued','processing')),
   'done',count(*) filter(where status='done'),'dead',count(*) filter(where status='dead'),'received',count(*) filter(where received_at is not null))
   from public.fm_lab_readings where run_id=r.run_id),
 'panel',case when r.next_tick>0 then jsonb_build_object('building_id','tower-a','floors',jsonb_build_array('5'),
   'source_id','exercise-panel-a','source_mode','synthetic_fixture','label','Simulated building panel alarm') else null end,
 'scorecard_available',r.scorecard is not null);
end $$;

-- Compact evaluator input. The evaluator owns a separate authored answer key.
create function public.fm_pipeline_lab_score_data(p_run uuid) returns jsonb
language sql stable security invoker set search_path='' as $$
 select jsonb_build_object('run',(select to_jsonb(r)-'scorecard' from public.fm_lab_runs r where run_id=p_run),
 'readings',(select coalesce(jsonb_agg(jsonb_build_object('input_id',input_id,'device_id',device_id,'seq',seq,'tick',captured_tick,
  'status',status,'captured_at',captured_at,'received_at',received_at,'computed_at',computed_at,'delivered_tick',delivered_tick,
  'floors',fusion->'current'->'estimate'->'floors','last_known',fusion->'last_known','conflict',fusion->'conflict',
  'raw_unchanged',digest=encode(sha256(convert_to(raw_body,'UTF8')),'hex') and packet=raw_body::jsonb) order by input_id),'[]')
  from public.fm_lab_readings where run_id=p_run),
 'cases',(select coalesce(jsonb_agg(to_jsonb(c)),'[]') from public.fm_lab_cases c where run_id=p_run),
 'exits',(select coalesce(jsonb_agg(jsonb_build_object('device_id',i.device_id,'seq',i.seq,'source',s)),'[]') from public.fm_lab_readings i
  cross join lateral jsonb_array_elements(i.sources) s where i.run_id=p_run and i.received_at is not null and s->>'kind'='exit_observer'));
$$;
create function public.fm_pipeline_lab_save_score(p_run uuid,p_lease uuid,p_score jsonb) returns boolean
language plpgsql security invoker set search_path='' as $$ begin
 update public.fm_lab_runs set status='completed',finished_at=clock_timestamp(),scorecard=p_score
  where run_id=p_run and lease_id=p_lease and lease_until>clock_timestamp() and status='draining'
   and not exists(select 1 from public.fm_lab_readings where run_id=p_run and status in ('queued','processing'));
 return found;
end $$;
create function public.fm_pipeline_lab_report(p_run uuid) returns jsonb
language sql stable security invoker set search_path='' as $$
 select jsonb_build_object('run_id',run_id,'status',status,'scorecard',scorecard) from public.fm_lab_runs where run_id=p_run;
$$;
create function public.fm_pipeline_lab_ack(p_request jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare old public.fm_lab_actions%rowtype; c public.fm_lab_cases%rowtype;
begin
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
do $$ declare f record; begin
 for f in select p.oid::regprocedure signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='public' and p.proname like 'fm_pipeline_lab_%' loop
  execute format('revoke all on function %s from public,anon,authenticated',f.signature);
  execute format('grant execute on function %s to service_role',f.signature);
 end loop;
end $$;
