import {publishedModelById,referenceSheetFrame} from './published-plans.mjs';
import {floorView} from './map-floors.mjs';
import {venueId} from './venue-plan.mjs';
import {venueLayers} from './szcec-layers.mjs';
import {museumLayers} from './mocape-layers.mjs';
export const museumId='osm-456331569';
export function cutawayLevels(building){
 if(!building)return [];
 const published=publishedModelById.get(building.id);
 if(published?.layers.length)return published.layers;
 if(building.id===museumId)return museumLayers;
 if(building.id===venueId)return venueLayers;
 return floorView(building).floors.map(f=>({floor:f.label,elevationM:f.bottom}));
}
// Source registration for display. Venue sheets use the three controls of the
// existing footprint registration. The museum derivatives are registered north-up.
export function sheetFrame(id,layer,ring){
 if(layer.schematic)return referenceSheetFrame(layer,ring);
 const xs=ring.map(p=>p[0]),zs=ring.map(p=>p[1]);
 const west=Math.min(...xs),east=Math.max(...xs),north=Math.min(...zs),south=Math.max(...zs);
 const closest=(u,v)=>ring.reduce((best,p)=>{
  const distance=q=>((q[0]-west)/(east-west)-u)**2+((q[1]-north)/(south-north)-v)**2;
  return distance(p)<distance(best)?p:best;
 });
 const [l,t,r,b]=layer.rect;
 let left=l,top=t,right=r,bottom=b;
 let a=[west,north],h=[east,north],v=[west,south];
 if(id===venueId){
  const [x0,y0,x1,y1]=venueLayers[0].rect;
  const x=p=>l+(p-x0)/(x1-x0)*(r-l),y=p=>t+(p-y0)/(y1-y0)*(b-t);
  left=x(481);right=x(3643);top=y(847);bottom=y(2536);
  a=closest(0,0);h=closest(1,0);v=closest(0,1);
 }
 return (px,py)=>{
  const u=(px-left)/(right-left),w=(py-top)/(bottom-top);
  return [a[0]+u*(h[0]-a[0])+w*(v[0]-a[0]),a[1]+u*(h[1]-a[1])+w*(v[1]-a[1])];
 };
}
