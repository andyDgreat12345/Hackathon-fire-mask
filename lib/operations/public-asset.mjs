export function publicAsset(path){
 const base=typeof document==='undefined'?null:document.querySelector('meta[name="firemask-judge-base"]')?.getAttribute('content');
 return base?base.replace(/\/$/,'')+path:path;
}
