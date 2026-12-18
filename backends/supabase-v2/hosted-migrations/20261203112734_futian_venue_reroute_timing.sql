create or replace function firemask_private.venue_produce() returns void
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
    ('FM-01',case when stage<3 then 2059 else 2030+greatest(0,least(stage-6,7))*27 end,
      case when stage<3 then 1506.5 else 1632 end,16,case when stage<6 then 180 else 90 end,
      false,true,stage between 2 and 14,stage<>12),
    ('FM-02',1680,1540,16,270,stage between 3 and 13,true,false,true),
    ('FM-03',1680,1572,16,180,stage between 4 and 13,true,false,true),
    ('FM-04',2845,1506.5,12,90,false,true,false,true),
    ('FM-05',660,1150,0,0,stage=5,stage<>5,false,true)
  ) as reading(mask_id,x,y,height,heading,elevated,sensor_ready,sos,fix_valid)
  on conflict (tick,mask_id) do nothing;
  delete from firemask_private.venue_reports where tick < slot-720;
end $$;

