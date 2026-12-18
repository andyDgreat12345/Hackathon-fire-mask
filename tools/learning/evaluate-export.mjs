import {readFileSync,writeFileSync} from 'node:fs';
import {forestScore} from '../../backends/supabase-v2/functions/firemask-v2/forest.mjs';
const model=JSON.parse(readFileSync('backends/supabase-v2/functions/firemask-v2/anomaly-model.json'));
const rows=readFileSync(process.argv[2]??'../Learning-Lab/training-fixtures.jsonl','utf8').trim().split('\n').map(JSON.parse).filter(r=>r.split==='test'&&r.feature_status==='ready');
const counts={model:{tp:0,fp:0,tn:0,fn:0},rules_window:{tp:0,fp:0,tn:0,fn:0},research_union:{tp:0,fp:0,tn:0,fn:0}};
for(const r of rows){const truth=r.label!=='normal',learned=forestScore(model,r.feature_vector)>=model.threshold,rules=r.rule_window_warning;
 for(const [name,pred] of Object.entries({model:learned,rules_window:rules,research_union:learned||rules}))counts[name][truth?(pred?'tp':'fn'):(pred?'fp':'tn')]++;}
for(const c of Object.values(counts)){c.recall=c.tp/(c.tp+c.fn);c.precision=c.tp/Math.max(1,c.tp+c.fp);c.false_positive_window_rate=c.fp/(c.fp+c.tn);}
const report={scope:'Held-out synthetic 12-packet windows only',model_version:model.model_version,windows:rows.length,counts,
 note:'The union is an offline research comparison. Runtime model scores remain shadow-only and do not open/close SOS or replace existing rules.'};
writeFileSync('tools/learning/combined-evaluation.json',JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report,null,2));
