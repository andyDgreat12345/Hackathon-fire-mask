import {checkLabHeightReference} from './lab-height-reference.mjs';
import {checkLabCheckpoint} from './lab-checkpoint.mjs';
import {checkLabBuildingObserver} from './lab-building-observer.mjs';
// Evidence fusion has no access to scenario identity, ground truth or the answer key.
export function fuseLabEvidence(result,sources,previous=null,profiles=[],context={}){
  const estimate=result.current.estimate, time=Date.parse(result.sample_time);
  const beacons=sources.filter(s=>s?.kind==='floor_beacon'&&s.device_id===result.device_id&&
    s.source_mode===result.source_mode&&s.building_id===result.current.building_id&&
    s.reference_id===result.current.reference_id&&Math.abs(Date.parse(s.sample_time)-time)<=2000);
  const checkpoint=checkLabCheckpoint(result,sources,context.challenge);
  const beaconDisputed=estimate.floors.length>0&&beacons.some(b=>!estimate.floors.includes(b.floor));
  const disputed=beaconDisputed||['disagreement','ambiguous','placement_mismatch','not_near','mask_mismatch'].includes(checkpoint.state);
  const calibration=checkLabHeightReference(result,sources,profiles);
  const building_observer=checkLabBuildingObserver(result,context.building_observer,previous);
  const authentication=context.authentication??{state:'unverified',mask:{valid:false,reason:'Device signature has not been verified'},anchors:{valid:false,checked:0,invalid:0,signers:[]}};
  const authentic=authentication.mask.valid&&authentication.anchors.valid;
  const withheld=!authentic||disputed||calibration.state!=='supported'||checkpoint.state!=='supported'||building_observer.state!=='supported';
  const current=withheld?{...result.current,likely_floor:null,estimate:{state:'unknown',floors:[],height:null,width:null,
    reason:!authentication.mask.valid?'Mask authentication failed: '+authentication.mask.reason:!authentication.anchors.valid?'Signed anchor evidence is missing or invalid':beaconDisputed?'Conflicting mask and floor-beacon evidence':calibration.state!=='supported'?calibration.reason:checkpoint.state!=='supported'?checkpoint.reason:building_observer.reason}}:structuredClone(result.current);
  // Prior versions have not passed every current gate and cannot seed last-known evidence.
  let last_known=previous?.version==='lab-evidence-fusion-v6'?previous.last_known??null:null;
  if(current.estimate.floors.length&&current.building_id)last_known={building_id:current.building_id,floors:current.estimate.floors,
    height:current.estimate.height,sample_time:result.sample_time,seq:result.seq,reference_id:current.reference_id,
    calibration_state:'supported',reference_source_id:calibration.reference.source_id,reference_time:calibration.reference.sample_time,
    checkpoint_id:checkpoint.references[0].checkpoint_id,checkpoint_registry:checkpoint.registry_version,checkpoint_time:checkpoint.references[0].sample_time,
    mask_key_id:authentication.mask.key_id,anchor_signers:authentication.anchors.signers,
    observer_zone:building_observer.zone_id,observer_time:building_observer.observed_at,visual_tag_id:building_observer.visual_tag_id};
  return {version:'lab-evidence-fusion-v6',current,last_known,conflict:disputed||building_observer.state==='disagreement',calibration,checkpoint,authentication,building_observer,
    // Full range vectors stay in immutable sources; avoid repeating them in map snapshots/cases.
    evidence:sources.filter(s=>s&&typeof s==='object').map(s=>{
      if(s.kind==='mask_auth')return {kind:s.kind,key_id:s.key_id,algorithm:s.algorithm};
      if(!['checkpoint_placement','mask_ranging'].includes(s.kind))return s;
      const {ranges,...summary}=s;return {...summary,range_count:Array.isArray(ranges)?ranges.length:0};
    }),interpretation:'Evidence about a mask does not establish a person is trapped, moving, or rescued.'};
}
export function projectLabSnapshot(data,now=Date.now()){
  if(!data.run)return data;
  // A completed record is explicitly a historical end state, not live tracking.
  const historical=data.run.status==='completed';
  const at=historical?Date.parse(data.run.finished_at):now;
  const hideLegacy=f=>{
    if(!f||f.version==='lab-evidence-fusion-v6')return f;
    return {...f,current:{...f.current,likely_floor:null,estimate:{state:'unknown',floors:[],height:null,width:null,reason:'Legacy run: independent building observations were not checked'}},
      building_observer:{state:'legacy_unverified',reason:'Legacy run predates the independent building observer'},
      last_known:null,calibration:f.calibration??{state:'legacy_unverified',reason:'Legacy evidence has no recorded height check'},
      authentication:f.authentication??{state:'unverified',mask:{valid:false,reason:'Legacy run has no recorded device signature check'},anchors:{valid:false,checked:0,invalid:0,signers:[]}},
      checkpoint:f.checkpoint??{state:'legacy_unverified',reason:'Legacy evidence has no independent floor-checkpoint check',observed_floors:[],references:[]}};
  };
  return {...data,historical,view_time:new Date(at).toISOString(),cases:(data.cases??[]).map(c=>({...c,fusion:hideLegacy(c.fusion)})),devices:data.devices.map(d=>{
    const row=structuredClone(d),age=d.sample_time?Math.max(0,(at-Date.parse(d.sample_time))/1000):null;
    row.age_seconds=age;
    // Historical v1 results remain immutable in storage, but their ungated floors are withheld in the map.
    row.fusion=hideLegacy(row.fusion);
    if(row.fusion&&(!Number.isFinite(age)||age>15)){
      row.fusion.current={...row.fusion.current,building_id:null,candidates:[],likely_floor:null,
        estimate:{state:'unknown',floors:[],height:null,width:null,reason:'No recent received mask sample'}};
    }
    return row;
  })};
}
