// Independent signature audit consumes bounded proof pages; no stored 'verified' flag is trusted.
import {auditLabSignatures} from './lab-auth-score.mjs';
import {scoreLab} from './lab-scorecard.mjs';
export async function scorePagedLab(rpc,runId){
 const meta=await rpc('fm_pipeline_lab_score_meta',{p_run:runId}),readings=[],signatureAudits=new Map();
 let after=0;
 for(let n=0;n<25;n++){
  const page=await rpc('fm_pipeline_lab_score_page',{p_run:runId,p_after:after});
  if(!Array.isArray(page)||page.length>50)throw Error('invalid_score_page');
  if(!page.length)return scoreLab({...meta,readings,signatureAudits});
  const audits=await Promise.all(page.map(row=>auditLabSignatures(row,meta.credentials)));
  for(let i=0;i<page.length;i++){
   const row=page[i];if(row.input_id<=after)throw Error('unordered_score_page');
   signatureAudits.set(row.input_id,audits[i]);
   const {raw_body,packet,...compact}=row;
   compact.sources=row.sources.filter(s=>s?.kind!=='mask_auth').map(s=>Array.isArray(s.ranges)?{...s,ranges:s.ranges.map(({signature,key_id,algorithm,...r})=>r)}:s);
   readings.push(compact);after=row.input_id;
  }
 }
 throw Error('score_page_limit');
}
