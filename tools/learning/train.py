"""Fit a CPU IsolationForest and export portable trees, held-out metrics and parity probes."""
import argparse, hashlib, json, math, platform, time
from pathlib import Path
import numpy as np
import sklearn
from sklearn.ensemble import IsolationForest, RandomForestClassifier
from sklearn.metrics import precision_score, recall_score, confusion_matrix, roc_auc_score, f1_score

parser = argparse.ArgumentParser()
parser.add_argument('--data', required=True)
parser.add_argument('--output', required=True)
parser.add_argument('--scope', required=True, choices=['synthetic', 'physical'])
args = parser.parse_args()
path, out = Path(args.data), Path(args.output)
text = path.read_text()
try:
    parsed=json.loads(text)
    rows=parsed['rows'] if isinstance(parsed,dict) and 'rows' in parsed else parsed if isinstance(parsed,list) else [parsed]
except json.JSONDecodeError:
    rows=[json.loads(line) for line in text.splitlines() if line.strip()]
if args.scope == 'physical':
    rows = [r for r in rows if r.get('source_mode') in ['device_live','gateway_live','recorded_capture']
            and r.get('label_source') == 'site_operator_review' and r.get('training_approved') is True
            and len(r.get('reference','')) >= 8 and r.get('hardware_revision') and r.get('label') != 'insufficient_evidence']
    if not rows:
        raise SystemExit('No eligible reviewed physical data. Synthetic or automated labels cannot train a physical model.')
    for r in rows:
        n = int(hashlib.sha256(r['session_id'].encode()).hexdigest()[:8],16) % 10
        r['split'] = 'train' if n < 6 else 'validation' if n < 8 else 'test'
else:
    if any(r.get('source_mode') != 'synthetic_fixture' or r.get('label_source') != 'simulation_ground_truth' for r in rows):
        raise SystemExit('Synthetic training requires explicitly generated synthetic ground truth.')
rows = [r for r in rows if r.get('feature_status') == 'ready']
groups = {s:{r['session_id'] for r in rows if r['split']==s} for s in ['train','validation','test']}
assert all(groups.values()), 'Need independent train, validation and test sessions.'
assert not (groups['train']&groups['test'] or groups['train']&groups['validation'] or groups['test']&groups['validation'])
names = rows[0]['feature_names']
assert all(r['feature_names']==names and r['feature_version']=='mask-window-v1' for r in rows)
train = [r for r in rows if r['split']=='train']
validation = [r for r in rows if r['split']=='validation']
test = [r for r in rows if r['split']=='test']
assert len(train)>=20 and len(validation)>=20 and len(test)>=20, 'Insufficient eligible windows in held-out splits.'
X = lambda data: np.array([r['feature_vector'] for r in data],dtype=np.float32)
assert np.isfinite(X(rows)).all()
Y=lambda data:np.array([r['label']!='normal' for r in data])
normal_train=[r for r in train if r['label']=='normal']
normal_validation=[r for r in validation if r['label']=='normal']
assert len(normal_train)>=20 and len(normal_validation)>=20
def metrics(y,pred):
    tn,fp,fn,tp=confusion_matrix(y,pred,labels=[False,True]).ravel()
    return dict(tn=int(tn),fp=int(fp),fn=int(fn),tp=int(tp),precision=float(precision_score(y,pred,zero_division=0)),
                recall=float(recall_score(y,pred,zero_division=0)),f1=float(f1_score(y,pred,zero_division=0)),false_positive_window_rate=float(fp/max(1,tn+fp)))
started=time.perf_counter()
candidates=[]
iso=IsolationForest(n_estimators=64,max_samples=128,random_state=20261118,n_jobs=1,contamination='auto').fit(X(normal_train))
candidates.append(('isolation_forest',iso,lambda a:-iso.score_samples(a),float(np.quantile(-iso.score_samples(X(normal_validation)),.99))))
if len(set(Y(train).tolist()))>1:
    rf=RandomForestClassifier(n_estimators=64,max_depth=7,min_samples_leaf=2,class_weight='balanced',random_state=20261118,n_jobs=1).fit(X(train),Y(train))
    candidates.append(('random_forest_classifier',rf,lambda a:rf.predict_proba(a)[:,1],max(.5,float(np.quantile(rf.predict_proba(X(normal_validation))[:,1],.99))+1e-9)))
