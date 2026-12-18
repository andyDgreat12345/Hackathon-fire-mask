// Times are exercise seconds. Coordinates are always local to the selected IFC.
export function uncertainReading(fix) {
 return {...fix,radius:Math.max(2,fix.radius),vertical:Math.max(1,fix.vertical)};
}
export function missingReading(){
 return {x:null,y:null,z:null,radius:0,vertical:0};
}
export function exerciseReducer(state,action){
 if(action.type==='reset')return null;
 if(action.type==='start'&&!state){
  const hasFix=[action.fix.x,action.fix.y,action.fix.z,action.fix.radius,action.fix.vertical].every(Number.isFinite)&&action.fix.radius>=0&&action.fix.vertical>=0;
  return {fix:action.fix,last:hasFix?action.fix:null,lastAt:hasFix?0:null,elapsed:0,open:true,acknowledged:false,offline:!hasFix,
   events:[{at:0,label:'Mask SOS received'}]};
 }
 if(!state||!state.open)return state;
 const at=state.elapsed+10;
 let update,label;
 switch(action.type){
  case 'widen':
   if(state.offline||(state.fix.radius>=2&&state.fix.vertical>=1))return state;
   update={fix:uncertainReading(state.fix),last:uncertainReading(state.fix),lastAt:at};
   label='New reading with wider uncertainty';break;
  case 'drop':
   if(state.offline)return state;
   update={fix:missingReading(),offline:true};label='Indoor signal lost';break;
  case 'ack':
   if(state.acknowledged)return state;
   update={acknowledged:true};label='Operator acknowledged the SOS';break;
  case 'confirm':
   if(!state.acknowledged)return state;
   update={open:false};label='Exercise observer confirmed the wearer at assembly';break;
  default:return state;
 }
 return {...state,...update,elapsed:at,events:[...state.events,{at,label}]};
}
