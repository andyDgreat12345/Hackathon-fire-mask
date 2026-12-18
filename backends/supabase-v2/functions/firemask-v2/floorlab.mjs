import model from './floor-model.json' with {type:'json'};

const median = values => {
  const sorted = values.filter(Number.isFinite).sort((a,b) => a-b);
  const i = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[i] : (sorted[i-1] + sorted[i]) / 2;
};

// Same seven causal features, window sizes, and numerical tree splits as Floor Lab.
export function modelHeight(features) {
  let result = model.base;
  for (const tree of model.trees) {
    let node = tree[0];
    while (Array.isArray(node)) {
      const [feature, threshold, missingLeft, left, right] = node;
      const value = features[feature];
      node = tree[(Number.isFinite(value) ? value <= threshold : missingLeft) ? left : right];
    }
    result += node;
  }
  return result;
}

function window(frames, n) {
  return frames.slice(-n).map(f => f.fix && Math.abs(f.at - f.fix.at) <= 2 ? f.fix.height : NaN);
}

export function estimateFloors(frames, profile, method) {
  const current = frames.at(-1);
  if (!current?.fix) return {state:'unknown', floors:[], height:null, width:null, reason:'GPS fix unavailable'};
  if (Math.abs(current.at - current.fix.at) > 2) return {state:'unknown', floors:[], height:null, width:null, reason:'GPS fix too old'};
  if (!profile) return {state:'unknown', floors:[], height:null, width:null, reason:'Building ambiguous'};
  const history = frames.slice(-12);
  const gap = history.findLastIndex((row, i) => i > 0 && row.at - history[i-1].at > 3);
  const segment = history.slice(Math.max(0,gap));
  const last11 = window(segment,11);
  const m5 = median(last11.slice(-5));
  const m11 = median(last11);
  const previous = window(segment.slice(0,-1),5);
  const valid = last11.filter(Number.isFinite);
  const quality = Math.max(.3,current.fix.vertical);
  const height = method === 'ai' ?
    modelHeight([current.fix.height,m5,m11, valid.length >= 2 ? median(valid.map(x => Math.abs(x-m11))) : NaN,
      m5-median(previous),quality,valid.length/last11.length]) : m5;
  const width = Math.max(model.minimum_width,quality*(method === 'ai' ? model.ai_multiplier : model.median_multiplier));
  const floors = profile.floors.filter((floor,i,all) => {
    const prev = all[i-1]?.height ?? (2*floor.height - all[i+1].height);
    const next = all[i+1]?.height ?? (2*floor.height - all[i-1].height);
    return height+width+.2 >= (prev+floor.height)/2 && height-width-.2 <= (floor.height+next)/2;
  }).map(f => f.label);
  const state = floors.length === 1 ? 'single' : floors.length > 1 && floors.length <= 3 ? 'range' : 'unknown';
  return {state, floors:state==='unknown'?[]:floors, height, width,
    reason:state==='unknown' ? (floors.length ? 'More than three possible floors' : 'Outside the floor profile') : null};
}
