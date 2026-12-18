-- Hosted infrastructure, separate from the portable PostgreSQL test schema.
create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;
create schema if not exists firemask_private;
revoke all on schema firemask_private from public,anon,authenticated;
grant usage on schema firemask_private to service_role;

do $$ begin
  if not exists(select 1 from vault.secrets where name='firemask_pipeline_worker') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(32),'hex'),'firemask_pipeline_worker');
  end if;
end $$;
insert into public.fm_pipeline_worker_keys(key_id,token_sha256)
  select 'worker',encode(sha256(convert_to(decrypted_secret,'UTF8')),'hex') from vault.decrypted_secrets
  where name='firemask_pipeline_worker'
  on conflict(key_id) do update set token_sha256=excluded.token_sha256;

-- Fixed internal destination and Vault name; callers cannot retrieve or redirect the secret.
-- Definer scope is needed only for this private Vault-to-HTTP handoff.
create function firemask_private.pipeline_wake() returns bigint
language plpgsql security definer set search_path='' as $$
declare request_id bigint;
begin
  if not exists(select 1 from public.fm_pipeline_runs where status='running' and
      (lease_until is null or lease_until<clock_timestamp()))
    and not exists(select 1 from public.fm_pipeline_jobs where
      status='queued' and available_at<=clock_timestamp() or status='processing' and lease_until<clock_timestamp()) then return 0; end if;
  select net.http_post(
    url:='https://rwjegnjgjmbrbczzcirj.supabase.co/functions/v1/firemask-pipeline',
    headers:=jsonb_build_object('Content-Type','application/json','x-firemask-worker-token',decrypted_secret),
    body:='{}'::jsonb,timeout_milliseconds:=10000) into request_id
    from vault.decrypted_secrets where name='firemask_pipeline_worker';
  return request_id;
end $$;
revoke all on function firemask_private.pipeline_wake() from public,anon,authenticated;
grant execute on function firemask_private.pipeline_wake() to service_role;
create function public.fm_pipeline_wake() returns bigint
language sql security invoker set search_path='' as $$ select firemask_private.pipeline_wake(); $$;
revoke all on function public.fm_pipeline_wake() from public,anon,authenticated;
grant execute on function public.fm_pipeline_wake() to service_role;
select cron.schedule('firemask-pipeline-recovery','10 seconds','select firemask_private.pipeline_wake()');
-- Bound history growth to this project's scheduler, without touching other jobs.
select cron.schedule('firemask-pipeline-log-retention','17 3 * * *',
  $cron$delete from cron.job_run_details where jobid in
    (select jobid from cron.job where jobname in ('firemask-pipeline-recovery','firemask-pipeline-log-retention'))
    and end_time<now()-interval '7 days'$cron$);