evaluation={}
for kind,candidate,predict,cutoff in candidates:
    val=predict(X(validation));scores_test=predict(X(test))
    evaluation[kind]={'threshold':cutoff,'validation':metrics(Y(validation),val>=cutoff),'test':metrics(Y(test),scores_test>=cutoff),
                     'roc_auc_test':float(roc_auc_score(Y(test),scores_test)) if len(set(Y(test).tolist()))>1 else None}
# Selection uses validation only; test scores never choose the model or threshold.
kind,model,predict,threshold=max(candidates,key=lambda c:evaluation[c[0]]['validation']['f1'])
scores=predict(X(test));truth=Y(test);predictions=scores>=threshold;elapsed=time.perf_counter()-started
baseline=metrics(truth,np.array([r.get('rule_warning',False) for r in test])) if args.scope=='synthetic' else None
manifest={'model_version':('synthetic' if args.scope=='synthetic' else 'reviewed-physical')+'-anomaly-forest-v1',
 'algorithm':'scikit-learn '+('RandomForestClassifier' if kind=='random_forest_classifier' else 'IsolationForest'),'model_kind':kind,
 'scope':args.scope,'feature_version':'mask-window-v1','feature_names':names,
 'threshold':threshold,'threshold_basis':'Validation normal 99th percentile; classifier minimum 0.5. Model selected by validation F1 only.','max_samples':int(getattr(model,'max_samples_',128)),
 'n_estimators':64,'seed':20261118,'training_data_sha256':hashlib.sha256('\n'.join(json.dumps(r,sort_keys=True) for r in train).encode()).hexdigest(),
 'validation_data_sha256':hashlib.sha256('\n'.join(json.dumps(r,sort_keys=True) for r in validation).encode()).hexdigest(),
 'training_windows':len(train),'validation_normal_windows':len(normal_validation),'test_windows':len(test),
 'session_counts':{s:len(v) for s,v in groups.items()},'sklearn_version':sklearn.__version__,'numpy_version':np.__version__,
 'python_version':platform.python_version(),'feature_reference_median':np.median(X(train),axis=0).tolist(),
 'feature_reference_low':np.quantile(X(train),.01,axis=0).tolist(),'feature_reference_high':np.quantile(X(train),.99,axis=0).tolist(),
 'interpretation':'An unusual-pattern score, not a fault probability or fire detector. Shadow evaluation only.'}
trees=[]
for estimator in model.estimators_:
    t=estimator.tree_
    trees.append([[int(t.children_left[i]),int(t.children_right[i]),int(t.feature[i]),float(t.threshold[i]),int(t.n_node_samples[i]),
                   float(t.value[i][0][1]/max(float(np.sum(t.value[i][0])),1e-12)) if kind=='random_forest_classifier' else 0] for i in range(t.node_count)])
export={**manifest,'trees':trees}
report={'manifest':manifest,'fit_seconds':elapsed,'dataset_file_sha256':hashlib.sha256(path.read_bytes()).hexdigest(),'final_test_seed':20261123 if args.scope=='synthetic' else None,'model_test':metrics(truth,predictions),'rules_current_warning_test':baseline,
 'rules_12_packet_warning_test':metrics(truth,np.array([r.get('rule_window_warning',False) for r in test])) if args.scope=='synthetic' else None,'candidate_evaluations':evaluation,
 'roc_auc':float(roc_auc_score(truth,scores)) if len(set(truth.tolist()))>1 else None,
 'denominator':'Scorable held-out 12-packet windows; positive means an injected/reviewed change is present. Compare against rules_12_packet_warning_test for the same window target.',
 'not_measured':['Physical accuracy on factory hardware','False warnings per physical device-hour','Fire detection or rescue performance'],
 'per_injection':{kind:{'windows':sum(r.get('injected_kind')==kind and r['label']!='normal' for r in test),
                      'flagged':sum(bool(predictions[i]) for i,r in enumerate(test) if r.get('injected_kind')==kind and r['label']!='normal')}
                  for kind in sorted({r.get('injected_kind') for r in test if r.get('injected_kind')})}}
out.mkdir(parents=True,exist_ok=True)
(out/'anomaly-model.json').write_text(json.dumps(export,separators=(',',':'))+'\n')
(out/'evaluation.json').write_text(json.dumps(report,indent=2)+'\n')
indices=np.linspace(0,len(test)-1,120,dtype=int)
(out/'parity-probes.json').write_text(json.dumps([{'vector':test[i]['feature_vector'],'score':float(scores[i])} for i in indices],separators=(',',':'))+'\n')
print(json.dumps({'scope':args.scope,'fit_seconds':elapsed,'test':report['model_test'],'rules':baseline,'roc_auc':report['roc_auc'],'output':str(out)},indent=2))
