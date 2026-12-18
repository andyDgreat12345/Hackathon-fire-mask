-- Extend the existing private scheduler destination; retain its Vault-only credential handoff.
create or replace function firemask_private.pipeline_wake() returns bigint
language plpgsql security definer set search_path='' as $$
declare request_id bigint;
begin
 if not exists(select 1 from public.fm_pipeline_runs where status='running' and (lease_until is null or lease_until<clock_timestamp()))
  and not exists(select 1 from public.fm_pipeline_jobs where status='queued' and available_at<=clock_timestamp() or status='processing' and lease_until<clock_timestamp())
  and not exists(select 1 from public.fm_lab_runs where status in ('running','draining') and (lease_until is null or lease_until<clock_timestamp()))
  then return 0; end if;
 select net.http_post(url:='https://rwjegnjgjmbrbczzcirj.supabase.co/functions/v1/firemask-pipeline',
  headers:=jsonb_build_object('Content-Type','application/json','x-firemask-worker-token',decrypted_secret),
  body:='{}'::jsonb,timeout_milliseconds:=10000) into request_id
  from vault.decrypted_secrets where name='firemask_pipeline_worker';
 return request_id;
end $$;
revoke all on function firemask_private.pipeline_wake() from public,anon,authenticated;
grant execute on function firemask_private.pipeline_wake() to service_role;
