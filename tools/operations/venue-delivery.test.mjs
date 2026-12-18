import test from 'node:test';
import assert from 'node:assert/strict';
import {postVenueRequest} from '../../app/venue-console/send-batch.mjs';

test('a dropped acknowledgement retries the exact same sender sequence and body',async()=>{
 const batch={run_id:'test-run',sequence:23,packets:[{mask_id:'FM-01'}]};
 const bytes=[],delays=[];
 const receipt=await postVenueRequest(batch,{wait:async ms=>delays.push(ms),
  fetcher:async(path,request)=>{
   assert.equal(path,'/api/venue/console');
   bytes.push(request.body);
   if(bytes.length===1)throw new Error('Connection reset');
   return Response.json({status:'duplicate',sequence:23,accepted:5});
  }});
 assert.equal(receipt.status,'duplicate');
 assert.deepEqual(delays,[1000]);
 assert.deepEqual(bytes,[JSON.stringify(batch),JSON.stringify(batch)]);
});

test('a second sender conflict is actionable and is never automatically retried',async()=>{
 let calls=0;
 const receipt=await postVenueRequest({sequence:1},{wait:async()=>assert.fail('retried conflict'),
  fetcher:async()=>{calls++;return Response.json({error:'sender_active'},{status:409});}});
 assert.equal(calls,1);
 assert.equal(receipt.error,'sender_active');
});

test('sender cancellation prevents the next retry',async()=>{
 const controller=new AbortController();
 let calls=0;
 await assert.rejects(postVenueRequest({sequence:1},{signal:controller.signal,
  fetcher:async()=>{calls++;return Response.json({error:'unavailable'},{status:503});},
  wait:async()=>controller.abort()}),{name:'AbortError'});
 assert.equal(calls,1);
});
