// Facilitator-authored facts, locked before analysis is scored.
// The expected action can be unknown even when the simulator knows the true floor.
export const drillQuestion = "Which action is supported by the evidence?";
export const drillCases = [
  {
    id:"exit-without-mask", truthFloor:"3", title:"Mask stayed in the unit",
    raw:"SIM-3A stationary in unit. Assembly-point roster, +70 s: Household 3A confirmed present.",
    choices:["Confirm out","Request location review","Assume still inside"], expected:"Confirm out",
  },
  {
    id:"sos-no-fix", truthFloor:"8", title:"SOS during location loss",
    raw:"SIM-7A manual SOS, +45 s. Last coordinate update +20 s. Current fix unavailable. Panel point is on floor 7.",
    choices:["Review SOS; current floor unknown","Assign wearer to floor 7","Close the SOS"], expected:"Review SOS; current floor unknown",
  },
  {
    id:"moving-no-exit", truthFloor:"3", title:"Movement in a stairwell",
    raw:"SIM-5B motion samples match the carry-like pattern. Stairwell observation. No exit check-in on record.",
    choices:["Keep household unaccounted for","Confirm out","Confirm trapped"], expected:"Keep household unaccounted for",
  },
  {
    id:"other-tower", truthFloor:null, title:"Two calls, two towers",
    raw:"Panel P-201, Tower B. Case CALL-119-02, Tower A. The event times are 45 seconds apart.",
    choices:["Keep cases separate","Link to Tower B","Mark both resolved"], expected:"Keep cases separate",
  },
  {
    id:"contact-confirmed", truthFloor:"8", title:"Responder confirms contact",
    raw:"+130 s: Responder reports in-person contact with Household 7A and requests assistance. Mask is offline.",
    choices:["Record confirmed assistance needed","Confirm evacuated","Wait for the mask to move"], expected:"Record confirmed assistance needed",
  },
  {
    id:"motion-without-proof", truthFloor:"9", title:"Unclear mask movement",
    raw:"SIM-8B motion has inconsistent cadence. No manual SOS or exit report. Last position is 40 seconds old.",
    choices:["Keep household unaccounted for","Confirm trapped","Confirm out"], expected:"Keep household unaccounted for",
  },
];

// Known floors were assigned in the scenario plan independently of the estimator.
export const scoringStops = [
  {id:"lower-unit", height:8, spread:1, truth:"3"},
  {id:"north-stair", height:23.4, spread:2, truth:"8"},
  {id:"south-stair", height:8.4, spread:1.2, truth:"3"},
  {id:"ambiguous-height", height:26, spread:3.6, truth:"9"},
  {id:"basement", height:-3.5, spread:1, truth:"B1"},
  {id:"fix-lost", height:null, spread:null, truth:"8"},
];
