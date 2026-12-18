import {build} from 'esbuild';
import {readFile,writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('../../',import.meta.url));
const output=process.argv[2];
if(!output)throw Error('Supply an output HTML path');
const model=JSON.parse(await readFile(root+'public/models/escape/whole/venue.json','utf8'));
const sources=model.floors.filter(f=>f.image).map(f=>[f.image,'image/webp']);
for(const id of ['blocked','unresolved']){
 sources.push(['/models/escape/whole/voice/'+id+'.m4a','audio/mp4']);
}
const assets=Object.fromEntries(await Promise.all(sources.map(async ([path,mime])=>
 [path,'data:'+mime+';base64,'+(await readFile(root+'public'+path)).toString('base64')])));
const result=await build({absWorkingDir:root,stdin:{contents:`
import {createRoot} from 'react-dom/client';
import {VenueDemo} from './app/escape-model/venue/venue-demo';
const assets=JSON.parse(document.getElementById('venue-assets').textContent);
createRoot(document.getElementById('root')).render(<VenueDemo assets={assets} offline/>);
`,resolveDir:root,loader:'tsx'},bundle:true,write:false,jsx:'automatic',format:'iife',minify:true,
 legalComments:'inline',define:{'process.env.NODE_ENV':'"production"'},loader:{'.css':'empty'}});
const css=await readFile(root+'app/escape-model/venue/venue.css','utf8');
const js=result.outputFiles[0].text.replace(/<\/script/gi,'<\\/script');
await writeFile(output,'<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Firemask · Convention Center evacuation</title><style>body{margin:0}'+css+'</style></head><body><div id="root"></div><script type="application/json" id="venue-assets">'+JSON.stringify(assets)+'</script><script>'+js+'</script></body></html>\n');
