import {analyzeJob} from './analysis.mjs';

export async function drainQueue(rpc,{limit=24}={}) {
  let done=0,failed=0;
  for(let n=0;n<limit;n++) {
    const context=await rpc('fm_pipeline_claim');
    if(!context)break;
    const {input_id,lease_id}=context.job;
    try {
      const result=analyzeJob(context);
      if(await rpc('fm_pipeline_finish',{p_input_id:input_id,p_lease:lease_id,p_result:result})) done++;
    } catch {
      failed++;
      await rpc('fm_pipeline_fail',{p_input_id:input_id,p_lease:lease_id,p_error:'analysis_failed'});
    }
  }
  return {done,failed};
}
