/**
 * @param {unknown} payload
 * @param {{fetcher?:typeof fetch,signal?:AbortSignal,wait?:(delay:number)=>Promise<unknown>}} [options]
 */
export async function postVenueRequest(payload,{fetcher=fetch,signal,wait=delay=>new Promise(resolve=>setTimeout(resolve,delay))}={}){
 const body=JSON.stringify(payload);
 for(let attempt=0;attempt<3;attempt++){
  signal?.throwIfAborted();
  try{
   const deadline=AbortSignal.timeout(10000);
   const response=await fetcher('/api/venue/console',{method:'POST',headers:{'content-type':'application/json'},
    body,signal:signal?AbortSignal.any([signal,deadline]):deadline});
   const result=await response.json();
   if(response.ok)return result;
   if(response.status<500)return {error:result.error??'request_rejected'};
  }catch(error){if(signal?.aborted)throw error;}
  if(attempt<2)await wait((attempt+1)*1000);
 }
 return {error:'connection_unavailable'};
}
