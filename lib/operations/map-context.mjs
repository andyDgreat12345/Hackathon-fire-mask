import {publicAsset} from './public-asset.mjs';
// Both renderers use local east/south metres in the district-frame projection.
export const contextRoot = publicAsset('/models/futian-context/');
export const contextStyles = {
  arterial: {group:'roads',color:'#a7b5be',width:14},
  street: {group:'roads',color:'#6e8d9b',width:7},
  path: {group:'paths',color:'#dec496',width:2.5},
  steps: {group:'paths',color:'#edaa70',width:2.7},
  tree_row: {group:'landscape',color:'#588c68',width:2.8},
  green: {group:'landscape',color:'#315c4c'},
  recreation: {group:'landscape',color:'#47776a'},
  water: {group:'landscape',color:'#256882'},
  plaza: {group:'paths',color:'#636e75'},
  transit: {group:'facilities',color:'#62c9e8',label:'Transit'},
  medical: {group:'facilities',color:'#f7a196',label:'Medical'},
  civic: {group:'facilities',color:'#d1bdf4',label:'Civic'},
  services: {group:'facilities',color:'#f1d87f',label:'Public amenities'}
};
export const contextControls = [
  ['roads','Streets','#a7b5be'], ['paths','Paths & steps','#dec496'],
  ['landscape','Parks & trees','#598969'], ['facilities','Facilities','#62c9e8']
];
export const osmFeatureUrl=id=>'https://www.openstreetmap.org/'+({n:'node',w:'way',r:'relation'}[id[0]])+'/'+id.slice(1);
let pending;
export function loadMapContext(){
  pending ??= fetch(contextRoot+'layers.json').then(async response=>{
    if(!response.ok)throw Error('Map layers unavailable');
    const data=await response.json();
    if(data.version!==1||!Array.isArray(data.lines)||!Array.isArray(data.areas)||!Array.isArray(data.places)||!Array.isArray(data.trees))throw Error('Unrecognized map layer data');
    return data;
  }).catch(error=>{pending=undefined;throw error;});
  return pending;
}
