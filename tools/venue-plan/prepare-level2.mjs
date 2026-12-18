// Supply the venue's original public 2F plan JPEG. Preserve the full page so
// the map, source inspection view and registration use one coordinate frame.
import {readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import sharp from 'sharp';
import {venueLayers,venueLayerPoint,venueLayerRegistration} from '../../lib/operations/szcec-layers.mjs';
const upper=venueLayers.find(layer=>layer.floor==='2F');
if(!process.argv[2])throw Error('Supply the operator 2F JPEG as an argument');
const input=await readFile(process.argv[2]);
if(createHash('sha256').update(input).digest('hex')!==upper.sha256)
 throw Error('Unrecognized 2F sheet revision; recheck registration before rebuilding.');
const info=await sharp(input).metadata();
if(info.width!==upper.width||info.height!==upper.height)throw Error('Unexpected 2F sheet dimensions');
const image=await sharp(input).resize({width:2000}).webp({quality:87}).toBuffer();
await writeFile(new URL('../../public'+upper.image,import.meta.url),image);
function residual(pair) {
 const p=venueLayerPoint(pair.first,'1F','2F');
 return Number(Math.hypot(p[0]-pair.second[0],p[1]-pair.second[1]).toFixed(2));
}
console.log(JSON.stringify({floor:upper.floor,bytes:image.length,
 controlErrors2fPx:venueLayerRegistration.controls.map(residual),
 heldOutError2fPx:residual(venueLayerRegistration.heldOut)}));
