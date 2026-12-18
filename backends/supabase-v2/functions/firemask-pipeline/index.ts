import {databaseClient} from '../firemask-v2/database.mjs';
import {createWorker} from '../firemask-v2/worker.mjs';
let serviceKey='';
try{serviceKey=JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS')??'{}').default??'';}catch{/* fail closed */}
serviceKey=serviceKey||Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')||'';
const projectUrl=Deno.env.get('SUPABASE_URL')??'';
Deno.serve(createWorker({rpc:databaseClient(projectUrl,serviceKey),projectUrl,waitUntil:promise=>EdgeRuntime.waitUntil(promise)}));
