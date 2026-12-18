import assert from "node:assert/strict";
import { test } from "node:test";
import { assistedEvidence, evacuationAt, floorRange, summarizeFloorRanges } from "../../lib/shenzhen/evacuation.mjs";
import { drillCases, scoringStops } from "../../lib/shenzhen/drill-cases.mjs";

test("movement, a mask left inside, and GPS loss never confirm occupant status", () => {
  const at = (time, id) => evacuationAt(time).roster.find(row => row.id === id);
  assert.equal(at(45,"5B").activity,"Carry-like motion");
  assert.equal(at(45,"5B").status,"Unaccounted for");
  assert.equal(at(70,"3A").status,"Confirmed out");
  assert.equal(at(70,"3A").position.zone,"Unit");
  assert.equal(at(100,"7A").activity,"Signal lost");
  assert.equal(at(100,"7A").status,"Help requested");
  assert.equal(at(100,"7A").current,null);
  assert.ok(at(100,"7A").position.floors.includes("8"));
  assert.equal(at(130,"7A").status,"Confirmed assistance needed");
  assert.equal(at(130,"9C").status,"Unaccounted for");
  assert.equal(evacuationAt(100).dispatch.id,"CALL-119-01");
  assert.match(assistedEvidence("sos-no-fix"),/Current floor unknown/);
  assert.equal(evacuationAt(100).sources.find(row=>row.id==="CALL-119-02").scope,"Separate tower");
});

test("floor scoring retains missing stops in the denominator and reports width", () => {
  const candidates = scoringStops.map(row=>({...row,floors:floorRange(row.height,row.spread)}));
  const score = summarizeFloorRanges(candidates);
  assert.equal(score.total,6);
  assert.equal(score.covered,5);
  assert.equal(score.unknown,1);
  assert.ok(score.meanWidth>1);
  assert.deepEqual(floorRange(-3.5,1),["B1"]);
  assert.deepEqual(floorRange(null,null),[]);
  const noFix = drillCases.find(row=>row.id==="sos-no-fix");
  assert.equal(noFix.truthFloor,"8");
  assert.equal(noFix.expected,"Review SOS; current floor unknown");
  assert.ok(drillCases.every(row=>row.choices.includes(row.expected)));
});
