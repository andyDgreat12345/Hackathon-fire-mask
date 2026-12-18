"""One fixed model, split/calibration before fit; OSM count labels are unverified."""
from pathlib import Path
import hashlib,json,math,datetime,platform
import numpy as np
import sklearn
from sklearn.ensemble import RandomForestRegressor
import argparse
ROOT=Path(__file__).resolve().parents[2]
parser=argparse.ArgumentParser(description=__doc__)
parser.add_argument('--evidence',type=Path,default=ROOT/'tools/operations/fixtures/building-height-evidence.json')
parser.add_argument('--footprints',type=Path,default=ROOT/'public/shenzhen/futian-footprints.geojson')
parser.add_argument('--output',type=Path,required=True,help='New output directory; frozen source evidence is never overwritten')
a=parser.parse_args();B=a.output
if B.exists() and any(B.iterdir()):raise RuntimeError('Output directory must be new or empty')
B.mkdir(parents=True,exist_ok=True)
source=a.evidence;evidence=json.loads(source.read_text());footprint=a.footprints;geo=json.loads(footprint.read_text())
FEATURES=['gba_height_m','area_m2','perimeter_m','compactness']
SPEC={'seed':42,'fit_fraction':.6,'calibration_fraction':.2,'heldout_fraction':.2,'alpha':.1,'method':'RandomForestRegressor','parameters':{'n_estimators':128,'max_depth':6,'min_samples_leaf':3,'max_features':1.0,'random_state':42,'n_jobs':1},'model_selection':'Single fixed specification declared before scoring; no hyperparameter search','criterion':'At least90% of held-out community source-count labels inside interval; width/availability reported separately','baseline':'Raw GBA height /3.2, independently calibrated on the same calibration split','deployment_guard':'Unknown for any missing/nonfinite feature or any feature outside fit min/max; no narrowing from reported counts','target':'OSM building:levels positive integer storey count, not an independently verified actual floor label'}
def digest(value):return hashlib.sha256(json.dumps(value,sort_keys=True,separators=(',',':')).encode()).hexdigest()
def ring_metrics(ring):
 coords=[((p[0]-114.06)*111320*math.cos(math.radians(22.54)),(p[1]-22.54)*111320) for p in ring]
 if coords[0]!=coords[-1]:coords.append(coords[0])
 area=abs(sum(a[0]*z[1]-z[0]*a[1] for a,z in zip(coords,coords[1:])))/2
 perimeter=sum(math.hypot(a[0]-z[0],a[1]-z[1]) for a,z in zip(coords,coords[1:]))
 return area,perimeter
all_rows=[]
for f in geo['features']:
 p=f['properties'];key=p['source']+str(p['id'])+p['region'];r=evidence['records'][key];height=r['height_m']
 a,per=ring_metrics(f['geometry']['coordinates'][0])
 for hole in f['geometry']['coordinates'][1:]:ha,hp=ring_metrics(hole);a-=ha;per+=hp
 if not(height and a>0 and per>0):continue
 all_rows.append({'key':key,'features':[height,a,per,4*math.pi*a/(per*per)],'source_count':r['source_reported_floor_count']})
rows=sorted([r for r in all_rows if r['source_count'] is not None],key=lambda r:r['key'])
assert len(rows)==193,len(rows)
permutation=np.random.default_rng(SPEC['seed']).permutation(len(rows)).tolist();nf=int(.6*len(rows));nc=(len(rows)-nf)//2
parts={'fit':permutation[:nf],'calibration':permutation[nf:nf+nc],'heldout':permutation[nf+nc:]}
audit={'created_at':datetime.datetime.now(datetime.UTC).isoformat(),'specification':SPEC,'feature_order':FEATURES,'dataset_sha256':digest(rows),'footprint_sha256':hashlib.file_digest(footprint.open('rb'),'sha256').hexdigest(),'split_sizes':{k:len(v) for k,v in parts.items()},'split_keys':{k:[rows[i]['key'] for i in idx] for k,idx in parts.items()},'label_status':'Unverified community-reported counts; same-area random split; spatial and external-building generalization untested','features_exclude':['IDs','coordinates','geolocation','source_count','building:levels','source-reported heights','name','start_date'],'rows':rows}
# Audit is saved BEFORE any model fit or held-out prediction.
(B/'floor-count-split-audit.json').write_text(json.dumps(audit,ensure_ascii=False,indent=2)+'\n')
X=np.asarray([r['features'] for r in rows],dtype=np.float64);y=np.asarray([r['source_count'] for r in rows],dtype=np.float64)
fit=np.asarray(parts['fit']);cal=np.asarray(parts['calibration']);test=np.asarray(parts['heldout'])
model=RandomForestRegressor(**SPEC['parameters']);model.fit(X[fit],y[fit]);minimum=X[fit].min(axis=0);maximum=X[fit].max(axis=0)
def qhat(residuals):
 n=len(residuals);rank=math.ceil((n+1)*(1-SPEC['alpha']));assert rank<=n
 return float(np.sort(residuals)[rank-1])
