import { getScenario, replay } from "./replay.mjs";
import { responseBrief, responseSteps } from "./response.mjs";

type IncidentRow = { id:string; scenario:string; opened_at:string; evidence:string };
type ActionRow = { incident_id:string; action:string; occurred_at:string };
const idPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;

export function validIncidentId(value: unknown): value is string {
  return typeof value === "string" && idPattern.test(value);
}

function project(row: IncidentRow, actions: ActionRow[]) {
  const audit = [{action:"open",label:"Simulated SOS opened",occurredAt:row.opened_at}];
  for (const step of responseSteps) {
    const saved = actions.find(action => action.action === step.id);
    if (saved) audit.push({action:step.id,label:step.status,occurredAt:saved.occurred_at});
  }
  const next = responseSteps[audit.length - 1] ?? null;
  return {
    id:row.id, scenario:row.scenario, openedAt:row.opened_at,
    status:audit.length === 1 ? "SOS open" : audit[audit.length-1].label, audit, next,
    evidence:JSON.parse(row.evidence) as ReturnType<typeof responseBrief>, source:"synthetic_fixture",
  };
}

export async function listIncidents(db: D1Database, owner: string) {
  const rows = await db.prepare("select id,scenario,opened_at,evidence from shenzhen_incidents where owner=? order by opened_at desc, id desc limit 20").bind(owner).all<IncidentRow>();
  const ids=rows.results.map(row => row.id);
  if (!ids.length) return [];
  const placeholders=ids.map(()=>"?").join(",");
  const actions=await db.prepare("select incident_id,action,occurred_at from shenzhen_actions where incident_id in ("+placeholders+")").bind(...ids).all<ActionRow>();
  return rows.results.map(row=>project(row,actions.results.filter(action=>action.incident_id===row.id)));
}

async function readIncident(db: D1Database, owner: string, id: string) {
  const row=await db.prepare("select id,scenario,opened_at,evidence from shenzhen_incidents where id=? and owner=?").bind(id,owner).first<IncidentRow>();
  if(!row) return null;
  const actions=await db.prepare("select incident_id,action,occurred_at from shenzhen_actions where incident_id=?").bind(id).all<ActionRow>();
  return project(row,actions.results);
}

export async function saveIncident(db: D1Database, owner: string, id: string, action: string, scenarioId?: string) {
  const now=new Date().toISOString();
  if(action==="open"){
    const scenario=getScenario(scenarioId);
    if(!scenario) return {status:400,error:"unknown_scenario"};
    const frame=replay(scenario,scenario.sos,"ai");
    if(!frame) return {status:400,error:"no_incident_evidence"};
    const evidence=JSON.stringify(responseBrief(frame));
    await db.prepare(`insert into shenzhen_incidents(id,owner,scenario,opened_at,evidence)
      values(?,?,?,?,?) on conflict(id) do nothing`).bind(id,owner,scenario.id,now,evidence).run();
    const incident=await readIncident(db,owner,id);
    if(!incident || incident.scenario!==scenarioId) return {status:409,error:"incident_conflict"};
    return {status:200,incident};
  }
  const step=responseSteps.findIndex(s=>s.id===action);
  if(step===-1) return {status:400,error:"unknown_action"};
  // The prerequisite check and insertion share a statement so parallel requests
  // cannot advance an incident twice or skip an earlier step.
  await db.prepare(`insert into shenzhen_actions(incident_id,action,occurred_at)
    select i.id,?,? from shenzhen_incidents i where i.id=? and i.owner=?
    and (? = '' or exists (select 1 from shenzhen_actions a where a.incident_id=i.id and a.action=?))
    on conflict(incident_id,action) do nothing`).bind(action,now,id,owner,responseSteps[step-1]?.id??"",responseSteps[step-1]?.id??"").run();
  const incident=await readIncident(db,owner,id);
  if(!incident) return {status:404,error:"incident_not_found"};
  if(!incident.audit.some(entry=>entry.action===action)) return {status:409,error:"previous_step_required"};
  return {status:200,incident};
}
