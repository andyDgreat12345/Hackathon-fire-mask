import {publicAsset} from './public-asset.mjs';
// Drawings supplied by COOP HIMMELB(L)AU for publication in gooood (2016).
// Coordinates below were read on the two source sheets, before rotation and cropping.
export const museumPlanArticle = 'https://www.gooood.cn/en/in-progress-museum-of-contemporary-art-planning-exhibition-shenzhen-china-by-coop-himmelblau.htm';
export const museumArchitect = 'https://coophimmelblau.at/projects/museum-of-contemporary-art-planning-exhibition-mocape/';

export const museumDrawingRegistration = {
  building: 'osm-456331569', fieldValidated: false, orientation: 'north-up',
  // The original page looks east at the top and north at the left. The east notch
  // and asymmetric west lobes on OSM disambiguate the rotation.
  sourceWindow30: [65,59,517,478],
  upperGrid: [[105,77],[480,366]], lowerGrid: [[111,81],[505,385]],
  method: 'Scale between corresponding printed structural grid ticks, rotate clockwise and fit the common crop to the mapped exterior bounds.'
};

const red10 = [[152,111],[173,104],[190,101],[211,100],[212,260],[152,260],[152,111]];
const blue10 = [[402,94],[496,94],[496,338],[403,338],[402,94]];
const red30 = [[130,78],[226,96],[228,105],[245,109],[245,229],[230,234],[195,310],[88,291],[105,199],[112,181],[118,179],[118,130],[130,78]];
const blue30 = [[349,63],[510,63],[510,370],[349,370],[349,325],[359,320],[365,310],[369,294],[369,278],[366,258],[359,241],[349,225],[349,63]];
const cloud30 = [[245,109],[262,114],[279,123],[292,129],[310,130],[365,119],[366,127],[307,141],[299,146],[292,158],[288,203],[290,215],[321,215],[326,221],[327,288],[325,302],[320,312],[313,317],[303,320],[292,319],[284,314],[280,307],[277,296],[275,279],[276,222],[280,159],[280,148],[276,135],[267,126],[245,117],[245,109]];
const plaza10 = [[120,72],[278,72],[335,93],[497,93],[498,370],[493,395],[487,414],[477,429],[453,434],[370,435],[325,405],[333,383],[249,350],[241,369],[220,364],[210,365],[201,370],[196,380],[196,391],[201,404],[205,414],[187,442],[116,415],[116,277],[120,72]];

const imageBase='https://oss.gooood.cn/uploads/2016/10/P_0711_plan-level-';
export const museumInputs = [
  {
    elevationM:10, source:imageBase+'10-%E5%89%AF%E6%9C%AC-650x554.jpg', sourceSize:[650,554],
    sha256:'d4fcfc1acad1b5f3b274d8d172565aa386368d8a4913edee169ef9191029049c',
    // The golden public plaza surrounds both exhibition areas on this level.
    masks:[plaza10], boundaries:[red10,blue10],
    spaces:['Planning Exhibition','Contemporary Art Exhibition','Open plaza / multifunctional area']
  },{
    elevationM:30, source:imageBase+'30-%E5%89%AF%E6%9C%AC-650x527.jpg', sourceSize:[650,527],
    sha256:'3f5570864822082c0859073e1f3638b6fe4c285b643b2ee06794b094443c3d52',
    // Three separate islands preserve the open space between the two museums.
    masks:[red30,blue30,cloud30], boundaries:[red30,blue30],
    spaces:['Planning Exhibition','Contemporary Art Exhibition','Communication center / bookshop / café']
  }
];

export function canonicalPoint(elevationM,[x,y]) {
  if(elevationM===10){
    x=105+(x-111)*375/394;
    y=77+(y-81)*289/304;
  }
  // Public planes have a shared registration even where their occupied areas differ.
  return [Math.round((478-y)*100)/100, Math.round((x-65)*100)/100];
}
export const museumLayers = museumInputs.map(input=>({
  floor:'+'+input.elevationM+' m',elevationM:input.elevationM,
  image:publicAsset('/models/mocape-public/level-')+input.elevationM+'.webp',
  source:input.source, width:419,height:452,rect:[0,0,419,452],
  walls:input.boundaries.map(loop=>loop.map(p=>canonicalPoint(input.elevationM,p))),
  outlines:input.masks.map(loop=>loop.map(p=>canonicalPoint(input.elevationM,p))),
  spaces:input.spaces
}));
