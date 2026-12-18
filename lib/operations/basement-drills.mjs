export const basementDrills=[
 {
  id:'clear',label:'All clear',description:'Both stair chains are open from the B2 plaza to the street.',
  closedLinks:[],closedGates:[],focus:'park-west-plaza',gate:10,
 },
 {
  id:'west-closed',label:'West stair closed',description:'The west plaza stair is closed between B2 and B1.',
  closedLinks:['park-west-plaza'],closedGates:[],focus:'park-west-plaza',gate:7,
 },
 {
  id:'crossover',label:'B1 crossover',description:'The west B2 stair and East Gate 7 are closed. The remaining path changes sides in B1.',
  closedLinks:['park-west-plaza'],closedGates:[7],focus:'b1-aisle-b',gate:10,
 },
 {
  id:'shared-closed',label:'Shared passage closed',description:'The B2 passage before the stair split is closed, cutting off both exits from the plaza.',
  closedLinks:['b2-plaza-approach'],closedGates:[],focus:'b2-plaza-approach',gate:null,
 },
];
