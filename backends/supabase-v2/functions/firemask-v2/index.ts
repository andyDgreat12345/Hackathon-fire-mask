import {createHandler} from './handler.mjs';
import {databaseClient} from './database.mjs';
import {drainQueue} from './processor.mjs';

let serviceKey = '';
try {serviceKey = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}').default ?? '';} catch { /* fail closed */ }
const projectUrl=Deno.env.get('SUPABASE_URL')??'';
serviceKey=serviceKey||Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')||'';
const rpc=databaseClient(projectUrl,serviceKey);
Deno.serve(createHandler({projectUrl,serviceKey,
  afterAccepted:()=>EdgeRuntime.waitUntil(drainQueue(rpc).catch(()=>console.error('pipeline_drain_failed'))),
  afterControl:()=>EdgeRuntime.waitUntil(rpc('fm_pipeline_wake').catch(()=>console.error('pipeline_wake_failed'))),
}));
