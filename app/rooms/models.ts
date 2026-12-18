import office from '../../public/models/kit-office/rooms.json';
import officeScore from '../../public/models/kit-office/score.json';
import house from '../../public/models/kit-house/rooms.json';
import houseScore from '../../public/models/kit-house/score.json';

export type Fix={x:number|null;y:number|null;z:number|null;radius:number;vertical:number};
export type Point=number[];
export type Room={id:number;number:string;name:string;storey:number;loops:Point[][];bottom:number;top:number;body?:Point[][]};
export type Floor={id:number;name:string;z:number};
type Model={rooms:Room[];storeys:Floor[];renderedProducts:number;source:string;sha256:string;author:string};
export type Trial={scenario:string;truth:number;storey:number;fix:Fix};
type Score={label:string;total:number;correct:number;wrong:number;possible:number;unknown:number;candidateCovered:number};
type Report={points:number;scores:Score[];examples:Trial[];sourceSha256:string;voids:{total:number;falseIdentified:number};crossStoreyExample:Trial;storeyScores:{label:string;correctSingleCandidate:number;wrongSingleCandidate:number;multiple:number;unknown:number}[];roomSamples:{roomId:number;point:Point}[]};
export type BuildingModel={id:string;name:string;model:Model;report:Report};
export const models:BuildingModel[]=[
 {id:'kit-office',name:'KIT Office Building',model:office,report:officeScore},
 {id:'kit-house',name:'KIT FZK House',model:house,report:houseScore},
];
const names:Record<string,string>={Keller:'Basement',Erdgeschoss:'Ground floor','1. Obergeschoss':'Upper floor 1','2. Obergeschoss':'Upper floor 2',Dachgeschoss:'Attic'};
export const floorName=(floor:Floor)=>names[floor.name]??floor.name;
export const roomName=(room:Room)=>room.number+' · '+room.name;
