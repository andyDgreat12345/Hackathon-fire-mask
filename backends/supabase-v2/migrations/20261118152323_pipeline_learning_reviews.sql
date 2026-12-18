-- Preserve raw packets; receipt timestamps are separate causal feature evidence.
alter function public.fm_pipeline_claim() rename to fm_pipeline_claim_core;
create function public.fm_pipeline_claim() returns jsonb
language plpgsql security invoker set search_path='' as $$
declare context jsonb;
begin
  context:=public.fm_pipeline_claim_core();
  if context is null then return null;end if;
  return context||jsonb_build_object('history_receipts',(select jsonb_object_agg(s.seq::text,s.received_at) from
    (select seq,received_at from public.fm_pipeline_inputs where device_id=context->'input'->>'device_id'
      and stream_id=context->'input'->>'stream_id' and seq<=(context->'input'->>'seq')::bigint order by seq desc limit 12) s));
end $$;
revoke all on function public.fm_pipeline_claim() from public,anon,authenticated;
grant execute on function public.fm_pipeline_claim() to service_role;

create table public.fm_pipeline_learning_reviews (
  review_id bigint generated always as identity primary key,
  operation_id uuid not null unique,
  input_id bigint not null references public.fm_pipeline_inputs,
  supersedes_id bigint references public.fm_pipeline_learning_reviews,
  label text not null check(label in ('normal','sensor_warmup','sensor_fault','mapping_error','transport_delay','environmental_change','insufficient_evidence')),
  note text not null check(length(note) between 8 and 1000),
  reference text not null check(length(reference)<=500),
  hardware_revision text not null check(length(hardware_revision)<=100),
  training_approved boolean not null default false,
  origin text not null check(origin in ('site_operator','verification')),
  actor text not null,
  source_mode text not null,
  reviewed_at timestamptz not null default clock_timestamp(),
  request jsonb not null,
  check(not training_approved or (origin='site_operator' and label<>'insufficient_evidence' and length(reference)>=8 and length(hardware_revision)>=1))
);
create index fm_pipeline_learning_reviews_latest on public.fm_pipeline_learning_reviews(input_id,review_id desc);
alter table public.fm_pipeline_learning_reviews enable row level security;
revoke all on public.fm_pipeline_learning_reviews from public,anon,authenticated;
grant select,insert on public.fm_pipeline_learning_reviews to service_role;
grant usage,select on sequence public.fm_pipeline_learning_reviews_review_id_seq to service_role;

