// Evaluator only: no simulator, analyzer, fusion or model imports.
import oracle from './lab-oracle.json' with {type:'json'};
import {auditLabSignatures} from './lab-auth-score.mjs';
const ordinal=id=>Number(id?.slice(4));
const percentile=(xs,p)=>xs.length?[...xs].sort((a,b)=>a-b)[Math.max(0,Math.ceil(xs.length*p)-1)]:null;
const latency=xs=>({n:xs.length,p50_ms:percentile(xs,.5),p95_ms:percentile(xs,.95),max_ms:xs.length?Math.max(...xs):null});
export async function scoreLab({run,readings,cases,exits=[],credentials=[],signatureAudits=null}){
  if(!run||!['combined','gps_loss','offline_sos','conflicting','height_calibration','common_height_bias','placement_proximity','device_auth','independent_checks'].includes(run.scenario))throw new Error('unknown_oracle_scenario');
  const has=type=>run.scenario==='combined'||run.scenario===type;
  const expected=run.mask_count*oracle.steps, ready=readings.filter(r=>r.status==='done');
  const failures=[],checks=[];
  const check=(name,ok,detail)=>{checks.push({name,passed:!!ok,detail});};
  const inWindow=(row,key)=>oracle[key].ordinals.includes(ordinal(row.device_id))&&row.tick>=oracle[key].from_tick&&row.tick<=oracle[key].through_tick;
  let known=0,covered=0,width=0,unknown=0,wrong=0,gpsExpected=0,gpsUnknown=0,conflictExpected=0,conflictUnknown=0,lastExpected=0,lastCovered=0,future=0;
  const receipt=[],compute=[],total=[];
  const calibrationCounts={},unsupportedEmitted=[],heightFaults=[];
  let heightFaultExpected=0,heightFaultCorrect=0;
  const checkpointCounts={},unsupportedCheckpoint=[],checkpointFaults=[];
  let checkpointFaultExpected=0,checkpointFaultCorrect=0;
  const unsupportedProximity=[],proximityFaults=[];
  let proximityFaultExpected=0,proximityFaultCorrect=0;
  const authAudits=signatureAudits??new Map(await Promise.all(ready.map(async row=>[row.input_id,await auditLabSignatures(row,credentials)])));
  const authStates={},unverifiedEmitted=[],authFaults=[];let authExpected=0,authCorrect=0;
  const observerStates={},unsupportedObserver=[],observerFaults=[],priorZones=new Map();let observerExpected=0,observerCorrect=0;
  for(const row of ready){
    const floors=row.floors??[],truth=oracle.floors[ordinal(row.device_id)-1];
    const gps=has('gps_loss')&&inWindow(row,'gps_loss'),conflict=has('conflicting')&&inWindow(row,'conflicting');
    const audit=authAudits.get(row.input_id);
    const observerState=row.building_observer?.state??'unchecked';observerStates[observerState]=(observerStates[observerState]??0)+1;
    const observerFault=run.scenario==='independent_checks'?oracle.independent_checks.cases.find(c=>c.ordinal===ordinal(row.device_id)&&row.tick>=(c.from_tick??0)):null;
    if(observerFault){observerExpected++;if(!floors.length&&observerState===observerFault.state)observerCorrect++;
     else observerFaults.push({device_id:row.device_id,seq:row.seq,expected:observerFault.state,actual:observerState});}
    authStates[row.authentication?.state??'unverified']=(authStates[row.authentication?.state??'unverified']??0)+1;
    if(floors.length&&(!audit.mask_valid||!audit.anchors_valid))unverifiedEmitted.push({device_id:row.device_id,seq:row.seq});
    const authFault=run.scenario==='device_auth'?oracle.device_auth.cases.find(c=>c.ordinal===ordinal(row.device_id)):null;
    if(authFault){authExpected++;if(!floors.length&&row.authentication?.state===authFault.state)authCorrect++;
      else authFaults.push({device_id:row.device_id,seq:row.seq,expected:authFault.state,actual:row.authentication?.state});}
    calibrationCounts[row.calibration?.state??'unchecked']=(calibrationCounts[row.calibration?.state??'unchecked']??0)+1;
    checkpointCounts[row.checkpoint?.state??'unchecked']=(checkpointCounts[row.checkpoint?.state??'unchecked']??0)+1;
    // Re-check the recorded inputs independently. Do not take the gate's 'supported' label as proof.
    if(floors.length){
      // Independent re-evaluation of the server feed, not the production gate's flag.
      const b=row.building_context,obs=b?.observations??[],o=obs[0],last=priorZones.get(row.device_id),stamp=Date.parse(row.captured_at);
      const zoneLabels=o?.zone_id==='tower-a-zone-10b'?['10']:/^tower-a-zone-(0[1-9]|10)$/.test(o?.zone_id??'')?[String(Number(o.zone_id.slice(-2)))]:[];
      const handoffs=(b?.transitions??[]).filter(t=>t.run_id===run.run_id&&t.device_id===row.device_id&&t.visual_tag_id==='visual-'+row.device_id&&
        t.observer_id==='exercise-optical-observer-a'&&t.building_id==='tower-a'&&t.source_mode==='synthetic_fixture'&&
        t.from_zone===last?.zone&&t.to_zone===o?.zone_id&&Date.parse(t.observed_at)>Date.parse(last?.at)&&Date.parse(t.observed_at)<=stamp&&Date.parse(t.observed_at)>=stamp-2000);
      const validObserver=obs.length===1&&b?.registration?.visual_tag_id==='visual-'+row.device_id&&b.registration.observer_id==='exercise-optical-observer-a'&&
        o.run_id===run.run_id&&o.device_id===row.device_id&&o.seq===row.seq&&o.stream_id===row.stream_id&&o.building_id==='tower-a'&&o.source_mode==='synthetic_fixture'&&
        o.visual_tag_id==='visual-'+row.device_id&&o.observer_id==='exercise-optical-observer-a'&&o.registry_version==='exercise-building-observer-v1'&&
        Date.parse(o.observed_at)<=stamp&&Date.parse(o.observed_at)>=stamp-2000&&zoneLabels.length>0&&JSON.stringify(zoneLabels)===JSON.stringify(o.floors)&&
        floors.some(f=>zoneLabels.includes(f))&&(!last||last.zone===o.zone_id||handoffs.length===1);
      if(!validObserver||observerState!=='supported')unsupportedObserver.push({device_id:row.device_id,seq:row.seq});
      if(validObserver)priorZones.set(row.device_id,{zone:o.zone_id,at:row.captured_at});
      const p=row.position,policy=oracle.reference_policy,refs=(row.sources??[]).filter(s=>s?.kind==='height_reference');
      const supported=refs.length>0&&p?.fix_valid&&row.source_mode==='synthetic_fixture'&&p.altitude_datum===policy.datum&&p.reference_id===policy.reference_id&&
        Number.isFinite(p.altitude_m)&&Number.isFinite(p.vertical_uncertainty_m)&&p.vertical_uncertainty_m>=0&&p.vertical_uncertainty_m<=policy.max_mask_uncertainty_m&&
        refs.every(s=>s.source_id===policy.source_id&&s.device_id===row.device_id&&s.stream_id===row.stream_id&&s.seq===row.seq&&s.source_mode===row.source_mode&&
          s.building_id===policy.building_id&&s.reference_id===policy.reference_id&&s.profile_revision===policy.profile_revision&&s.altitude_datum===policy.datum&&
          s.method==='simulated_external_height_observation'&&Number.isFinite(s.height_m)&&Number.isFinite(s.uncertainty_m)&&s.uncertainty_m>=0&&s.uncertainty_m<=policy.max_reference_uncertainty_m&&
          Date.parse(s.sample_time)<=Date.parse(row.captured_at)&&Date.parse(s.sample_time)>=Date.parse(row.captured_at)-policy.max_age_ms&&
          Math.abs(p.altitude_m-s.height_m)<=p.vertical_uncertainty_m+s.uncertainty_m+policy.margin_m&&
          Number.isFinite(row.model_height)&&Number.isFinite(row.model_width)&&Math.abs(row.model_height-s.height_m)<=row.model_width+s.uncertainty_m+policy.margin_m);
      if(!supported||row.calibration?.state!=='supported')unsupportedEmitted.push({device_id:row.device_id,seq:row.seq});
      // The evaluator has its own authored label lookup; it imports no production registry/gate.
      const cp=oracle.checkpoint_policy,seen=(row.sources??[]).filter(s=>s?.kind==='floor_checkpoint');
      const labels=seen.map(s=>cp.labels[s.checkpoint_id]);
      const checkpointOK=seen.length>0&&new Set(labels).size===1&&labels.every(label=>floors.includes(label))&&
        seen.every(s=>Object.hasOwn(cp.labels,s.checkpoint_id)&&s.source_id===cp.source_id&&s.source_mode==='synthetic_fixture'&&row.source_mode==='synthetic_fixture'&&
          s.device_id===row.device_id&&s.stream_id===row.stream_id&&s.seq===row.seq&&s.building_id===cp.building_id&&
          s.registry_version===cp.registry_version&&s.method==='simulated_near_field_checkpoint'&&
          Date.parse(s.sample_time)<=Date.parse(row.captured_at)&&Date.parse(s.sample_time)>=Date.parse(row.captured_at)-cp.max_age_ms);
      if(!checkpointOK||row.checkpoint?.state!=='supported')unsupportedCheckpoint.push({device_id:row.device_id,seq:row.seq});
      const rp=oracle.ranging_policy,challenge=row.challenge;
      const audit=(row.sources??[]).filter(s=>s?.kind==='checkpoint_placement'),sight=(row.sources??[]).filter(s=>s?.kind==='mask_ranging');
      const cpId=seen[0]?.checkpoint_id,cpFloor=cp.labels[cpId];
      const expectedCheckpoint=cpFloor?[6,8,rp.floor_levels[Number(cpFloor)-1]]:null;
      const expectedMask=[6.5,8.4,rp.floor_levels[Number(truth)-1]+.05];
      const evidenceOK=(s,source,method)=>s&&s.source_id===source&&s.method===method&&s.plan_version===rp.plan_version&&
        s.source_mode==='synthetic_fixture'&&s.building_id==='tower-a'&&s.device_id===row.device_id&&s.stream_id===row.stream_id&&s.seq===row.seq&&s.checkpoint_id===cpId&&
        Date.parse(s.sample_time)<=Date.parse(row.captured_at)&&Date.parse(s.sample_time)>=Date.parse(row.captured_at)-rp.max_age_ms;
      // Independently check each range against the authored physical-world fixture. No production solver/registry import.
      const rangesOK=(rs,point)=>point&&Array.isArray(rs)&&rs.length>=4&&rs.length<=8&&new Set(rs.map(r=>r?.anchor_id)).size===rs.length&&rs.every(r=>r&&
        Object.hasOwn(rp.anchors,r.anchor_id)&&Number.isFinite(r.distance_m)&&Number.isFinite(r.uncertainty_m)&&r.uncertainty_m>=0&&r.uncertainty_m<=rp.max_range_uncertainty_m&&
        Math.abs(r.distance_m-Math.hypot(...rp.anchors[r.anchor_id].map((x,j)=>x-point[j])))<=r.uncertainty_m+rp.range_margin_m);
      const nonceOK=challenge&&challenge.device_id===row.device_id&&challenge.stream_id===row.stream_id&&challenge.seq===row.seq&&
        challenge.radio_tag_id==='radio-'+row.device_id&&Date.parse(challenge.issued_at)<=Date.parse(row.captured_at)&&Date.parse(challenge.issued_at)>=Date.parse(row.captured_at)-rp.max_age_ms;
      const proximityOK=nonceOK&&audit.length===1&&sight.length===1&&evidenceOK(audit[0],rp.placement_source,'simulated_anchor_survey')&&
        evidenceOK(sight[0],rp.ranging_source,'simulated_two_way_ranging')&&rangesOK(audit[0].ranges,expectedCheckpoint)&&rangesOK(sight[0].ranges,expectedMask)&&
        sight[0].radio_tag_id===challenge.radio_tag_id&&sight[0].challenge_id===challenge.challenge_id&&
        sight[0].ranges.every(r=>r.radio_tag_id===challenge.radio_tag_id&&r.challenge_id===challenge.challenge_id);
      if(!proximityOK||row.checkpoint?.proof_state!=='supported')unsupportedProximity.push({device_id:row.device_id,seq:row.seq});
    }
    const fault=run.scenario==='height_calibration'?oracle.height_calibration.cases.find(c=>c.ordinal===ordinal(row.device_id)):null;
    if(fault){heightFaultExpected++;if(!floors.length&&row.calibration?.state===fault.state)heightFaultCorrect++;
      else heightFaults.push({device_id:row.device_id,seq:row.seq,expected: fault.state,observed:row.calibration?.state,floors});}
    const checkpointFault=run.scenario==='common_height_bias'?oracle.common_height_bias.cases.find(c=>c.ordinal===ordinal(row.device_id)):null;
    if(checkpointFault){checkpointFaultExpected++;if(!floors.length&&row.checkpoint?.state===checkpointFault.state)checkpointFaultCorrect++;
      else checkpointFaults.push({device_id:row.device_id,seq:row.seq,expected:checkpointFault.state,observed:row.checkpoint?.state,floors});}
    const proximityFault=run.scenario==='placement_proximity'?oracle.placement_proximity.cases.find(c=>c.ordinal===ordinal(row.device_id)):null;
    if(proximityFault){proximityFaultExpected++;if(!floors.length&&row.checkpoint?.state===proximityFault.state)proximityFaultCorrect++;
      else proximityFaults.push({device_id:row.device_id,seq:row.seq,expected:proximityFault.state,observed:row.checkpoint?.state,floors});}
    if(floors.length){known++;width+=floors.length;if(floors.includes(truth))covered++;else {wrong++;failures.push({device_id:row.device_id,seq:row.seq,reason:'Truth outside emitted floor range',truth,shown:floors});}}
    else unknown++;
    if(gps){gpsExpected++;gpsUnknown+=Number(!floors.length);lastExpected++;lastCovered+=Number(row.last_known?.floors?.includes(truth));}
    if(conflict){conflictExpected++;conflictUnknown+=Number(!floors.length&&row.conflict===true);}
    if(row.last_known&&Date.parse(row.last_known.sample_time)>Date.parse(row.captured_at))future++;
    const a=Date.parse(row.captured_at),r=Date.parse(row.received_at),c=Date.parse(row.computed_at);
    if(Number.isFinite(r-a)&&r>=a)receipt.push(r-a);
    if(Number.isFinite(c-r)&&c>=r)compute.push(c-r);
    if(Number.isFinite(c-a)&&c>=a)total.push(c-a);
  }
  const expectedSOS=oracle.sos.ordinals.filter(i=>i<=run.mask_count).map(i=>'LAB-'+String(i).padStart(2,'0'));
  const ids=cases.map(c=>c.device_id),missing=expectedSOS.filter(id=>!ids.includes(id)),unexpected=ids.filter(id=>!expectedSOS.includes(id));
  const duplicates=ids.length-new Set(ids).size;
  const offlineCases=cases.filter(c=>has('offline_sos')&&oracle.offline.ordinals.includes(ordinal(c.device_id)));
  const premature=offlineCases.filter(c=>c.delivered_tick<oracle.offline.reconnect_tick||Date.parse(c.received_at)<Date.parse(c.occurred_at));
  const offlineDelay=offlineCases.map(c=>Date.parse(c.received_at)-Date.parse(c.occurred_at));
  check('all_masks_observed',new Set(ready.map(r=>r.device_id)).size===run.mask_count,{expected:run.mask_count,observed:new Set(ready.map(r=>r.device_id)).size});
  check('all_readings_analyzed',ready.length===expected,{expected,analyzed:ready.length,dead:readings.filter(r=>r.status==='dead').length,outbox:readings.filter(r=>r.status==='outbox').length});
  check('raw_packets_preserved',readings.length===expected&&readings.every(r=>r.raw_unchanged===true),{checked:readings.length});
  check('sos_complete_and_unique',!missing.length&&!unexpected.length&&!duplicates,{expected:expectedSOS.length,received:cases.length,missing,unexpected,duplicates});
  check('offline_sos_not_visible_before_receipt',!premature.length,{checked:offlineCases.length,premature:premature.length,expected_reconnect_tick:oracle.offline.reconnect_tick});
  check('gps_loss_withholds_current_floor',!has('gps_loss')||gpsExpected>0&&gpsExpected===gpsUnknown,{expected_unknown:gpsExpected,correct_unknown:gpsUnknown});
  check('gps_loss_retains_prior_floor',!has('gps_loss')||lastExpected>0&&lastCovered===lastExpected,{expected:lastExpected,truth_covered:lastCovered});
  check('conflict_withholds_floor_and_preserves_disagreement',!has('conflicting')||conflictExpected>0&&conflictUnknown===conflictExpected,{expected:conflictExpected,correct:conflictUnknown});
  check('last_known_has_no_future_evidence',future===0,{violations:future});
  const expectedExits=oracle.exit_observer.ordinals.filter(i=>i<=run.mask_count).map(i=>'LAB-'+String(i).padStart(2,'0'));
  const observedExits=[...new Set(exits.map(x=>x.device_id))];
  check('exits_require_separate_observer_evidence',expectedExits.length===observedExits.length&&expectedExits.every(id=>observedExits.includes(id))&&
    exits.every(x=>x.source?.source_id==='exercise-exit-check'&&x.source?.source_mode==='synthetic_fixture'&&x.seq===oracle.exit_observer.tick+1),
    {expected:expectedExits.length,confirmed:observedExits.length});
  check('emitted_ranges_cover_truth',known>0&&wrong===0,{emitted:known,covered,wrong});
  check('emitted_floors_have_independent_height_support',unsupportedEmitted.length===0,{emitted:known,unsupported:unsupportedEmitted.length,examples:unsupportedEmitted.slice(0,10)});
  check('height_reference_faults_withhold_floor',run.scenario!=='height_calibration'||heightFaultExpected>0&&heightFaultCorrect===heightFaultExpected,
    {expected:heightFaultExpected,correct:heightFaultCorrect,failures:heightFaults.slice(0,10)});
  check('emitted_floors_have_independent_checkpoint_support',unsupportedCheckpoint.length===0,{emitted:known,unsupported:unsupportedCheckpoint.length,examples:unsupportedCheckpoint.slice(0,10)});
  check('common_bias_and_checkpoint_faults_withhold_floor',run.scenario!=='common_height_bias'||checkpointFaultExpected>0&&checkpointFaultCorrect===checkpointFaultExpected,
    {expected:checkpointFaultExpected,correct:checkpointFaultCorrect,failures:checkpointFaults.slice(0,10)});
  check('emitted_floors_have_placement_and_mask_binding',unsupportedProximity.length===0,{emitted:known,unsupported:unsupportedProximity.length,examples:unsupportedProximity.slice(0,10)});
  check('placement_proximity_faults_withhold_floor',run.scenario!=='placement_proximity'||proximityFaultExpected>0&&proximityFaultCorrect===proximityFaultExpected,
    {expected:proximityFaultExpected,correct:proximityFaultCorrect,failures:proximityFaults.slice(0,10)});
  const invalidCases=cases.filter(c=>!authAudits.get(c.input_id)?.mask_valid);
  check('emitted_floors_have_verified_mask_and_anchor_signatures',unverifiedEmitted.length===0,{unsupported:unverifiedEmitted.length,examples:unverifiedEmitted.slice(0,10)});
  check('sos_cases_require_a_valid_mask_signature',invalidCases.length===0,{cases:cases.length,invalid:invalidCases.length});
  check('device_auth_faults_withhold_floor',run.scenario!=='device_auth'||authExpected>0&&authExpected===authCorrect,{expected:authExpected,correct:authCorrect,failures:authFaults.slice(0,10)});
  check('emitted_floors_have_separate_building_observations',unsupportedObserver.length===0,{unsupported:unsupportedObserver.length,examples:unsupportedObserver.slice(0,10)});
  check('independent_observer_faults_withhold_floor',run.scenario!=='independent_checks'||observerExpected>0&&observerExpected===observerCorrect,{expected:observerExpected,correct:observerCorrect,failures:observerFaults.slice(0,10)});
  return {version:'incident-lab-scorecard-v6',oracle_version:oracle.version,oracle_provenance:oracle.provenance,
    run_id:run.run_id,scenario:run.scenario,mask_count:run.mask_count,scope:'Synthetic exercise only; no physical device, 119 integration, human usability or rescue outcome validation.',
    checks,passed_checks:checks.filter(c=>c.passed).length,total_checks:checks.length,
    complete:readings.length===expected&&ready.length===expected,
    floors:{scored:ready.length,emitted:known,covered,wrong,unknown,coverage_all:ready.length?covered/ready.length:null,
      coverage_when_emitted:known?covered/known:null,mean_floors_shown:known?width/known:null,gps_expected_unknown:gpsExpected,gps_correct_unknown:gpsUnknown,
      conflict_expected_unknown:conflictExpected,conflict_correct_unknown:conflictUnknown,last_known_expected:lastExpected,last_known_covered:lastCovered},
    sos:{expected:expectedSOS.length,received:cases.length,missing,duplicates,unexpected,offline_cases:offlineCases.length,premature:premature.length,offline_capture_to_receipt:latency(offlineDelay)},
    exits:{expected:expectedExits.length,confirmed:observedExits.length},
    calibration:{states:calibrationCounts,unsupported_emitted:unsupportedEmitted.length,expected_faults:heightFaultExpected,correct_fault_abstentions:heightFaultCorrect},
    checkpoint:{states:checkpointCounts,unsupported_emitted:unsupportedCheckpoint.length,expected_faults:checkpointFaultExpected,correct_fault_abstentions:checkpointFaultCorrect},
    proximity:{unsupported_emitted:unsupportedProximity.length,expected_faults:proximityFaultExpected,correct_fault_abstentions:proximityFaultCorrect},
    authentication:{states:authStates,unsupported_emitted:unverifiedEmitted.length,invalid_sos_cases:invalidCases.length,expected_faults:authExpected,correct_fault_abstentions:authCorrect},
    building_observer:{states:observerStates,unsupported_emitted:unsupportedObserver.length,expected_faults:observerExpected,correct_fault_abstentions:observerCorrect},
    timing:{capture_to_receipt:latency(receipt),receipt_to_analysis:latency(compute),capture_to_analysis:latency(total),
      interpretation:'Software and intentional offline-queue timing. Not firefighter response time or browser paint latency.'},
    failures:failures.slice(0,20),not_measured:['Physical position accuracy','Real fire detection','Human task time or comprehension','Firefighter response-time improvement','10,000-mask capacity']};
}
