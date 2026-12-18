alter table public.fm_lab_runs drop constraint fm_lab_runs_scenario_check;
alter table public.fm_lab_runs add constraint fm_lab_runs_scenario_check
 check(scenario in ('combined','gps_loss','offline_sos','conflicting','height_calibration','common_height_bias','placement_proximity','device_auth'));
create table public.fm_lab_signers (
 key_id uuid primary key,run_id uuid not null references public.fm_lab_runs,
 role text not null check(role in ('mask','anchor')),subject_id text not null,
 source_mode text not null default 'synthetic_fixture' check(source_mode='synthetic_fixture'),
 public_jwk jsonb not null,private_jwk jsonb not null,
 valid_from timestamptz not null default clock_timestamp(),expires_at timestamptz not null,
 revoked_at timestamptz,revocation_reason text,
 check(coalesce(length(public_jwk->>'x')=43 and length(private_jwk->>'d')=43,false)),
 check(public_jwk->>'kty'='OKP' and public_jwk->>'crv'='Ed25519' and not public_jwk ? 'd'),
 check(private_jwk->>'kty'='OKP' and private_jwk->>'crv'='Ed25519' and private_jwk ? 'd' and private_jwk->>'x'=public_jwk->>'x')
);
alter table public.fm_lab_signers enable row level security;
revoke all on public.fm_lab_signers from public,anon,authenticated;
grant select,insert,update on public.fm_lab_signers to service_role;
create function public.fm_pipeline_lab_key_immutable() returns trigger
language plpgsql security invoker set search_path='' as $$begin
 if (to_jsonb(new)-'revoked_at'-'revocation_reason') is distinct from (to_jsonb(old)-'revoked_at'-'revocation_reason')
 or old.revoked_at is not null and row(new.revoked_at,new.revocation_reason) is distinct from row(old.revoked_at,old.revocation_reason)
 then raise exception 'lab_key_immutable';end if;return new;end $$;
create trigger fm_lab_key_immutable before update on public.fm_lab_signers for each row execute function public.fm_pipeline_lab_key_immutable();

create function public.fm_pipeline_lab_public_keys(p_run uuid) returns jsonb
language sql stable security invoker set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('key_id',key_id,'run_id',run_id,'role',role,'subject_id',subject_id,
 'source_mode',source_mode,'public_jwk',public_jwk,'valid_from',valid_from,'expires_at',expires_at,'revoked_at',revoked_at) order by role,subject_id,valid_from,key_id),'[]')
 from public.fm_lab_signers where run_id=p_run;
$$;
create function public.fm_pipeline_lab_signing_keys(p_run uuid,p_lease uuid) returns jsonb
language plpgsql security invoker set search_path='' as $$begin
 if not exists(select 1 from public.fm_lab_runs where run_id=p_run and status in ('running','draining') and lease_id=p_lease and lease_until>clock_timestamp())
 then raise exception 'lab_lease_lost';end if;
 return (select coalesce(jsonb_agg(to_jsonb(k) order by role,subject_id,valid_from,key_id),'[]') from public.fm_lab_signers k where run_id=p_run);
end $$;
create function public.fm_pipeline_lab_register_keys(p_run uuid,p_lease uuid,p_keys jsonb) returns int
language plpgsql security invoker set search_path='' as $$
declare r public.fm_lab_runs%rowtype;k jsonb;n int:=0;
begin
 select * into r from public.fm_lab_runs where run_id=p_run for update;
 if not found or r.status<>'running' or r.lease_id is distinct from p_lease or r.lease_until<clock_timestamp() then raise exception 'lab_lease_lost';end if;
 if jsonb_typeof(p_keys)<>'array' or jsonb_array_length(p_keys)>r.mask_count+5 then raise exception 'lab_key_limit';end if;
 for k in select * from jsonb_array_elements(p_keys) loop
  if k->>'role'='mask' then
   if k->>'subject_id' !~ '^LAB-[0-9]{2}$' or substring(k->>'subject_id' from 5)::int not between 1 and r.mask_count then raise exception 'lab_key_subject';end if;
  elsif k->>'role'='anchor' then
   if k->>'subject_id' not in ('A1','A2','A3','A4','A5') then raise exception 'lab_key_subject';end if;
  else raise exception 'lab_key_role';end if;
  if (select count(*) from public.fm_lab_signers where run_id=p_run and role=k->>'role' and subject_id=k->>'subject_id')>=2 then raise exception 'lab_key_rotation_limit';end if;
  insert into public.fm_lab_signers(key_id,run_id,role,subject_id,public_jwk,private_jwk,expires_at)
   values((k->>'key_id')::uuid,p_run,k->>'role',k->>'subject_id',k->'public_jwk',k->'private_jwk',r.expires_at);n:=n+1;
 end loop;return n;
