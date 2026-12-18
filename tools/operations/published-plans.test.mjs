import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {catalogWithUploads} from '../../lib/operations/catalog.mjs';
import {cutawayLevels,sheetFrame} from '../../lib/operations/cutaway-levels.mjs';
import {publishedModels} from '../../lib/operations/published-plans.mjs';
import {districtFrame,projectMetres} from '../../lib/operations/district-frame.mjs';
test('All published plates open from the matching footprints; sheet-only views never produce measured storeys',()=>{
 const rows=catalogWithUploads();
 const sheets=new Set(),extent=districtFrame(rows);
 assert.equal(publishedModels.length,6);
 for(const model of publishedModels){
  const entries=rows.filter(b=>b.id===model.id); assert.equal(entries.length,1,model.id);
  const b=entries[0],ring=b.geometry.coordinates[0].map(projectMetres);
  for(const [x,z] of ring){assert.ok(Math.abs(x-extent.x)<extent.width/2&&Math.abs(z-extent.z)<extent.depth/2);}
  model.sheets.forEach(s=>sheets.add(s.image));
  for(const l of [...cutawayLevels(b),...model.sheets]){
   assert.equal(readFileSync('public'+l.image).toString('ascii',8,12),'WEBP');
  }
  for(const l of model.layers){
   assert.equal(l.elevationM,undefined);
   assert.equal(b.height_m,null);assert.equal(b.levels,null);assert.deepEqual(b.floor_profile,[]);
   const frame=sheetFrame(b.id,l,ring),a=frame(0,0),h=frame(l.width,0),v=frame(0,l.height);
   const dx=Math.hypot(h[0]-a[0],h[1]-a[1]),dy=Math.hypot(v[0]-a[0],v[1]-a[1]);
   assert.ok(dx>0&&dy>0);assert.ok(Math.abs(dx/dy-l.width/l.height)<1e-7);
  }
 }
 assert.equal(sheets.size,8);
 const halls=publishedModels.filter(m=>m.slug.endsWith('-hall'));
 assert.notEqual(halls[0].layers[0].image,halls[1].layers[0].image);
 assert.equal(halls[0].sheets[1].image,halls[1].sheets[1].image);
 const library=publishedModels.find(m=>m.slug==='xiangmi-science-library');
 assert.equal(library.layers.length,4);assert.equal(new Set(library.layers.map(l=>l.image)).size,4);
});
