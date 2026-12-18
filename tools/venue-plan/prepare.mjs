// Run from the checkout with the downloaded 1F operator JPEG as the argument.
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import sharp from 'sharp';
import base from '../../lib/operations/data/building-catalog.json' with {type:'json'};
import {sheet,venueId} from '../../lib/operations/venue-plan.mjs';
const input=await readFile(process.argv[2]),sum=buf=>createHash('sha256').update(buf).digest('hex');
if(sum(input)!==sheet.sha256)throw Error('Unexpected operator plan revision; review the drawing before rebuilding.');
const info=await sharp(input).metadata();
if(info.width!==sheet.width||info.height!==sheet.height)throw Error('Unexpected sheet dimensions');
const folder=new URL('../../public/models/szcec-1f/',import.meta.url);
await mkdir(folder,{recursive:true});
const preview=await sharp(input).resize({width:2000}).webp({quality:87}).toBuffer();
await writeFile(new URL('plan.webp',folder),preview);
// Three exterior corners from the venue drawing and the corresponding corners of
// the public footprint register a display layer. Keep the southeast corner out of the fit.
const rows=base.buildings??base.records;
const venue=rows.find(b=>b.id===venueId),ring=venue.geometry.coordinates[0];
const x=ring.map(p=>p[0]),y=ring.map(p=>p[1]);
const dx=Math.max(...x)-Math.min(...x),dy=Math.max(...y)-Math.min(...y);
function corner(east,north){
 const score=p=>((p[0]-Math.min(...x))/dx-east)**2+((p[1]-Math.min(...y))/dy-north)**2;
 return ring.reduce((best,p)=>score(p)<score(best)?p:best);
}
const nw=corner(0,1),ne=corner(1,1),sw=corner(0,0),se=corner(1,0);
const sourceNW=[481,847],sourceNE=[3643,847],sourceSW=[481,2536],sourceSE=[3643,2536];
const ax=ne[0]-nw[0],ay=ne[1]-nw[1],bx=sw[0]-nw[0],by=sw[1]-nw[1],det=ax*by-ay*bx;
if(!Number.isFinite(det)||Math.abs(det)<1e-10)throw Error('Degenerate footprint registration');
function project(p){
 const u=((p[0]-nw[0])*by-(p[1]-nw[1])*bx)/det,v=(ax*(p[1]-nw[1])-ay*(p[0]-nw[0]))/det;
 return [sourceNW[0]+u*(sourceNE[0]-sourceNW[0]),sourceNW[1]+v*(sourceSW[1]-sourceNW[1])];
}
const refSE=project(se),residualPx=Math.hypot(refSE[0]-sourceSE[0],refSE[1]-sourceSE[1]);
const compact=p=>project(p).map(Math.round);
const nearby=rows.filter(b=>b.id!==venueId&&b.geometry.coordinates[0].some(p=>{
 const [x,y]=project(p);return x> -1500&&x<5800&&y> -650&&y<3400;
})).map(b=>b.geometry.coordinates[0].map(compact));
const context={id:venueId,sourceSha256:sheet.sha256,imageSha256:sum(preview),venue:ring.map(compact),nearby,registration:{controlCount:3,heldOut:'southeast exterior corner',projectedPx:refSE,referencePx:sourceSE,residualPx:Number(residualPx.toFixed(1)),axes:'original operator sheet pixels',fieldValidated:false}};
await writeFile(new URL('../../lib/operations/data/szcec-plan-context.json',import.meta.url),JSON.stringify(context)+'\n');
console.log(JSON.stringify({id:venueId,nearby:nearby.length,registration:context.registration,bytes:preview.length}));
