import {execFileSync} from 'node:child_process';
import {mkdtempSync,mkdirSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {venueRoutePrompt} from '../../lib/operations/venue-routing.mjs';
const model=JSON.parse(readFileSync(new URL('../../public/models/escape/whole/venue.json',import.meta.url),'utf8'));
const directory=fileURLToPath(new URL('../../public/models/escape/whole/voice/',import.meta.url));
mkdirSync(directory,{recursive:true});
const clips=Object.fromEntries(model.routes.map(route=>[route.id,venueRoutePrompt(model,{state:'identified'},route)]));
clips.unresolved=venueRoutePrompt(model,{state:'unresolved'},null);
clips.blocked=venueRoutePrompt(model,{state:'identified'},null);
const temporary=mkdtempSync(join(tmpdir(),'firemask-venue-voice-'));
try{
 for(const [id,prompt] of Object.entries(clips)){
  const file=join(temporary,id+'.aiff');
  execFileSync('/usr/bin/say',['-v','Samantha','-r','175','-o',file,prompt]);
  execFileSync('/usr/bin/afconvert',['-f','m4af','-d','aac','-b','48000',file,join(directory,id+'.m4a')]);
 }
}finally{rmSync(temporary,{recursive:true,force:true});}
