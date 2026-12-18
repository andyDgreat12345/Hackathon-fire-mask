create table public.fm_v2_devices (
  device_id text primary key,
  label text not null,
  profile_id text not null check (profile_id = 'factory-intended-v1'),
  source_mode text not null check (source_mode in ('device_live','gateway_live','synthetic_fixture','recorded_capture')),
  issuer_id text,
  credential_id text unique,
  ingest_enabled boolean not null default false,
  capability_state text not null check (capability_state in ('intended','documented','connected','validated')),
  hardware_revision text,
  firmware_version text,
  enabled_channels jsonb not null default '[]',
  position_enabled boolean not null default false,
  active_stream text,
  last_received_at timestamptz,
  check (not ingest_enabled or (issuer_id is not null and credential_id is not null and capability_state <> 'intended'))
);

create table public.fm_v2_streams (
  device_id text references public.fm_v2_devices on delete cascade,
  stream_id text,
  last_seq bigint not null,
  primary key (device_id, stream_id)
);

create table public.fm_v2_reports (
  report_id bigint generated always as identity primary key,
  device_id text not null references public.fm_v2_devices on delete cascade,
  stream_id text not null,
  seq bigint not null,
  report_sha256 text not null,
  server_received_at timestamptz not null,
  report jsonb not null,
  unique (device_id, stream_id, seq)
);
create index fm_v2_reports_device_latest on public.fm_v2_reports (device_id, report_id desc);

create table public.fm_v2_channels (
  device_id text references public.fm_v2_devices on delete cascade,
  channel text,
  observation jsonb not null,
  primary key (device_id, channel)
);
create table public.fm_v2_events (
  id bigint generated always as identity primary key,
  device_id text not null references public.fm_v2_devices on delete cascade,
  stream_id text not null,
  event_id text not null,
  event jsonb not null,
  unique (device_id, stream_id, event_id)
);
create index fm_v2_events_device_latest on public.fm_v2_events (device_id, id desc);
create table public.fm_v2_faults (
  id bigint generated always as identity primary key,
  device_id text not null references public.fm_v2_devices on delete cascade,
  kind text not null,
  title text not null,
  opened_at timestamptz not null,
  acknowledged_at timestamptz,
  closed_at timestamptz
);
create unique index fm_v2_faults_active on public.fm_v2_faults (device_id, kind) where closed_at is null;
create index fm_v2_faults_device_latest on public.fm_v2_faults (device_id, id desc);
create table public.fm_v2_operations (
  operation_id text primary key,
  device_id text not null,
  action text not null,
  payload jsonb not null,
  result jsonb not null,
  recorded_at timestamptz not null default now()
);
create index fm_v2_operations_device_latest on public.fm_v2_operations (device_id, action, recorded_at desc);

do $$
declare name text;
begin
  foreach name in array array['devices','streams','reports','channels','events','faults','operations'] loop
    execute format('alter table public.%I enable row level security', 'fm_v2_' || name);
    execute format('revoke all on public.%I from public, anon, authenticated, service_role', 'fm_v2_' || name);
  end loop;
end $$;