create function public.fm_pipeline_learning_review(p_request jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare
  iid bigint;op uuid;input public.fm_pipeline_inputs%rowtype;
  old public.fm_pipeline_learning_reviews%rowtype;prior bigint;new_id bigint;approved boolean;
begin
  if p_request->>'input_id' is null or p_request->>'input_id' !~ '^[0-9]{1,18}$'
    or p_request->>'operation_id' is null or p_request->>'operation_id' !~ '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'
    or p_request->>'label' is null or p_request->>'label' not in ('normal','sensor_warmup','sensor_fault','mapping_error','transport_delay','environmental_change','insufficient_evidence')
    or p_request->>'note' is null or length(trim(p_request->>'note')) not between 8 and 1000
    or p_request->>'reference' is null or length(p_request->>'reference')>500
    or p_request->>'hardware_revision' is null or length(p_request->>'hardware_revision')>100
    or p_request->>'origin' is null or p_request->>'origin' not in ('site_operator','verification')
    or p_request->>'actor' is null or length(p_request->>'actor') not between 1 and 100
    or jsonb_typeof(p_request->'training_approved') is distinct from 'boolean' then
    return jsonb_build_object('status',422,'reason','invalid_review');
  end if;
  iid:=(p_request->>'input_id')::bigint;op:=(p_request->>'operation_id')::uuid;approved:=(p_request->>'training_approved')::boolean;
  if approved and (p_request->>'origin'<>'site_operator' or p_request->>'label'='insufficient_evidence'
    or length(trim(p_request->>'reference'))<8 or length(trim(p_request->>'hardware_revision'))<1) then
    return jsonb_build_object('status',422,'reason','reference_and_operator_approval_required');
  end if;
  perform pg_advisory_xact_lock(hashtextextended(op::text,0));
  select * into input from public.fm_pipeline_inputs where input_id=iid for update;
  if not found then return jsonb_build_object('status',404,'reason','input_not_found'); end if;
  select * into old from public.fm_pipeline_learning_reviews where operation_id=op;
  if found then
    if old.request<>p_request then return jsonb_build_object('status',409,'reason','operation_conflict');end if;
    return jsonb_build_object('status',200,'duplicate',true,'review_id',old.review_id::text,'review',(to_jsonb(old)-'request'-'operation_id')||jsonb_build_object('id',old.review_id::text));
  end if;
  select max(review_id) into prior from public.fm_pipeline_learning_reviews where input_id=iid;
  insert into public.fm_pipeline_learning_reviews(operation_id,input_id,supersedes_id,label,note,reference,hardware_revision,training_approved,origin,actor,source_mode,request)
    values(op,iid,prior,p_request->>'label',p_request->>'note',p_request->>'reference',p_request->>'hardware_revision',approved,p_request->>'origin',p_request->>'actor',input.packet->>'source_mode',p_request)
    returning review_id into new_id;
  return jsonb_build_object('status',200,'duplicate',false,'review_id',new_id::text,'supersedes_id',prior::text,
    'review',(select (to_jsonb(r)-'request'-'operation_id')||jsonb_build_object('id',r.review_id::text) from public.fm_pipeline_learning_reviews r where r.review_id=new_id));
end $$;

create view public.fm_pipeline_learning_review_record with (security_invoker=true) as
 select distinct on(input_id) review_id::text as id,input_id, supersedes_id::text,label,note,reference,hardware_revision,training_approved,origin,actor,source_mode,reviewed_at
 from public.fm_pipeline_learning_reviews order by input_id,review_id desc;
revoke all on public.fm_pipeline_learning_review_record from public,anon,authenticated;
grant select on public.fm_pipeline_learning_review_record to service_role;

create function public.fm_pipeline_learning_snapshot() returns jsonb
language sql stable security invoker set search_path='' as $$
select jsonb_build_object('server_time',clock_timestamp(),
 'items',(select coalesce(jsonb_agg(to_jsonb(x) order by x.order_id desc),'[]') from (
   select i.input_id::text as input_id,i.input_id as order_id,i.device_id,i.stream_id,i.seq,i.packet->>'source_mode' as source_mode,
     i.packet->>'firmware_version' as firmware_version,i.packet->>'sample_time' as sample_time,i.received_at,i.digest,
     i.packet->'observations' as observations,i.packet->'position' as position,
     case when e.result is null then null else jsonb_build_object('anomaly',(e.result->'anomaly')-'feature_names'-'feature_vector',
       'quality',jsonb_build_object('current_status',e.result->'quality'->'current_status','findings',e.result->'quality'->'findings'),
       'brief',e.result->'brief') end as analysis,
     to_jsonb(r) as latest_review,
     (select coalesce(jsonb_agg(jsonb_build_object('id',h.review_id::text,'label',h.label,'note',h.note,'origin',h.origin,'reviewed_at',h.reviewed_at) order by h.review_id desc),'[]')
       from (select * from public.fm_pipeline_learning_reviews where input_id=i.input_id order by review_id desc limit 5) h) as review_history
   from public.fm_pipeline_inputs i left join public.fm_pipeline_estimates e using(input_id)
     left join public.fm_pipeline_learning_review_record r using(input_id)
   order by i.input_id desc limit 24) x),
 'counts',(select jsonb_build_object('reviewed_inputs',count(*),
   'approved_synthetic',count(*) filter(where training_approved and source_mode='synthetic_fixture'),
   'approved_physical',count(*) filter(where training_approved and source_mode in ('device_live','gateway_live','recorded_capture')))
   from public.fm_pipeline_learning_review_record));
$$;

create function public.fm_pipeline_learning_export(p_after bigint,p_limit integer,p_as_of bigint) returns jsonb
language sql stable security invoker set search_path='' as $$
with anchor as (select coalesce(p_as_of,(select max(review_id) from public.fm_pipeline_learning_reviews),0) id),
latest as (select distinct on(r.input_id) r.* from public.fm_pipeline_learning_reviews r,anchor
 where r.review_id<=anchor.id order by r.input_id,r.review_id desc),
eligible as (select i.input_id,i.device_id,i.stream_id,i.seq,i.digest,i.packet->>'source_mode' as source_mode,
 i.packet->>'firmware_version' as firmware_version,r.review_id,r.label,r.training_approved,r.reference,r.hardware_revision,e.result->'anomaly' as features
 from latest r join public.fm_pipeline_inputs i using(input_id) join public.fm_pipeline_estimates e using(input_id)
 where r.training_approved and r.origin='site_operator' and r.label<>'insufficient_evidence'
 and e.result->'anomaly'->>'feature_status'='ready'),
page as (select * from eligible where input_id>greatest(coalesce(p_after,0),0) order by input_id limit least(greatest(coalesce(p_limit,100),1),100))
select jsonb_build_object('as_of_review_id',(select id::text from anchor),
 'next_after',coalesce((select max(input_id)::text from page),p_after::text,'0'),
 'has_more',exists(select 1 from eligible where input_id>coalesce((select max(input_id) from page),p_after,0)),
 'rows',(select coalesce(jsonb_agg(jsonb_build_object(
   'input_id',input_id::text,'review_id',review_id::text,'device_id',device_id,'session_id',device_id||'/'||stream_id,
   'stream_id',stream_id,'seq',seq,'raw_sha256',digest,'source_mode',source_mode,'firmware_version',firmware_version,
   'label',label,'label_source','site_operator_review','training_approved',training_approved,'reference',reference,'hardware_revision',hardware_revision,
   'feature_version',features->'feature_version','feature_names',features->'feature_names','feature_vector',features->'feature_vector','feature_status',features->'feature_status',
   'physical_training_eligible',source_mode in ('device_live','gateway_live','recorded_capture')) order by input_id),'[]') from page));
$$;

revoke all on function public.fm_pipeline_learning_review(jsonb),public.fm_pipeline_learning_snapshot(),public.fm_pipeline_learning_export(bigint,integer,bigint) from public,anon,authenticated;
grant execute on function public.fm_pipeline_learning_review(jsonb),public.fm_pipeline_learning_snapshot(),public.fm_pipeline_learning_export(bigint,integer,bigint) to service_role;
