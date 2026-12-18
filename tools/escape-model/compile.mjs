import {readFileSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
import {planContainment} from '../../lib/operations/plan-containment.mjs';
import decisions from './model-connections.json' with {type:'json'};
const [modelKey,roomsPath,featuresPath,destination]=process.argv.slice(2);
const specified=decisions[modelKey];
assert.ok(specified&&destination,'Provide model key, rooms.json, IFC features and destination');
const read=path=>JSON.parse(readFileSync(resolve(path),'utf8'));
const model=read(roomsPath),features=read(featuresPath);
assert.equal(model.sha256,features.sha256);
const rooms=new Map(model.rooms.map(room=>[room.id,room]));
const floors=new Map(model.storeys.map(floor=>[floor.id,floor]));
const edges=[],unlinked=[];
function floorOf(room){return floors.get(rooms.get(room).storey);}
function addDoor(door){
 const internal=[...new Set(door.boundaries.filter(b=>rooms.has(b.space)&&!b.external).map(b=>b.space))];
 const external=[...new Set(door.boundaries.filter(b=>rooms.has(b.space)&&b.external).map(b=>b.space))];
 const id='door-'+door.id;
 if(internal.length===2&&floorOf(internal[0]).id===floorOf(internal[1]).id){
  edges.push({id,kind:'door',label:door.name,rooms:internal,points:[[...door.center.slice(0,2),floorOf(internal[0]).z]],basis:'Paired IFC door space boundaries'});
 }else if(specified.exits[door.id]){
  assert.equal(external.length,1,'Exit requires one exterior IFC door boundary');
  edges.push({id,kind:'exit',label:specified.exits[door.id],rooms:[external[0]],points:[[...door.center.slice(0,2),floorOf(external[0]).z]],basis:'Exterior IFC door selected as an exercise exit'});
 }else{
  unlinked.push(id);
 }
}
for(const door of features.doors)addDoor(door);
for(const stair of features.stairs){
 const entries=specified.stairs[stair.id];
 assert.ok(entries?.length===2&&entries.every(id=>rooms.has(id)));
 assert.ok(entries.every(room=>planContainment(rooms.get(room).loops,...stair.center.slice(0,2)).inside),'Stair marker must land within each selected space footprint');
 const levels=entries.map(floorOf);
 assert.equal(model.storeys.indexOf(levels[1])-model.storeys.indexOf(levels[0]),1);
 assert.ok(levels.every(level=>level.z>=stair.min[2]-.2&&level.z<=stair.max[2]+.2),'Stair geometry must span reviewed levels');
 edges.push({id:'stairs-'+stair.id,kind:'stairs',label:stair.name,rooms:entries,points:levels.map(floor=>[...stair.center.slice(0,2),floor.z]),basis:'IFC stair mesh with manually matched exercise landings'});
}
for(const opening of features.openBoundaries){
 const position=specified.openings[opening.id],adjacent=[...new Set(opening.spaces)];
 if(!position)continue;
 assert.ok(adjacent.length===2&&adjacent.every(id=>rooms.has(id)));
 assert.equal(floorOf(adjacent[0]).id,floorOf(adjacent[1]).id);
 edges.push({id:'opening-'+opening.id,kind:'opening',label:'Open passage',rooms:adjacent,points:[[...position,floorOf(adjacent[0]).z]],basis:'Paired virtual IFC boundary with reviewed display position'});
}
assert.equal(edges.filter(e=>e.kind==='exit').length,Object.keys(specified.exits).length);
assert.ok(rooms.has(specified.start));
const storeys=model.storeys.map(s=>({id:s.id,label:s.z<0?'Basement':s.z===0?'Ground floor':s.name==='Dachgeschoss'?'Top floor':s.name.startsWith('1.')?'First floor':'Second floor',z:s.z}));
const data={source:model.source,author:model.author,sha256:model.sha256,start:specified.start,storeys,
 rooms:model.rooms.map(({id,name,number,storey,loops})=>({id,label:specified.labels[id]||(name?number+' · '+name:number),storey,loops})),
 doors:features.doors,stairs:features.stairs,edges,unlinked};
writeFileSync(destination,JSON.stringify(data)+'\n');
console.log(modelKey,JSON.stringify({storeys:storeys.length,rooms:rooms.size,doors:features.doors.length,
 stairs:features.stairs.length,reviewedExits:edges.filter(e=>e.kind==='exit').length,unlinked:unlinked.length}));
