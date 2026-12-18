import {build} from 'esbuild';
import {readFile,writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('../../',import.meta.url));
const output=process.argv[2];
if(!output)throw Error('Supply an output HTML path');
const embedded={};
for(const key of ['house','office']){
 embedded[key]=(await readFile(root+'public/models/kit-'+key+'/office.glb')).toString('base64');
}
const voiceClips={};
for(const id of ['west-10','north-1','blocked','unknown']){
 voiceClips[id]='data:audio/mp4;base64,'+(await readFile(root+'public/models/escape/szcec-voice/'+id+'.m4a')).toString('base64');
}
const result=await build({absWorkingDir:root,stdin:{contents:`
import {createRoot} from 'react-dom/client';
import {EscapeDemo} from './app/escape-model/escape-demo';
const {embedded,voiceClips}=JSON.parse(document.getElementById('model-data').textContent);
createRoot(document.getElementById('root')).render(<EscapeDemo embedded={embedded} voiceClips={voiceClips}/>);
`,resolveDir:root,loader:'tsx'},bundle:true,write:false,jsx:'automatic',format:'iife',minify:true,
 legalComments:'inline',define:{'process.env.NODE_ENV':'"production"'},loader:{'.css':'empty'}});
const css=await readFile(root+'app/escape-model/escape-demo.css','utf8');
const js=result.outputFiles[0].text.replace(/<\/script/gi,'<\\/script');
await writeFile(output,'<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Firemask · 3D evacuation simulator</title><style>'+css+'</style></head><body><main id="root"></main><script type="application/json" id="model-data">'+JSON.stringify({embedded,voiceClips})+'</script><script>'+js+'</script></body></html>\n');
