import {validateFloorProfile} from './floor-prediction.mjs';
export class ImportError extends Error{constructor(code){super(code);this.status=400;}}
export function parseCSV(text){
 const rows=[];let row=[],cell='',quoted=false;
 for(let i=0;i<text.length;i++){const c=text[i];if(c==='"'){if(quoted&&text[i+1]==='"'){cell+='"';i++;}else if(!cell||quoted)quoted=!quoted;else throw new ImportError('Malformed CSV quotes');}
  else if(c===','&&!quoted){row.push(cell);cell='';}else if((c==='\n'||c==='\r')&&!quoted){if(c==='\r'&&text[i+1]==='\n')i++;row.push(cell);if(row.some(x=>x.trim()))rows.push(row);row=[];cell='';}else cell+=c;}
 if(quoted)throw new ImportError('Unclosed CSV quote');row.push(cell);if(row.some(x=>x.trim()))rows.push(row);
 const headers=rows.shift()?.map(h=>h.trim().replace(/^\uFEFF/,''));if(!headers?.length||new Set(headers).size!==headers.length)throw new ImportError('CSV headers are missing or duplicated');
 return rows.map(r=>{if(r.length!==headers.length)throw new ImportError('CSV column count mismatch');return Object.fromEntries(headers.map((h,i)=>[h,r[i].trim()]));});
}
const txt=(v,max=200)=>typeof v==='string'?v.trim().slice(0,max):'';
function number(v){if(v===''||v==null)return null;const n=typeof v==='number'?v:Number(v);if(!Number.isFinite(n))throw new ImportError('Invalid numeric field');return n;}
export function parseBuildingUpload(text,filename,knownIds){
 let rows;try{const d=filename.toLowerCase().endsWith('.csv')?parseCSV(text):JSON.parse(text);rows=d.type==='FeatureCollection'?d.features.map(f=>({...f.properties,geometry:f.geometry})):Array.isArray(d)?d:d.records;}catch(e){if(e instanceof ImportError)throw e;throw new ImportError('Upload must be CSV, JSON records or GeoJSON');}
 if(!Array.isArray(rows)||rows.length<1||rows.length>500)throw new ImportError('Import 1–500 records at a time');
 const seen=new Set();return rows.map((r,i)=>{
  if(!r||typeof r!=='object')throw new ImportError('Invalid record '+(i+1));
  const id=txt(r.building_id??r.id,100);if(!/^[a-zA-Z0-9_.:-]{1,100}$/.test(id)||seen.has(id))throw new ImportError('Invalid or duplicate building ID');seen.add(id);
  let levels=number(r.levels??r.reported_levels);const height_m=number(r.height_m);
  let floor_profile=[],profile_uncertainty_m=null;
  if(r.floor_profile!=null&&r.floor_profile!==''){let value=r.floor_profile;try{if(typeof value==='string')value=JSON.parse(value);}catch{throw new ImportError('Floor profile must be a JSON array');}
   if(Array.isArray(value)&&value.length){floor_profile=validateFloorProfile(value);profile_uncertainty_m=number(r.profile_uncertainty_m);if(r.profile_datum!=='entry_relative_m'||profile_uncertainty_m===null||profile_uncertainty_m<0||profile_uncertainty_m>5)throw new ImportError('Floor profiles require entry_relative_m datum and declared uncertainty from 0–5 m');
    if(levels!==null&&levels!==floor_profile.length)throw new ImportError('Profile length differs from storey count');levels=floor_profile.length;
   }else if(!Array.isArray(value))throw new ImportError('Floor profile must be an array');
  }
  if(levels!==null&&(!Number.isInteger(levels)||levels<1||levels>300)||height_m!==null&&(height_m<=0||height_m>1000))throw new ImportError('Storeys or height outside supported bounds');
  let labels=typeof r.floor_labels==='string'?r.floor_labels.split('|').filter(Boolean):r.floor_labels??[];
  if(!Array.isArray(labels)||labels.length>300||labels.some(x=>typeof x!=='string'||!x.trim()||x.length>20)||new Set(labels).size!==labels.length)throw new ImportError('Invalid floor labels');
  if(floor_profile.length){if(labels.length&&JSON.stringify(labels)!==JSON.stringify(floor_profile.map(f=>f.label)))throw new ImportError('Floor labels differ from floor profile');labels=floor_profile.map(f=>f.label);}
  if(levels!==null&&labels.length&&labels.length!==levels)throw new ImportError('Floor-label count differs from reported storeys');
  const reference=txt(r.reference??r.source_url,1000);if(!reference)throw new ImportError('Every row needs an evidence reference');
  if(/^https?:/i.test(reference)&&!/^https:\/\//i.test(reference))throw new ImportError('Source URLs must use HTTPS');
  let geometry,center;
  if(!knownIds.has(id)){
   geometry=r.geometry;if(r.crs&&r.crs!=='EPSG:4326')throw new ImportError('Only WGS84/EPSG:4326 accepted');
   if(geometry?.type!=='Polygon'||!Array.isArray(geometry.coordinates)||geometry.coordinates.length>8)throw new ImportError('New buildings require a WGS84 Polygon');
   const points=geometry.coordinates.flat();if(points.length<4||points.length>2000||points.some(p=>!Array.isArray(p)||p.length!==2||!Number.isFinite(p[0])||!Number.isFinite(p[1])||p[0]<114.045||p[0]>114.075||p[1]<22.525||p[1]>22.555))throw new ImportError('Geometry must be inside the Futian pilot bounds');
   if(geometry.coordinates.some(r=>r.length<4||JSON.stringify(r[0])!==JSON.stringify(r.at(-1))))throw new ImportError('Polygon rings must be closed');
   center=[points.reduce((n,p)=>n+p[0],0)/points.length,points.reduce((n,p)=>n+p[1],0)/points.length];
  }
  if(levels===null&&height_m===null&&!labels.length&&!geometry)throw new ImportError('A record needs storeys, height, floor labels or new geometry');
  return {building_id:id,name:txt(r.name),levels:levels??(labels.length||null),height_m,floor_labels:labels,reference,...(floor_profile.length?{floor_profile,profile_uncertainty_m,profile_datum:'entry_relative_m'}:{}),
   source_mode:'operator_uploaded',evidence_status:'unverified_upload',...(geometry?{geometry,center}:{}),note:txt(r.note,1000)};
 });
}
