const lonMetres=111320*Math.cos(22.54*Math.PI/180);
export const projectMetres=p=>[(p[0]-114.06)*lonMetres,(22.54-p[1])*111320];
export function districtFrame(records,bounds){
 // Include the historic central district and the public park models to its west and north.
 let west=-1600,east=1600,north=-1700,south=1700;
 for(const record of records)for(const p of record.geometry.coordinates[0]){
  const [x,z]=projectMetres(p);
  west=Math.min(west,x);east=Math.max(east,x);north=Math.min(north,z);south=Math.max(south,z);
 }
 if(bounds){west=Math.min(west,bounds[0][0]);north=Math.min(north,bounds[0][1]);east=Math.max(east,bounds[1][0]);south=Math.max(south,bounds[1][1]);}
 const width=east-west+240,depth=south-north+240;
 return {x:(east+west)/2,z:(south+north)/2,width,depth,svgViewBox:[west-120,north-120,width,depth].join(' ')};
}
