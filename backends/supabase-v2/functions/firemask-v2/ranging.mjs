// CPU-only bounded multilateration. No floor, model, simulator or answer-key dependencies.
const dot=(a,b)=>a.reduce((n,x,i)=>n+x*b[i],0);
export const distance3=(a,b)=>Math.hypot(...a.map((x,i)=>x-b[i]));
function inverse3(m){
 const a=m.map((r,i)=>[...r,...[0,1,2].map(j=>Number(i===j))]);
 for(let col=0;col<3;col++){
  let pivot=col;for(let i=col+1;i<3;i++)if(Math.abs(a[i][col])>Math.abs(a[pivot][col]))pivot=i;
  if(Math.abs(a[pivot][col])<1e-8)return null;
  [a[col],a[pivot]]=[a[pivot],a[col]];
  const d=a[col][col];a[col]=a[col].map(v=>v/d);
  for(let i=0;i<3;i++)if(i!==col){const f=a[i][col];a[i]=a[i].map((v,j)=>v-f*a[col][j]);}
 }
 return a.map(r=>r.slice(3));
}
export function locateRanges(ranges,plan){
 const unknown=reason=>({state:'invalid',reason,point:null,radius_m:null,max_residual_m:null});
 if(!Array.isArray(ranges)||ranges.length<4||ranges.length>8)return unknown('At least four registered noncoplanar anchors are required');
 if(new Set(ranges.map(r=>r?.anchor_id)).size!==ranges.length)return unknown('Repeated anchors do not add independent geometry');
 if(ranges.some(r=>!r||!Object.hasOwn(plan.anchors,r.anchor_id)||!Number.isFinite(r.distance_m)||r.distance_m<0||r.distance_m>100||
  !Number.isFinite(r.uncertainty_m)||r.uncertainty_m<0||r.uncertainty_m>plan.max_range_uncertainty_m))return unknown('Unregistered anchor, invalid distance or unsupported uncertainty');
 const pts=ranges.map(r=>plan.anchors[r.anchor_id]),r0=ranges[0].distance_m,a0=pts[0];
 const A=pts.slice(1).map(p=>p.map((x,j)=>2*(x-a0[j])));
 const b=ranges.slice(1).map((r,i)=>r0*r0-r.distance_m*r.distance_m+dot(pts[i+1],pts[i+1])-dot(a0,a0));
 const inv=inverse3([0,1,2].map(i=>[0,1,2].map(j=>A.reduce((n,row)=>n+row[i]*row[j],0))));
 if(!inv)return unknown('Anchor geometry is singular');
 const B=inv.map(row=>A.map(a=>dot(row,a))),point=B.map(row=>dot(row,b));
 const eps=ranges.map(r=>r.uncertainty_m+plan.anchor_uncertainty_m+plan.margin_m);
 // Interval propagation from squared-distance equations bounds the feasible true point
 // if the declared range and anchor error bounds hold. This is not a confidence probability.
 const eb=ranges.slice(1).map((r,i)=>2*r0*eps[0]+eps[0]**2+2*r.distance_m*eps[i+1]+eps[i+1]**2);
 const radius_m=Math.hypot(...B.map(row=>row.reduce((n,x,i)=>n+Math.abs(x)*eb[i],0)));
 const residuals=ranges.map((r,i)=>Math.abs(distance3(point,pts[i])-r.distance_m));
 if(residuals.some((r,i)=>r>eps[i]))return unknown('The range solution does not meet the conservative residual check');
 if(!point.every(Number.isFinite)||!Number.isFinite(radius_m)||radius_m>2)return unknown('Geometry uncertainty is too large');
 return {state:'located',point,radius_m,max_residual_m:Math.max(...residuals),anchors:ranges.map(r=>r.anchor_id)};
}
