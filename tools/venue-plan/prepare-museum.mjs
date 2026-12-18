// Recreate the north-up transparent museum tiles from the two published JPEGs.
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import sharp from 'sharp';
import {museumInputs,museumLayers} from '../../lib/operations/mocape-layers.mjs';

const inputs=process.argv.slice(2);
if(inputs.length!==2)throw Error('Supply the architect-supplied +10 m and +30 m JPEGs in that order.');
const folder=new URL('../../public/models/mocape-public/',import.meta.url);
await mkdir(folder,{recursive:true});
for (const [i,input] of museumInputs.entries()) {
  const jpg=await readFile(inputs[i]);
  if(createHash('sha256').update(jpg).digest('hex')!==input.sha256)throw Error('Unexpected drawing revision at '+input.elevationM+' m. Review outlines and registration.');
  const [w,h]=input.sourceSize;
  const sx=i===0?375/394:1,sy=i===0?289/304:1;
  const dx=i===0?105-111*sx:0,dy=i===0?77-81*sy:0;
  // The embedded JPEG supplies all of the texture. The masks exclude off-level
  // context, paper margins and the outlines of spaces above or below each cut.
  const polygons=input.masks.map(r=>'<polygon points="'+r.map(p=>p.join(',')).join(' ')+'"/>').join('');
  const transform='matrix(0 '+sx+' '+(-sy)+' 0 '+(478-dy)+' '+(dx-65)+')';
  const svg='<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="419" height="452"><defs><clipPath id="public">'+polygons+'</clipPath></defs><g transform="'+transform+'"><image width="'+w+'" height="'+h+'" xlink:href="data:image/jpeg;base64,'+jpg.toString('base64')+'" clip-path="url(#public)"/></g></svg>';
  const out=await sharp(Buffer.from(svg)).webp({lossless:true}).toBuffer();
  const filename=museumLayers[i].image.split('/').at(-1);
  await writeFile(new URL(filename,folder),out);
  console.log(filename,out.length,createHash('sha256').update(out).digest('hex'));
}
