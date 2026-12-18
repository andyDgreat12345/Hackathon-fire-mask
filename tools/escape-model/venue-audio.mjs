import {execFileSync} from 'node:child_process';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {convention} from '../../lib/operations/convention-escape.mjs';
import {escapeRoute,routePrompts} from '../../lib/operations/escape-route.mjs';
const folder=fileURLToPath(new URL('../../public/models/escape/szcec-voice/',import.meta.url));
const west=escapeRoute(convention,convention.start),north=escapeRoute(convention,convention.start,['west-10']);
const samples={'west-10':routePrompts(convention,west).join(' '),'north-1':routePrompts(convention,north).join(' '),
 blocked:'No reviewed exit route in this scenario.',unknown:'Location uncertain. Turn instructions paused.'};
const temp=mkdtempSync(join(tmpdir(),'firemask-voice-'));
try{
 for(const [id,prompt] of Object.entries(samples)){
  const file=join(temp,id+'.aiff');
  execFileSync('/usr/bin/say',['-v','Samantha','-r','170','-o',file,'Simulation. '+prompt]);
  execFileSync('/usr/bin/afconvert',['-f','m4af','-d','aac','-b','48000',file,join(folder,id+'.m4a')]);
 }
}finally{rmSync(temp,{recursive:true,force:true});}
