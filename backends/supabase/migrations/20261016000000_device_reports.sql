BEGIN;

-- Single prototype. HMAC verification and the 2 KiB HTTP body limit belong
-- in the Edge Function; only its service_role client may call admission.
CREATE TABLE public.firemask_streams (
  device_id text NOT NULL CHECK (device_id = 'DEV-3DP-01'),
  stream_id text NOT NULL CHECK (length(stream_id) BETWEEN 1 AND 80 AND translate(stream_id, 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789._:-', '') = ''),
  last_seq bigint NOT NULL DEFAULT 0 CHECK (last_seq BETWEEN 0 AND 9007199254740991),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (device_id, stream_id)
);

CREATE TABLE public.firemask_reports (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  device_id text NOT NULL CHECK (device_id = 'DEV-3DP-01'),
  stream_id text NOT NULL CHECK (length(stream_id) BETWEEN 1 AND 80 AND translate(stream_id, 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789._:-', '') = ''),
  seq bigint NOT NULL CHECK (seq BETWEEN 1 AND 9007199254740991),
  source_mode text NOT NULL CHECK (source_mode = 'live_esp32'),
  raw_sample text CHECK (raw_sample IS NULL OR (length(raw_sample) BETWEEN 1 AND 5 AND translate(raw_sample, '0123456789', '') = '' AND raw_sample::integer <= 65535)),
  wire_value integer CHECK (wire_value IS NULL OR wire_value BETWEEN 0 AND 65535),
  sensor_state text NOT NULL CHECK (sensor_state IN ('normal', 'warming_up', 'initial_startup', 'invalid_output', 'read_error', 'not_found', 'no_new_data')),
  sensor_status smallint CHECK (sensor_status BETWEEN 0 AND 255),
  sensor_part_id integer CHECK (sensor_part_id BETWEEN 0 AND 65535),
  firmware_version text NOT NULL CHECK (firmware_version = 'firemask-wifi-0.1.0'),
  host_received_at text NOT NULL,
  host_received_at_utc timestamptz NOT NULL,
  server_received_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  uptime_ms bigint NOT NULL CHECK (uptime_ms BETWEEN 0 AND 4294967295),
  dropped_reports bigint NOT NULL CHECK (dropped_reports BETWEEN 0 AND 4294967295),
  signed_payload text NOT NULL CHECK (octet_length(signed_payload) <= 1024),
  canonical_sha256 text NOT NULL CHECK (canonical_sha256 ~ '^[0-9a-f]{64}$'),
  report jsonb NOT NULL CHECK (jsonb_typeof(report) = 'object'),
  value_unverified boolean NOT NULL DEFAULT true CHECK (value_unverified),
  signature_verified boolean NOT NULL DEFAULT true CHECK (signature_verified),
  UNIQUE (device_id, stream_id, seq),
  FOREIGN KEY (device_id, stream_id) REFERENCES public.firemask_streams(device_id, stream_id),
  CHECK ((raw_sample IS NULL AND wire_value IS NULL) OR
         (raw_sample IS NOT NULL AND wire_value IS NOT NULL AND wire_value = raw_sample::integer)),
  CHECK (canonical_sha256 = encode(sha256(convert_to(signed_payload, 'UTF8')), 'hex'))
);

CREATE INDEX firemask_reports_received_idx
  ON public.firemask_reports(server_received_at, device_id, stream_id, seq);

ALTER TABLE public.firemask_streams ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.firemask_reports ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.firemask_streams, public.firemask_reports FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON SEQUENCE public.firemask_reports_id_seq FROM PUBLIC, anon, authenticated, service_role;
-- Reads support the authenticated Edge status handler. Mutations go through
-- the definer RPCs rather than direct REST inserts, updates or deletes.
GRANT SELECT ON TABLE public.firemask_streams, public.firemask_reports TO service_role;

CREATE FUNCTION public.firemask_admit_report(p_report jsonb, p_canonical text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
SET lock_timeout = '3s'
AS $function$
DECLARE
  v_expected_keys constant text[] := ARRAY[
    'device_id', 'stream_id', 'seq', 'source_mode', 'raw_sample', 'sensor_state',
    'sensor_status', 'sensor_part_id', 'firmware_version', 'host_received_at',
    'uptime_ms', 'dropped_reports'
  ];
  v_key text;
  v_number numeric;
  v_max numeric;
  v_seq bigint;
  v_stream text;
  v_raw text;
  v_value integer;
  v_state text;
  v_status integer;
  v_part integer;
  v_uptime bigint;
  v_dropped bigint;
  v_host_text text;
  v_host timestamptz;
  v_now timestamptz := date_trunc('milliseconds', clock_timestamp());
  v_receipt text;
  v_canonical text;
  v_hash text;
  v_last_seq bigint;
  v_existing public.firemask_reports%ROWTYPE;
BEGIN
  IF p_report IS NULL OR jsonb_typeof(p_report) IS DISTINCT FROM 'object' THEN
    RETURN jsonb_build_object('status', 400, 'body', jsonb_build_object('status', 'rejected', 'reason', 'invalid_device_report'));
  END IF;
  IF octet_length(p_report::text) > 2048 OR octet_length(p_canonical) > 1024 THEN
    RETURN jsonb_build_object('status', 413, 'body', jsonb_build_object('status', 'rejected', 'reason', 'payload_too_large'));
  END IF;
  IF (SELECT count(*) FROM jsonb_object_keys(p_report)) <> 12 OR NOT (p_report ?& v_expected_keys) THEN
    RETURN jsonb_build_object('status', 400, 'body', jsonb_build_object('status', 'rejected', 'reason', 'invalid_device_report'));
  END IF;
  FOREACH v_key IN ARRAY ARRAY['device_id', 'stream_id', 'source_mode', 'sensor_state', 'firmware_version', 'host_received_at'] LOOP
    IF jsonb_typeof(p_report -> v_key) IS DISTINCT FROM 'string' THEN
      RETURN jsonb_build_object('status', 400, 'body', jsonb_build_object('status', 'rejected', 'reason', 'invalid_device_report'));
    END IF;
  END LOOP;
  v_stream := p_report ->> 'stream_id';
  v_state := p_report ->> 'sensor_state';
  v_host_text := p_report ->> 'host_received_at';
  IF p_report ->> 'device_id' <> 'DEV-3DP-01' OR p_report ->> 'source_mode' <> 'live_esp32'
    OR p_report ->> 'firmware_version' <> 'firemask-wifi-0.1.0'
    OR length(v_stream) NOT BETWEEN 1 AND 80 OR translate(v_stream, 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789._:-', '') <> '' OR length(v_host_text) > 64
    OR v_state NOT IN ('normal', 'warming_up', 'initial_startup', 'invalid_output', 'read_error', 'not_found', 'no_new_data') THEN
    RETURN jsonb_build_object('status', 400, 'body', jsonb_build_object('status', 'rejected', 'reason', 'invalid_device_report'));
  END IF;

  -- Validate numeric types and bounds before casts; JSON strings are rejected.
  FOREACH v_key IN ARRAY ARRAY['seq', 'sensor_status', 'sensor_part_id', 'uptime_ms', 'dropped_reports'] LOOP
    IF v_key IN ('sensor_status', 'sensor_part_id') AND jsonb_typeof(p_report -> v_key) = 'null' THEN
      CONTINUE;
    END IF;
    IF jsonb_typeof(p_report -> v_key) IS DISTINCT FROM 'number' THEN
      RETURN jsonb_build_object('status', 400, 'body', jsonb_build_object('status', 'rejected', 'reason', 'invalid_device_report'));
    END IF;
    v_number := (p_report ->> v_key)::numeric;
    v_max := CASE v_key WHEN 'seq' THEN 9007199254740991 WHEN 'sensor_status' THEN 255
      WHEN 'sensor_part_id' THEN 65535 ELSE 4294967295 END;
    IF v_number <> trunc(v_number) OR v_number < (CASE WHEN v_key = 'seq' THEN 1 ELSE 0 END) OR v_number > v_max THEN
      RETURN jsonb_build_object('status', 400, 'body', jsonb_build_object('status', 'rejected', 'reason', 'invalid_device_report'));
    END IF;
  END LOOP;
  v_seq := (p_report ->> 'seq')::numeric::bigint;
  v_status := (p_report ->> 'sensor_status')::numeric::integer;
  v_part := (p_report ->> 'sensor_part_id')::numeric::integer;
  v_uptime := (p_report ->> 'uptime_ms')::numeric::bigint;
  v_dropped := (p_report ->> 'dropped_reports')::numeric::bigint;
  IF jsonb_typeof(p_report -> 'raw_sample') = 'null' THEN
    v_raw := NULL;
    v_value := NULL;
  ELSIF jsonb_typeof(p_report -> 'raw_sample') = 'string' THEN
    v_raw := p_report ->> 'raw_sample';
    IF length(v_raw) NOT BETWEEN 1 AND 5 OR translate(v_raw, '0123456789', '') <> '' THEN
      RETURN jsonb_build_object('status', 400, 'body', jsonb_build_object('status', 'rejected', 'reason', 'invalid_device_report'));
    END IF;
    v_value := v_raw::integer;
    IF v_value > 65535 THEN
      RETURN jsonb_build_object('status', 400, 'body', jsonb_build_object('status', 'rejected', 'reason', 'invalid_device_report'));
    END IF;
  ELSE
    RETURN jsonb_build_object('status', 400, 'body', jsonb_build_object('status', 'rejected', 'reason', 'invalid_device_report'));
  END IF;

  v_canonical := array_to_string(ARRAY[
    'firemask-device-report-v1', 'DEV-3DP-01', v_stream, v_seq::text, 'live_esp32',
    coalesce(v_raw, 'null'), v_host_text, v_state, coalesce(v_status::text, 'null'),
    coalesce(v_part::text, 'null'), 'firemask-wifi-0.1.0', v_uptime::text, v_dropped::text
  ], E'\n');
  IF p_canonical IS DISTINCT FROM v_canonical THEN
    RETURN jsonb_build_object('status', 400, 'body', jsonb_build_object('status', 'rejected', 'reason', 'canonical_mismatch'));
  END IF;
  v_hash := encode(sha256(convert_to(v_canonical, 'UTF8')), 'hex');

  IF v_host_text !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z$' THEN
    RETURN jsonb_build_object('status', 422, 'body', jsonb_build_object('status', 'rejected', 'reason', 'invalid_host_time'));
  END IF;
  BEGIN
    v_host := v_host_text::timestamptz;
  EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN
    RETURN jsonb_build_object('status', 422, 'body', jsonb_build_object('status', 'rejected', 'reason', 'invalid_host_time'));
  END;
  IF to_char(v_host AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') <> v_host_text THEN
    RETURN jsonb_build_object('status', 422, 'body', jsonb_build_object('status', 'rejected', 'reason', 'invalid_host_time'));
  END IF;
  IF v_host > v_now + interval '5 seconds' THEN
    RETURN jsonb_build_object('status', 422, 'body', jsonb_build_object('status', 'rejected', 'reason', 'host_clock_in_future'));
  END IF;
  IF v_state = 'normal' THEN
    IF v_raw IS NULL OR v_part IS DISTINCT FROM 352 OR v_status IS NULL
      OR (v_status & 128) = 0 OR (v_status & 64) <> 0 OR (v_status & 12) <> 0 OR (v_status & 2) = 0 THEN
      RETURN jsonb_build_object('status', 422, 'body', jsonb_build_object('status', 'rejected', 'reason', 'inconsistent_sensor_report'));
    END IF;
  ELSE
    IF v_raw IS NOT NULL THEN
      RETURN jsonb_build_object('status', 422, 'body', jsonb_build_object('status', 'rejected', 'reason', 'sample_without_normal_sensor'));
    END IF;
    IF (v_state IN ('warming_up', 'initial_startup', 'invalid_output') AND
      (v_status IS NULL OR ((v_status >> 2) & 3) <> (CASE v_state WHEN 'warming_up' THEN 1 WHEN 'initial_startup' THEN 2 ELSE 3 END)))
      OR (v_state = 'no_new_data' AND (v_status IS NULL OR (v_status & 2) <> 0)) THEN
      RETURN jsonb_build_object('status', 422, 'body', jsonb_build_object('status', 'rejected', 'reason', 'inconsistent_sensor_report'));
    END IF;
  END IF;

  -- No stream metadata exists until the authenticated Edge call's report has
  -- passed all defensive validation. Concurrent creation is conflict-safe.
  INSERT INTO public.firemask_streams(device_id, stream_id, last_seq, updated_at)
    VALUES ('DEV-3DP-01', v_stream, 0, v_now)
    ON CONFLICT (device_id, stream_id) DO NOTHING;
  SELECT last_seq INTO STRICT v_last_seq FROM public.firemask_streams
    WHERE device_id = 'DEV-3DP-01' AND stream_id = v_stream FOR UPDATE;

  -- The stream lock serializes admission; this row lock also prevents pruning
  -- a duplicate while its exact persisted acknowledgement is being decided.
  SELECT * INTO v_existing FROM public.firemask_reports
    WHERE device_id = 'DEV-3DP-01' AND stream_id = v_stream AND seq = v_seq FOR KEY SHARE;
  IF FOUND THEN
    IF v_existing.signed_payload = v_canonical AND v_existing.canonical_sha256 = v_hash AND v_existing.report = p_report THEN
      v_receipt := to_char(v_existing.server_received_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
      RETURN jsonb_build_object('status', 409, 'body', jsonb_build_object('status', 'duplicate', 'reason', 'already_accepted',
        'device_id', 'DEV-3DP-01', 'stream_id', v_stream, 'seq', v_seq, 'server_received_at', v_receipt));
    END IF;
    RETURN jsonb_build_object('status', 422, 'body', jsonb_build_object('status', 'rejected', 'reason', 'out_of_order_or_stream_conflict'));
  END IF;
  IF v_seq <= v_last_seq THEN
    -- A pruned report cannot be proven identical from a hash/checkpoint alone.
    RETURN jsonb_build_object('status', 422, 'body', jsonb_build_object('status', 'rejected', 'reason', 'out_of_order_or_stream_conflict'));
  END IF;

  INSERT INTO public.firemask_reports(device_id, stream_id, seq, source_mode, raw_sample, wire_value, sensor_state,
    sensor_status, sensor_part_id, firmware_version, host_received_at, host_received_at_utc, server_received_at,
    uptime_ms, dropped_reports, signed_payload, canonical_sha256, report)
  VALUES ('DEV-3DP-01', v_stream, v_seq, 'live_esp32', v_raw, v_value, v_state, v_status, v_part,
    'firemask-wifi-0.1.0', v_host_text, v_host, v_now, v_uptime, v_dropped, v_canonical, v_hash, p_report);
  UPDATE public.firemask_streams SET last_seq = v_seq, updated_at = v_now
    WHERE device_id = 'DEV-3DP-01' AND stream_id = v_stream;
  v_receipt := to_char(v_now AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  RETURN jsonb_build_object('status', 202, 'body', jsonb_build_object('status', 'accepted', 'device_id', 'DEV-3DP-01',
    'stream_id', v_stream, 'seq', v_seq, 'source_mode', 'live_esp32', 'raw_sample', v_raw, 'wire_value', v_value,
    'value_unverified', true, 'server_received_at', v_receipt));
EXCEPTION WHEN OTHERS THEN
  -- PL/pgSQL rolls back every statement in this exception-protected block:
  -- no accepted row can be committed without its matching high-water update.
  RETURN jsonb_build_object('status', 503, 'body', jsonb_build_object('status', 'error', 'reason', 'database_error_retryable'));
END;
$function$;

REVOKE ALL ON FUNCTION public.firemask_admit_report(jsonb, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.firemask_admit_report(jsonb, text) TO service_role;

CREATE FUNCTION public.firemask_prune_reports()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
SET lock_timeout = '3s'
AS $function$
DECLARE
  v_cutoff timestamptz := clock_timestamp() - interval '7 days';
  v_deleted integer;
BEGIN
  WITH doomed AS (
    SELECT device_id, stream_id, seq FROM public.firemask_reports
      WHERE server_received_at < v_cutoff
      ORDER BY server_received_at, device_id, stream_id, seq
      LIMIT 1000 FOR UPDATE SKIP LOCKED
  )
  DELETE FROM public.firemask_reports AS r USING doomed AS d
    WHERE r.device_id = d.device_id AND r.stream_id = d.stream_id AND r.seq = d.seq;
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  -- Deliberately never remove or lower public.firemask_streams checkpoints.
  RETURN jsonb_build_object('status', 200, 'body', jsonb_build_object('status', 'pruned', 'deleted_reports', v_deleted,
    'retention_days', 7, 'batch_limit', 1000));
EXCEPTION WHEN OTHERS THEN
  RETURN jsonb_build_object('status', 503, 'body', jsonb_build_object('status', 'error', 'reason', 'database_error_retryable'));
END;
$function$;

REVOKE ALL ON FUNCTION public.firemask_prune_reports() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.firemask_prune_reports() TO service_role;

COMMIT;
