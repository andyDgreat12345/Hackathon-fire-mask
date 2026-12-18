// A team-authored teaching plan. All coordinates and observations are synthetic metres.
export const trainingZones = [
  {name:'West gallery', left:0, right:12, bottom:0, top:12},
  {name:'East gallery', left:12, right:24, bottom:0, top:12}
];
export const trainingFixes = [
  {label:'Indoor reference', x:5, y:6, radius:2},
  {label:'Between galleries', x:12.5, y:7, radius:3},
  {label:'GPS only', x:null, y:null, radius:null}
];
export function matchingZones(fix) {
  if (![fix.x,fix.y,fix.radius].every(Number.isFinite) || fix.radius<0) return [];
  return trainingZones.filter(zone=>{
    const dx=Math.max(zone.left-fix.x,0,fix.x-zone.right);
    const dy=Math.max(zone.bottom-fix.y,0,fix.y-zone.top);
    return Math.hypot(dx,dy)<=fix.radius;
  }).map(zone=>zone.name);
}