qrf=qhat(np.abs(y[cal]-model.predict(X[cal])));qbase=qhat(np.abs(y[cal]-X[cal,0]/3.2))
# One held-out scoring pass after parameters, split and calibration have been fixed.
rf=model.predict(X[test]);base=X[test,0]/3.2
admissible=((X[test]>=minimum)&(X[test]<=maximum)).all(axis=1)
def interval(pred,q):return max(1,math.ceil(pred-q)),max(1,math.floor(pred+q))
def metrics(pred,q,selected=None):
 mask=np.ones(len(test),dtype=bool) if selected is None else np.asarray(selected,dtype=bool)
 ids=np.flatnonzero(mask)
 if not len(ids):return {'n':0}
 points=pred[ids];truth=y[test][ids];errors=points-truth;bands=[interval(float(p),q) for p in points];covered=[lo<=int(t)<=hi for (lo,hi),t in zip(bands,truth)]
 return {'n':len(ids),'mae_floors':float(np.mean(np.abs(errors))),'rmse_floors':float(np.sqrt(np.mean(errors**2))),'bias_floors':float(np.mean(errors)),'rounded_exact_fraction':float(np.mean(np.floor(points+.5)==truth)),'rounded_within_2_fraction':float(np.mean(np.abs(np.floor(points+.5)-truth)<=2)),'covered_n':sum(covered),'interval_coverage':sum(covered)/len(ids),'coverage_criterion_met':sum(covered)/len(ids)>=.9,'mean_candidate_count':sum(hi-lo+1 for lo,hi in bands)/len(bands),'max_candidate_count':max(hi-lo+1 for lo,hi in bands),'calibration_radius_floors':q}
def guarded(pred,q):
 m=metrics(pred,q,admissible);m.update({'heldout_total':len(test),'emitted':int(admissible.sum()),'unknown':int((~admissible).sum()),'coverage_all_including_unknown':m.get('covered_n',0)/len(test),'coverage_interpretation':'Filtering by fit feature bounds can change conditional coverage; no conditional guarantee is asserted'})
 return m
predictions=[]
for j,i in enumerate(test.tolist()):
 r=rows[i];predictions.append({'key':r['key'],'source_count':r['source_count'],'features':r['features'],'feature_admissible':bool(admissible[j]),'random_forest_prediction':float(rf[j]),'random_forest_interval':list(interval(float(rf[j]),qrf)),'height_baseline_prediction':float(base[j]),'height_baseline_interval':list(interval(float(base[j]),qbase))})
result={'created_at':datetime.datetime.now(datetime.UTC).isoformat(),'scope':'One same-area held-out comparison against unverified OSM storey-count tags; no independent physical truth','specification':SPEC,'dataset_sha256':audit['dataset_sha256'],'split_sizes':audit['split_sizes'],'random_forest':{'all_heldout':metrics(rf,qrf),'guarded_heldout':guarded(rf,qrf),'source_highrise_count_ge_30':metrics(rf,qrf,y[test]>=30),'gba_height_ge_100m':metrics(rf,qrf,X[test,0]>=100)},'height_div_3_2_baseline':{'all_heldout':metrics(base,qbase),'guarded_heldout':guarded(base,qbase),'source_highrise_count_ge_30':metrics(base,qbase,y[test]>=30),'gba_height_ge_100m':metrics(base,qbase,X[test,0]>=100)},'worst_random_forest_cases':sorted(predictions,key=lambda p:abs(p['random_forest_prediction']-p['source_count']),reverse=True)[:8],'heldout_predictions':predictions,'limitations':['Labels are community tags and can be wrong or refer to a podium rather than tower','A random split within one small area does not establish spatial generalization','Nominal conformal coverage assumes exchangeability and is not per-building confidence','Raw GBA source heights substantially understate several documented highrises','Reported floor counts are never used to shrink model intervals','Storey counts do not determine actual numbered floor labels or per-floor elevations','No physical rescue, fire, person tracking or safe evacuation performance is validated']}
(B/'floor-count-evaluation.json').write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n')
trees=[]
for estimator in model.estimators_:
 t=estimator.tree_;trees.append([[int(t.children_left[i]),int(t.children_right[i]),int(t.feature[i]),float(t.threshold[i]),float(t.value[i][0][0])] for i in range(t.node_count)])
