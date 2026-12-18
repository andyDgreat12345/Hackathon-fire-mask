export function databaseClient(projectUrl, serviceKey, fetcher=fetch) {
  const headers={apikey:serviceKey,'content-type':'application/json'};
  if (!serviceKey.startsWith('sb_secret_')) headers.authorization='Bearer '+serviceKey;
  return async (name,payload={})=>{
    if (!/^fm_(v2|pipeline)_[a-z_]+$/.test(name)) throw new Error('invalid_rpc');
    const response=await fetcher(projectUrl+'/rest/v1/rpc/'+name,{
      method:'POST',headers,body:JSON.stringify(payload),redirect:'error',signal:AbortSignal.timeout(7000),
    });
    if (!response.ok) throw new Error('database_'+name+'_http_'+response.status);
    return response.json();
  };
}
