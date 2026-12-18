-- Dedicated exercise producer. No client receives privileges on the source table.
create table firemask_private.venue_reports (
  tick bigint not null,
  mask_id text not null check (mask_id in ('FM-01','FM-02','FM-03','FM-04','FM-05')),
  measured_at timestamptz not null,
  received_at timestamptz not null default clock_timestamp(),
  source_mode text not null default 'synthetic_fixture' check (source_mode='synthetic_fixture'),
  x double precision not null,
  y double precision not null,
  height double precision not null,
  height_error double precision not null,
  radius double precision not null,
  heading double precision not null,
  tvoc integer not null,
  eco2 integer not null,
  sensor_ready boolean not null,
  sos boolean not null,
  fix_valid boolean not null,
  primary key (tick, mask_id)
);
alter table firemask_private.venue_reports enable row level security;
grant select on firemask_private.venue_reports to service_role;

-- Each ten-second clock slot is idempotent. Only the job owner can write.
create function firemask_private.venue_produce() returns void
language plpgsql security invoker set search_path='' as $$
declare
  measured timestamptz := statement_timestamp();
  slot bigint := floor(extract(epoch from measured) / 10);
  stage integer := slot % 16;
begin
  insert into firemask_private.venue_reports
    (tick,mask_id,measured_at,x,y,height,height_error,radius,heading,tvoc,eco2,sensor_ready,sos,fix_valid)
  select slot,reading.mask_id,measured,reading.x,reading.y,reading.height,.35,5,reading.heading,
    case when reading.elevated then 735 else 45 end + (slot % 12)::integer,
    case when reading.elevated then 2050 else 475 end + (slot % 16)::integer,
    reading.sensor_ready,reading.sos,reading.fix_valid
  from (values
    ('FM-01',case when stage<5 then 2059 else 2030+greatest(0,least(stage-6,7))*27 end,
      case when stage<5 then 1506.5 else 1632 end,16,case when stage<6 then 180 else 90 end,
      false,true,stage between 5 and 14,stage<>12),
    ('FM-02',1680,1540,16,270,stage between 3 and 13,true,false,true),
    ('FM-03',1680,1572,16,180,stage between 4 and 13,true,false,true),
    ('FM-04',2845,1506.5,12,90,false,true,false,true),
    ('FM-05',660,1150,0,0,stage=5,stage<>5,false,true)
  ) as reading(mask_id,x,y,height,heading,elevated,sensor_ready,sos,fix_valid)
  on conflict (tick,mask_id) do nothing;
  delete from firemask_private.venue_reports where tick < slot-720;
end $$;

revoke all on function firemask_private.venue_produce() from public, anon, authenticated, service_role;

create function public.fm_pipeline_venue_snapshot() returns jsonb
language sql security invoker set search_path='' as $$
  select jsonb_build_object(
    'server_time',statement_timestamp(),
    'reports',coalesce((select jsonb_agg(to_jsonb(report) order by report.mask_id)
      from firemask_private.venue_reports report
      where tick=(select max(tick) from firemask_private.venue_reports)),'[]'::jsonb)
  );
$$;
revoke all on function public.fm_pipeline_venue_snapshot() from public, anon, authenticated;
grant execute on function public.fm_pipeline_venue_snapshot() to service_role;

select cron.schedule('firemask-venue-five-mask-feed','10 seconds','select firemask_private.venue_produce()');
select cron.schedule('firemask-venue-feed-log-retention','31 3 * * *',
  $schedule$delete from cron.job_run_details where jobid in
    (select jobid from cron.job where jobname='firemask-venue-five-mask-feed')
    and end_time<now()-interval '7 days'$schedule$);