export={'version':'firemask-storey-rf-v1','feature_order':FEATURES,'feature_spec':{'gba_height_m':'Raw published GBA maximum footprint-pixel ML estimate, metres','area_m2':'Polygon outer area minus holes in local equirectangular metres','perimeter_m':'Sum of outer and hole perimeters in metres','compactness':'4*pi*area_m2/perimeter_m^2','projection':{'origin_lon':114.06,'origin_lat':22.54,'metres_per_degree_lat':111320,'metres_per_degree_lon':111320*math.cos(math.radians(22.54))}},'input_precision':'IEEE float32 before tree comparisons, matching sklearn; compare <= threshold','tree_node_fields':['left_child','right_child','feature_index','threshold','leaf_value'],'leaf_child':-1,'trees':trees,'feature_fit_min':minimum.tolist(),'feature_fit_max':maximum.tolist(),'calibration':{'method':'Split conformal absolute residual, upper finite-sample quantile','alpha':.1,'calibration_n':len(cal),'radius_floors':qrf,'integer_interval':'[max(1,ceil(mean_prediction-radius)),max(1,floor(mean_prediction+radius))]'},'specification':SPEC,'source':{'label':'OpenStreetMap building:levels, unverified community-reported above-ground storeys','label_license':'ODbL 1.0, OpenStreetMap contributors','height':'GlobalBuildingAtlas GBA.LoD1, revision9da24b3a8dce436a7420d5c3589de718d7ba14d6','height_license':'CC BY-NC 4.0; existing footprint ODbL obligations retained','height_imagery_period':'Primarily2019, supplemented2018','height_source_expected_sha256':'339ea68478ae6e743fae3e29dd8326e9e516121123a1610d88fe593d002d1065','height_full_source_integrity_confirmed':evidence['acquisition_complete'],'training_dataset_sha256':audit['dataset_sha256'],'footprint_sha256':audit['footprint_sha256']},'validation':{'heldout_evaluated_once_without_tuning':True,'evaluation_file':'floor-count-evaluation.json','all_heldout':result['random_forest']['all_heldout'],'guarded_heldout':result['random_forest']['guarded_heldout']},'intended_use':'Advisory research estimate only; Unknown on missing features/extrapolation; never a certified floor label or rescue instruction','runtime_versions':{'python':platform.python_version(),'numpy':np.__version__,'scikit_learn':sklearn.__version__}}
(B/'floor-count-model.json').write_text(json.dumps(export,separators=(',',':'))+'\n')
# Check an independent plain-tree evaluator against sklearn for every available row.
def portable(vec):
 v=np.asarray(vec,dtype=np.float32);out=[]
 for nodes in trees:
  node=0
  while nodes[node][0]!=-1:
   left,right,f,threshold,value=nodes[node];node=left if float(v[f])<=threshold else right
  out.append(nodes[node][4])
 return sum(out)/len(out)
allX=np.asarray([r['features'] for r in all_rows]);expected=model.predict(allX);actual=np.asarray([portable(r['features']) for r in all_rows]);error=float(np.max(np.abs(expected-actual)));assert error<1e-10,error
(B/'floor-count-portable-parity.json').write_text(json.dumps({'n':len(all_rows),'max_absolute_error':error,'status':'passed'},indent=2)+'\n')
print(json.dumps({'split_sizes':audit['split_sizes'],'rf':result['random_forest'],'baseline':result['height_div_3_2_baseline'],'portable_parity_n':len(all_rows),'portable_parity_max_error':error},indent=2))