end $$;
create function public.fm_pipeline_lab_revoke_key(p_run uuid,p_lease uuid,p_key uuid,p_reason text) returns boolean
language plpgsql security invoker set search_path='' as $$begin
 if not exists(select 1 from public.fm_lab_runs where run_id=p_run and status='running' and lease_id=p_lease and lease_until>clock_timestamp())
 then raise exception 'lab_lease_lost';end if;
 if p_reason is null or length(p_reason) not between 8 and 200 then raise exception 'lab_key_reason';end if;
 update public.fm_lab_signers set revoked_at=clock_timestamp(),revocation_reason=p_reason where run_id=p_run and key_id=p_key and revoked_at is null;
 return found;
end $$;

alter function public.fm_pipeline_lab_jobs(uuid) rename to fm_pipeline_lab_jobs_v4;
create function public.fm_pipeline_lab_jobs(p_run uuid) returns jsonb
language plpgsql security invoker set search_path='' as $$declare b jsonb;begin
 b:=public.fm_pipeline_lab_jobs_v4(p_run);if b is null then return null;end if;
 return b||jsonb_build_object('credentials',public.fm_pipeline_lab_public_keys(p_run),'jobs',(
  select jsonb_agg(j||jsonb_build_object('input',j->'input'||jsonb_build_object('raw_body',i.raw_body)))
  from jsonb_array_elements(b->'jobs') j join public.fm_lab_readings i on i.input_id=(j->'input'->>'input_id')::bigint));
end $$;

alter function public.fm_pipeline_lab_finish(jsonb) rename to fm_pipeline_lab_finish_v4;
create function public.fm_pipeline_lab_finish(p_results jsonb) returns int
language plpgsql security invoker set search_path='' as $$declare n int;begin
 n:=public.fm_pipeline_lab_finish_v4(p_results);
 insert into public.fm_lab_cases(run_id,input_id,device_id,event_id,occurred_at,received_at,delivered_tick)
  select i.run_id,i.input_id,i.device_id,e->>'event_id',(e->>'occurred_at')::timestamptz,i.received_at,i.delivered_tick
  from public.fm_lab_readings i cross join lateral jsonb_array_elements(i.packet->'events') e
  where i.input_id in(select (j->>'input_id')::bigint from jsonb_array_elements(p_results) j) and i.status='done'
   and i.result->'authentication'->'mask'->>'valid'='true' and e->>'kind'='manual_alarm' and e->>'state'='pressed'
  on conflict(run_id,device_id,event_id) do nothing;
 return n;
end $$;

alter function public.fm_pipeline_lab_snapshot(uuid) rename to fm_pipeline_lab_snapshot_v4;
create function public.fm_pipeline_lab_snapshot(p_run uuid default null) returns jsonb
language plpgsql stable security invoker set search_path='' as $$declare b jsonb;rid uuid;begin
 b:=public.fm_pipeline_lab_snapshot_v4(p_run);rid:=(b->'run'->>'run_id')::uuid;
 return b||jsonb_build_object('unverified_sos',(select coalesce(jsonb_agg(x),'[]') from (
  select input_id,device_id,seq,captured_at,received_at,fusion->'authentication'->'mask'->>'reason' as reason
  from public.fm_lab_readings where run_id=rid and status='done' and result->'authentication'->'mask'->>'valid'='false'
   and exists(select 1 from jsonb_array_elements(packet->'events') e where e->>'kind'='manual_alarm' and e->>'state'='pressed')
  order by input_id desc limit 20) x));
end $$;

alter function public.fm_pipeline_lab_score_data(uuid) rename to fm_pipeline_lab_score_data_v4;
create function public.fm_pipeline_lab_score_data(p_run uuid) returns jsonb
language plpgsql stable security invoker set search_path='' as $$declare b jsonb;begin
 b:=public.fm_pipeline_lab_score_data_v4(p_run);
 return b||jsonb_build_object('credentials',public.fm_pipeline_lab_public_keys(p_run),'readings',(
  select jsonb_agg(j||jsonb_build_object('raw_body',i.raw_body,'packet',i.packet,'authentication',i.fusion->'authentication'))
  from jsonb_array_elements(b->'readings') j join public.fm_lab_readings i on i.input_id=(j->>'input_id')::bigint));
end $$;

do $$declare f record;begin
 for f in select p.oid::regprocedure signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='public' and p.proname like 'fm_pipeline_lab_%' loop
  execute format('revoke all on function %s from public,anon,authenticated',f.signature);
  execute format('grant execute on function %s to service_role',f.signature);
 end loop;
end $$;

-- Intake persists untrusted bytes; only verified processing may open a trusted SOS case.
create or replace function public.fm_pipeline_lab_stage(p_run uuid,p_lease uuid,p_tick int,p_batch jsonb) returns jsonb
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
 update public.fm_lab_runs set next_tick=next_tick+1,status=case when next_tick=23 then 'draining' else status end
  where run_id=p_run;
 return jsonb_build_object('next_tick',p_tick+1,'duplicate',false);
end $$;
