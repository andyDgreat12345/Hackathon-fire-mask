import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {matchVenueRoom,planReading,sheet,halls} from '../../lib/operations/venue-plan.mjs';
import {planContainment} from '../../lib/operations/plan-containment.mjs';
import context from '../../lib/operations/data/szcec-plan-context.json' with {type:'json'};

import {venueReferences} from '../../lib/operations/venue-reference.mjs';

for(const {name,x,y,radius,state,ids} of venueReferences)test('Independent published-sheet check: '+name,()=>{
 const result=matchVenueRoom(planReading(x,y,radius));
 assert.deepEqual({state:result.state,ids:result.ids},{state,ids});
});
test('A tangency or untraced edge is a candidate only; widening cannot create false certainty',()=>{
 const [left,top]=halls[2].loop[0];
 assert.equal(matchVenueRoom(planReading(left+20,top+100,20)).state,'possible');
 assert.deepEqual(matchVenueRoom(planReading(left-5,top+100,6)).ids,[5]);
 assert.equal(matchVenueRoom(planReading(left+20,top+100,19)).state,'identified');
 assert.equal(matchVenueRoom(planReading(1554,1265,400)).state,'possible');
});
test('Venue, floor, sheet-revision and valid indoor XY are required independently of the displayed map',()=>{
 for(const patch of [{venue:'another venue'},{floor:'2F'},{floor:null},{sheet:'other-sheet'},{x:null},{y:NaN},{radius:-1},{x:sheet.width+10}]){
  assert.deepEqual(matchVenueRoom({...planReading(1554,1265),...patch}).ids,[]);
 }
});
test('Published image revision and public footprint agree with the build inputs',()=>{
 const image=readFileSync(new URL('../../public/models/szcec-1f/plan.webp',import.meta.url));
 assert.equal(createHash('sha256').update(image).digest('hex'),context.imageSha256);
 assert.equal(context.sourceSha256,sheet.sha256);
 assert.equal(context.registration.fieldValidated,false);assert.ok(context.nearby.length>0);
 for(const h of halls)for(const [x,y] of h.loop)assert.equal(planContainment([context.venue],x,y).inside,true);
});

test('An undisclosed X offset can put a Hall 3 source reading confidently in Hall 4',()=>{
 const {x,y,radius}=venueReferences[0];
 assert.deepEqual(matchVenueRoom(planReading(x,y,radius)).ids,[3]);
 const corrupted=matchVenueRoom(planReading(x+355,y,radius));
 assert.equal(corrupted.state,'identified');assert.deepEqual(corrupted.ids,[4]);
});
