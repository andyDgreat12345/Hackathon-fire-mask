import model from './data/nist-fire-model.json' with {type:'json'};
import cases from './data/nist-fire-replays.json' with {type:'json'};

/** @typedef {{value:number}|{feature:number,maximum:number,below:Tree,above:Tree}} Tree */
/** @param {Tree} node @param {number[]} inputs */
function estimate(node,inputs){
 if('value' in node)return node.value;
 return estimate(inputs[node.feature]<=node.maximum?node.below:node.above,inputs);
}

function temporalScorer(){
 const filter=model.windows.map(window=>1-Math.exp(-model.stepSeconds/window));
 let history=filter.map(()=>[0,0,0]);
 let previous=null;
 return (/** @type {number} */ time,/** @type {number[]} */ readings)=>{
  const complete=readings.length===3&&readings.every(Number.isFinite);
  if(previous===null||time-previous!==model.stepSeconds||!complete)history=filter.map(()=>[0,0,0]);
  previous=complete?time:null;
  if(!complete)return null;
  const current=readings.map((value,index)=>Math.log1p(Math.max(0,value)/model.featureScales[index]));
  history=history.map((average,i)=>average.map((value,j)=>value+filter[i]*(current[j]-value)));
  const [short,middle,long]=history;
  const inputs=[...current,...short,...middle,...long,
   ...short.map((value,i)=>value-middle[i]),...middle.map((value,i)=>value-long[i]),Math.min(short[0],short[1])];
  const logit=model.trees.reduce((sum,tree)=>sum+estimate(tree,inputs),model.intercept);
  const calibrated=logit*model.calibration.gain+model.calibration.offset;
  return 1/(1+Math.exp(-Math.max(-60,Math.min(60,calibrated))));
 };
}

// A floor is the location assigned to the reporting instruments in this replay.
// Model scores and local corroboration are evaluated on each floor independently.
/** @typedef {{floor:string,station?:string,probability:number,signals:number[],alert:boolean,corroborated:boolean,coReady:boolean,coWitnesses?:string[],pairedStations?:string[]}} Observation */
/** @typedef {{floor:string,station?:string,frames:number[][],opticalFrames?:number[][]}} ReplayStream */

/** @param {Observation[]} observations */
function fuseTransferStations(observations){
 /** @type {Map<string,Observation[]>} */
 const floors=new Map();
 for(const reading of observations){
  if(!floors.has(reading.floor))floors.set(reading.floor,[]);
  floors.get(reading.floor).push(reading);
 }
 return [...floors.values()].map(readings=>{
  const stationNames=(/** @type {Observation[]} */ items)=>[...new Set(items.flatMap(item=>item.station?[item.station]:[]))].sort();
  const candidates=readings.filter(reading=>reading.corroborated);
  const pairedStations=stationNames(candidates);
  const coWitnesses=stationNames(readings.filter(reading=>reading.coReady));
  const representative=candidates[0]??readings[0];
  return {...representative,coWitnesses,pairedStations,corroborated:false,
   alert:pairedStations.length>0&&coWitnesses.length>=model.transferRule.witnesses};
 });
}

/** @param {ReplayStream[]} streams */
function persistentOpticalEvidence(streams){
 /** @type {Map<number,Map<string,Set<string>>>} */
 const byTime=new Map();
 const {minimumSmoke,windowSeconds,minWindows}=model.opticalWatch;
 for(const {floor,station,opticalFrames} of streams){
  if(!station||!opticalFrames)continue;
  let above=[];
  for(const [time,smoke] of opticalFrames){
   above=above.filter(at=>time-at<windowSeconds);
   if(!Number.isFinite(smoke)||smoke<minimumSmoke)continue;
   if(above.at(-1)!==time)above.push(time);
   if(above.length<minWindows)continue;
   if(!byTime.has(time))byTime.set(time,new Map());
   const floors=byTime.get(time);
   if(!floors.has(floor))floors.set(floor,new Set());
   floors.get(floor).add(station);
  }
 }
 return byTime;
}