create function public.fm_v2_admit(p_body text, p_credential_id text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  packet jsonb := p_body::jsonb;
  device public.fm_v2_devices%rowtype;
  previous public.fm_v2_reports%rowtype;
  observation jsonb;
  event jsonb;
  report_stream text := packet->>'stream_id';
  sequence_number bigint := (packet->>'seq')::bigint;
  body_hash text := encode(sha256(convert_to(p_body, 'UTF8')), 'hex');
  received timestamptz;
  result_status int := 202;
  last_sequence bigint;
  channel_state text;
begin
  select * into device from public.fm_v2_devices where device_id = packet->>'device_id' for update;
  if not found or not device.ingest_enabled or device.credential_id is distinct from p_credential_id
    or device.issuer_id is distinct from packet->>'issuer_id'
    or device.profile_id is distinct from packet->>'profile_id'
    or device.source_mode is distinct from packet->>'source_mode' then
    return jsonb_build_object('status',403,'body',jsonb_build_object('reason','device_not_enabled_or_bound'));
  end if;

  select * into previous from public.fm_v2_reports r
    where r.device_id = device.device_id and r.stream_id = report_stream and r.seq = sequence_number;
  if found then
    if previous.report_sha256 <> body_hash then
      return jsonb_build_object('status',422,'body',jsonb_build_object('reason','sequence_payload_conflict'));
    end if;
    result_status := 409;
    received := previous.server_received_at;
  else
    select last_seq into last_sequence from public.fm_v2_streams s
      where s.device_id = device.device_id and s.stream_id = report_stream;
    if last_sequence is not null and (device.active_stream is distinct from report_stream or sequence_number <= last_sequence) then
      return jsonb_build_object('status',422,'body',jsonb_build_object('reason','replayed_sequence_or_retired_stream'));
    end if;
    if last_sequence is null and (select count(*) from public.fm_v2_streams s where s.device_id = device.device_id) >= 5000 then
      return jsonb_build_object('status',422,'body',jsonb_build_object('reason','stream_capacity_reached'));
    end if;
    if (packet->'position' <> 'null'::jsonb and not device.position_enabled)
      or exists (select 1 from jsonb_array_elements(packet->'observations') v where not (device.enabled_channels ? (v->>'channel'))) then
      return jsonb_build_object('status',422,'body',jsonb_build_object('reason','capability_not_enabled'));
    end if;
    received := clock_timestamp();
    if device.last_received_at > received - interval '1 second' then
      return jsonb_build_object('status',429,'body',jsonb_build_object('reason','report_rate_limited'));
    end if;

    insert into public.fm_v2_streams values (device.device_id,report_stream,sequence_number)
      on conflict (device_id,stream_id) do update set last_seq = excluded.last_seq;
    insert into public.fm_v2_reports (device_id,stream_id,seq,report_sha256,server_received_at,report)
      values (device.device_id,report_stream,sequence_number,body_hash,received,packet);
    update public.fm_v2_devices set active_stream=report_stream,last_received_at=received where device_id=device.device_id;

    for observation in select value from jsonb_array_elements(packet->'observations') loop
      insert into public.fm_v2_channels values (device.device_id,observation->>'channel',observation)
        on conflict (device_id,channel) do update set observation=excluded.observation;
      channel_state := observation->>'state';
      if channel_state in ('invalid','unavailable') then
        insert into public.fm_v2_faults (device_id,kind,title,opened_at)
          values (device.device_id,observation->>'channel','Check ' || replace(observation->>'channel','_',' '),received)
          on conflict (device_id,kind) where closed_at is null do nothing;
      elsif channel_state = 'valid' then
        update public.fm_v2_faults set closed_at=received
          where device_id=device.device_id and kind=observation->>'channel' and closed_at is null;
      end if;
    end loop;

    for event in select value from jsonb_array_elements(packet->'events') loop
      insert into public.fm_v2_events (device_id,stream_id,event_id,event)
        values (device.device_id,report_stream,event->>'event_id',event) on conflict do nothing;
    end loop;

    delete from public.fm_v2_reports where report_id in
      (select report_id from public.fm_v2_reports where device_id=device.device_id order by report_id desc offset 1000);
    delete from public.fm_v2_events where id in
      (select id from public.fm_v2_events where device_id=device.device_id order by id desc offset 500);
    delete from public.fm_v2_faults where id in
      (select id from public.fm_v2_faults where device_id=device.device_id and closed_at is not null order by id desc offset 500);
  end if;
  return jsonb_build_object('status',result_status,'body',jsonb_build_object(
    'status',case when result_status=202 then 'accepted' else 'duplicate' end,
    'device_id',device.device_id,'stream_id',report_stream,'seq',sequence_number,'source_mode',device.source_mode,
    'report_sha256',body_hash,'server_received_at',to_char(received at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')));
end $$;

create function public.fm_v2_history(p_device_id text,p_limit integer) returns jsonb
language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(row_data order by report_id desc, ordinal),'[]'::jsonb)
  from (
    select r.report_id, o.ordinal, o.value || jsonb_build_object('id',r.report_id::text || ':' || o.ordinal,
      'seq',r.seq,'received_at',r.server_received_at,'source_mode',r.report->>'source_mode') as row_data
    from (select * from public.fm_v2_reports where device_id=p_device_id order by report_id desc limit 50) r
    cross join lateral jsonb_array_elements(r.report->'observations') with ordinality o(value,ordinal)
    order by r.report_id desc, o.ordinal limit least(greatest(p_limit,1),50)
  ) observations;
$$;

create function public.fm_v2_snapshot() returns jsonb
language sql stable security definer set search_path='' as $$
  select jsonb_build_object('devices',coalesce(jsonb_agg(
    (to_jsonb(d) - array['credential_id','issuer_id','active_stream']) || jsonb_build_object(
      'latest_report',(select jsonb_build_object('server_received_at',r.server_received_at,'report',r.report)
        from public.fm_v2_reports r where r.device_id=d.device_id order by r.report_id desc limit 1),
      'channels',(select coalesce(jsonb_agg(c.observation order by c.channel),'[]'::jsonb) from public.fm_v2_channels c
        where c.device_id=d.device_id and d.enabled_channels ? c.channel),
      'events',(select coalesce(jsonb_agg(e.event || jsonb_build_object('id',e.id::text) order by e.id desc),'[]'::jsonb)
        from (select * from public.fm_v2_events ev where ev.device_id=d.device_id order by ev.id desc limit 8) e),
      'faults',(select coalesce(jsonb_agg((to_jsonb(f) - 'device_id') || jsonb_build_object('id',f.id::text,'state',
        case when f.closed_at is not null then 'resolved' when f.acknowledged_at is not null then 'acknowledged' else 'open' end)
        order by (f.closed_at is null) desc,f.id desc),'[]'::jsonb)
        from (select * from public.fm_v2_faults fl where fl.device_id=d.device_id
          order by (fl.closed_at is null) desc,fl.id desc limit 15) f),
      'maintenance',(select coalesce(jsonb_agg(m.payload || jsonb_build_object('id',m.operation_id,'recorded_at',m.recorded_at)
        order by m.recorded_at desc),'[]'::jsonb) from (select * from public.fm_v2_operations o where o.device_id=d.device_id and o.action='maintenance'
        order by o.recorded_at desc limit 30) m)
    ) order by (d.source_mode='synthetic_fixture'),d.device_id),'[]'::jsonb)) from public.fm_v2_devices d;
$$;

create function public.fm_v2_admin(p_action text,p_payload jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  op text := p_payload->>'operation_id';
  dev text := p_payload->>'device_id';
  prior public.fm_v2_operations%rowtype;
  device public.fm_v2_devices%rowtype;
  result jsonb;
  fault_updated bigint;
begin
  perform pg_advisory_xact_lock(1590622);
  select * into prior from public.fm_v2_operations where operation_id=op;
  if found then
    if prior.action=p_action and prior.payload=p_payload then
      return jsonb_build_object('status',200,'body',prior.result || jsonb_build_object('status','duplicate'));
    end if;
    return jsonb_build_object('status',409,'body',jsonb_build_object('operation_id',op,'reason','operation_payload_conflict'));
  end if;
  select * into device from public.fm_v2_devices where device_id=dev for update;
  if p_action='devices' then
    if device.device_id is null and (select count(*) from public.fm_v2_devices) >= 20 then
      return jsonb_build_object('status',422,'body',jsonb_build_object('operation_id',op,'reason','device_limit'));
    end if;
    if device.source_mode is distinct from p_payload->>'source_mode' and device.device_id is not null then
      return jsonb_build_object('status',409,'body',jsonb_build_object('operation_id',op,'reason','source_mode_immutable'));
    end if;
    if (p_payload->>'ingest_enabled')::boolean and (p_payload->>'credential_id' like 'dashboard-%' or not exists(
      select 1 from vault.secrets v where v.name='firemask_v2_' || (p_payload->>'credential_id')
    )) then
      return jsonb_build_object('status',422,'body',jsonb_build_object('operation_id',op,'reason','credential_not_configured'));
    end if;
    if exists(select 1 from public.fm_v2_devices d where d.credential_id=p_payload->>'credential_id' and d.device_id<>dev) then
      return jsonb_build_object('status',409,'body',jsonb_build_object('operation_id',op,'reason','credential_already_bound'));
    end if;
    insert into public.fm_v2_devices(device_id,label,profile_id,source_mode,issuer_id,credential_id,ingest_enabled,
      capability_state,hardware_revision,firmware_version,enabled_channels,position_enabled)
    values (dev,p_payload->>'label',p_payload->>'profile_id',p_payload->>'source_mode',p_payload->>'issuer_id',
      p_payload->>'credential_id',(p_payload->>'ingest_enabled')::boolean,p_payload->>'capability_state',p_payload->>'hardware_revision',
      p_payload->>'firmware_version',p_payload->'enabled_channels',(p_payload->>'position_enabled')::boolean)
    on conflict (device_id) do update set label=excluded.label,issuer_id=excluded.issuer_id,credential_id=excluded.credential_id,
      ingest_enabled=excluded.ingest_enabled,capability_state=excluded.capability_state,hardware_revision=excluded.hardware_revision,
      firmware_version=excluded.firmware_version,enabled_channels=excluded.enabled_channels,position_enabled=excluded.position_enabled;
  elsif device.device_id is null then
    return jsonb_build_object('status',404,'body',jsonb_build_object('operation_id',op,'reason','unknown_device'));
  elsif p_action='faults/ack' then
    update public.fm_v2_faults set acknowledged_at=coalesce(acknowledged_at,clock_timestamp())
      where id=(p_payload->>'fault_id')::bigint and device_id=dev and closed_at is null returning id into fault_updated;
    if fault_updated is null then
      return jsonb_build_object('status',404,'body',jsonb_build_object('operation_id',op,'reason','active_fault_not_found'));
    end if;
  elsif p_action<>'maintenance' then
    return jsonb_build_object('status',422,'body',jsonb_build_object('operation_id',op,'reason','unknown_action'));
  end if;
  result := jsonb_build_object('operation_id',op,'device_id',dev,'status','saved');
  insert into public.fm_v2_operations (operation_id,device_id,action,payload,result) values (op,dev,p_action,p_payload,result);
  return jsonb_build_object('status',201,'body',result);
end $$;

revoke all on function public.fm_v2_admit(text,text), public.fm_v2_history(text,integer), public.fm_v2_snapshot(), public.fm_v2_admin(text,jsonb)
  from public, anon, authenticated;
grant execute on function public.fm_v2_admit(text,text), public.fm_v2_history(text,integer), public.fm_v2_snapshot(), public.fm_v2_admin(text,jsonb) to service_role;

-- Resolve only the credential needed for one signed request. The Vault view is
-- never exposed to API callers and the Edge function keeps the key server-side.
create function public.fm_v2_credential(p_key_id text) returns jsonb
language sql stable security definer set search_path='' as $$
  select case when p_key_id in ('dashboard-read','dashboard-admin') then jsonb_build_object('secret', v.decrypted_secret)
    else jsonb_build_object('secret',v.decrypted_secret,'issuer_id',d.issuer_id,'device_id',d.device_id,
       'profile_id',d.profile_id,'source_mode',d.source_mode) end
  from vault.decrypted_secrets v
  left join public.fm_v2_devices d on d.credential_id=p_key_id and d.ingest_enabled
  where v.name='firemask_v2_' || p_key_id
    and (p_key_id in ('dashboard-read','dashboard-admin') or d.device_id is not null);
$$;
revoke all on function public.fm_v2_credential(text) from public, anon, authenticated;
grant execute on function public.fm_v2_credential(text) to service_role;
