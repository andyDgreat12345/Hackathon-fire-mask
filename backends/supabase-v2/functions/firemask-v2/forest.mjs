const averagePath=n=>n<=1?0:n===2?1:2*(Math.log(n-1)+0.5772156649015329)-2*(n-1)/n;
export function forestScore(model,values){
  if(values.length!==model.feature_names.length||!values.every(Number.isFinite))throw new Error('invalid_features');
  const vector=values.map(Math.fround);let total=0;
  for(const tree of model.trees){
    let i=0,depth=0;
    while(tree[i][0]!==-1){
      const [left,right,feature,threshold]=tree[i];i=vector[feature]<=threshold?left:right;
      if(++depth>64)throw new Error('invalid_tree');
    }
    total+=model.model_kind==='random_forest_classifier'?tree[i][5]:depth+averagePath(tree[i][4]);
  }
  if(model.model_kind==='random_forest_classifier')return total/model.trees.length;
  return 2**(-total/(model.trees.length*averagePath(model.max_samples)));
}