/** @param {ReplayStream[]} streams */
export function replayFloorEvidence(streams,{transfer=false}={}){
 /** @type {Map<number,Observation[]>} */
 const byTime=new Map();
 /** @type {Map<number,Map<string,Set<string>>>} */
 const optical=transfer?persistentOpticalEvidence(streams):new Map();
 for(const time of optical.keys())byTime.set(time,[]);
 for(const {floor,station,frames} of streams){
  const score=temporalScorer();
  let warningSince=null,localSince=null,coSince=null,previous=null;
  for(const [time,...signals] of frames){
   const probability=score(time,signals);
   const continuous=previous!==null&&time-previous===model.stepSeconds;
   const fireLike=probability!==null&&probability>=model.cutoff&&signals[0]>=model.minSmoke;
   warningSince=fireLike?(continuous?warningSince??time:time):null;
   const local=fireLike&&signals[1]>=model.floor.minCo;
   localSince=local?(continuous?localSince??time:time):null;
   coSince=probability!==null&&signals[1]>=model.floor.minCo?(continuous?coSince??time:time):null;
   if(!byTime.has(time))byTime.set(time,[]);
   if(probability!==null)byTime.get(time).push({
    floor,station,probability,signals,alert:warningSince!==null&&time-warningSince>=model.holdSeconds,
    corroborated:localSince!==null&&time-localSince>=model.floor.holdSeconds,
    coReady:coSince!==null&&time-coSince>=model.floor.holdSeconds,
   });
   previous=time;
  }
 }
 return [...byTime].sort(([a],[b])=>a-b).map(([time,items])=>{
  const ranked=items.sort((a,b)=>b.probability-a.probability);
  const floors=transfer?fuseTransferStations(ranked):ranked;
  const [first,second]=floors.filter(item=>item.corroborated);
  const warning=floors.find(item=>item.alert);
  const separated=!second||first.probability-second.probability>=.10;
  /** @type {{sensorFloor:string,stations:string[]}[]} */
  const smokeWatch=[...(optical.get(time)??[])].flatMap(([sensorFloor,stations])=>{
   const coCount=floors.find(item=>item.floor===sensorFloor)?.coWitnesses?.length??0;
   return stations.size>=model.opticalWatch.stations&&coCount<model.transferRule.witnesses?
    [{sensorFloor,stations:[...stations].sort()}]:[];
  });
  return {time,floors,probability:(first??warning??floors[0])?.probability??null,
   alert:Boolean(warning),likelyFloor:first&&separated?first.floor:null,ambiguous:Boolean(first&&!separated),smokeWatch};
 });
}

/** @param {string} id */
export function nistFireReplay(id){
 if(!Object.hasOwn(cases,id))return null;
 /** @type {{assignedFloor:string,profile?:string,streams:(ReplayStream&{trial:string,label:string})[]}} */
 const {streams,assignedFloor,profile}=cases[id];
 const distributed=profile==='transfer';
 const {test,train,calibration,brier,auc,trials,transfer,additionalTransfer,steamTransfer,extendedWood}=model.evaluation;
 const counts=(/** @type {typeof trials} */ examples)=>({
  total:examples.length,flagged:examples.filter(trial=>trial.crossedAt!==null).length,
  reference:examples.filter(trial=>trial.referenceAt!==null).length,
  localized:examples.filter(trial=>trial.floorAt!==null).length,
  smokeOnly:examples.filter(trial=>trial.smokeOnlyAt!==null).length,
 });
 const groups=['fire','cooking','steam'].map(kind=>{
  return {kind,...counts(trials.filter(trial=>trial.kind===kind))};
 });
 const transferCounts=(/** @type {typeof transfer} */ examples)=>({total:examples.length,
  flagged:examples.filter(trial=>trial.crossedAt!==null).length,
  stationA:examples.filter(trial=>trial.stationA?.crossedAt!=null).length,
  smokeWatches:examples.filter(trial=>trial.smokeWatchAt!==null).length,
  either:examples.filter(trial=>trial.crossedAt!==null||trial.smokeWatchAt!==null).length});
 const summarize=(/** @type {typeof transfer} */ examples)=>['fire','cooking','steam'].flatMap(kind=>{
  const cases=examples.filter(trial=>trial.kind===kind);
  return cases.length?[{kind,...transferCounts(cases)}]:[];
 });
 const commonEnd=distributed?Infinity:Math.min(...streams.map(({frames})=>frames.at(-1)[0]));
 return {id,assignedFloor,model:model.id,cutoff:model.cutoff,holdSeconds:model.holdSeconds,
  minSmoke:model.minSmoke,floorCheck:model.floor,profile:distributed?'transfer':'room',
  transferRule:model.transferRule,opticalWatch:model.opticalWatch,
  sources:model.sources,trials:streams.map(({trial,floor,label})=>({trial,floor,label})),
  benchmark:{test,train,calibration,brier,auc,groups,transferGroups:summarize(transfer),
   additionalTransfer:summarize(additionalTransfer),steamTransfer:summarize(steamTransfer),extendedWood:summarize(extendedWood)},
  frames:replayFloorEvidence(streams,{transfer:distributed}).filter(frame=>frame.time<=commonEnd)};
}
