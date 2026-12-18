// Bundle the same district map used by the server, public catalog and all four plan textures.
import {build} from 'esbuild';
import {readFile,writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {catalogWithUploads} from '../../lib/operations/catalog.mjs';
import {museumId,cutawayLevels} from '../../lib/operations/cutaway-levels.mjs';
import {publishedModels} from '../../lib/operations/published-plans.mjs';
const root=fileURLToPath(new URL('../../',import.meta.url));
const filename=process.argv[2];if(!filename)throw Error('Supply an output HTML filename');
const records=catalogWithUploads().map(b=>{
 const {id,name,center,geometry,height_m,levels,height_conflict,height_count_conflict,floor_status,planning_prediction,plan_scope_review}=b;
 return {id,name,center,geometry,height_m,levels,height_conflict,height_count_conflict,floor_status,planning_prediction,plan_scope_review};
});
const context=JSON.parse(await readFile(root+'public/models/futian-context/layers.json','utf8'));
const textures={};
for(const m of publishedModels)for(const layer of [...cutawayLevels(m),...m.sheets]){
 textures[layer.image]='data:image/webp;base64,'+(await readFile(root+'public'+layer.image)).toString('base64');
}
const script=await build({absWorkingDir:root,stdin:{contents:`
import React,{useState} from 'react';import {createRoot} from 'react-dom/client';
import {AreaMap} from './app/shenzhen/district-view';import {museumId,cutawayLevels} from './lib/operations/cutaway-levels.mjs';
import {sheet} from './lib/operations/venue-plan.mjs';import {publishedModels} from './lib/operations/published-plans.mjs';
const {records,textures,context}=JSON.parse(document.getElementById('data').textContent);
sheet.image=textures[sheet.image];for(const m of publishedModels)for(const layer of [...cutawayLevels(m),...m.sheets])layer.image=textures[layer.image]??layer.image;
function Offline(){const [id,set]=useState(publishedModels.find(m=>m.slug===new URLSearchParams(location.search).get('building'))?.id??museumId);return <main className="fp-platform"><h1>Futian building map</h1>

<AreaMap records={records} selected={id} onSelect={set} contextData={context}/></main>;}
createRoot(document.getElementById('root')).render(<Offline/>);`,resolveDir:root,loader:'tsx'},bundle:true,write:false,format:'iife',jsx:'automatic',minify:true,legalComments:'inline',define:{'process.env.NODE_ENV':'"production"'},loader:{'.css':'empty'}});
const css=(await Promise.all(['app/shenzhen/operations-platform.css','app/futian-1f/venue-map.css'].map(p=>readFile(root+p,'utf8')))).join('\n');
const js=script.outputFiles[0].text.replace(/<\/script/gi,'<\\/script');
const data=JSON.stringify({records,textures,context}).replaceAll('<','\\u003c');
await writeFile(filename,'<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Futian map · Firemask</title><style>'+css+'body{margin:0;background:#f2f5f7}.fp-platform{max-width:1200px;margin:auto;padding:14px}.fp-platform h1{margin:0 0 8px}.fp-platform nav{margin:0 0 12px}</style><div id="root"></div><script id="data" type="application/json">'+data+'</script><script>'+js+'</script></html>');
