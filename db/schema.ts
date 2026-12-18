import { sql } from "drizzle-orm";
import {
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

// One assigned device for the private pilot: DEV-3DP-01 in a fictional
// Demo Building / Demo Room. No real location or occupant data is stored.
// The per-device HMAC secret is NOT stored here: it is provisioned by root as
// the FIREMASK_DEVICE_SECRET runtime environment value, so no secret ever
// reaches this repository, a migration or a committed database file.
export const devices = sqliteTable("devices", {
  deviceId: text("device_id").primaryKey(),
  label: text("label").notNull(),
  building: text("building").notNull(),
  room: text("room").notNull(),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
});

// Every accepted wire frame, preserving the exact raw token and truthful
// host receipt time. device_time_text stays null because the firmware sends
// no timestamp. Values are raw wire integers, explicitly not calibrated ppb
// and not a validity or safety signal.
export const events = sqliteTable(
  "events",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    deviceId: text("device_id").notNull(),
    streamId: text("stream_id").notNull(),
    seq: integer("seq").notNull(),
    eventId: text("event_id").notNull(),
    sourceMode: text("source_mode").notNull(),
    rawSample: text("raw_sample").notNull(),
    wireValue: integer("wire_value").notNull(),
    // Always 1 for the current firmware: raw ENS160 TVOC has no validity,
    // status, timestamp, identity or signature from the device.
    valueUnverified: integer("value_unverified").notNull().default(1),
    deviceTimeText: text("device_time_text"),
    // Truthful host claim from the gateway, kept for display and audit. It is
    // untrusted input; LIVE requires both this original time and server receipt.
    hostReceivedAt: text("host_received_at").notNull(),
    // Trusted server receipt instant. LIVE also checks original host age so
    // a newly uploaded old backlog never appears fresh.
    serverReceivedAt: text("server_received_at").notNull(),
    signatureVerified: integer("signature_verified").notNull().default(1),
  },
  (table) => [
    uniqueIndex("events_stream_seq_unique").on(
      table.deviceId,
      table.streamId,
      table.seq,
    ),
    index("events_device_received_idx").on(
      table.deviceId,
      table.hostReceivedAt,
    ),
    index("events_device_source_idx").on(table.deviceId, table.sourceMode),
  ],
);

// Direct reports are signed by the Wi-Fi firmware. A connection heartbeat
// remains useful when the sensor is missing or warming up, so absence is
// stored as NULL rather than an invented zero. Even a normal sensor report
// remains unverified prototype data.
export const deviceReports = sqliteTable(
  "device_reports",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    deviceId: text("device_id").notNull(),
    streamId: text("stream_id").notNull(),
    seq: integer("seq").notNull(),
    sourceMode: text("source_mode").notNull(),
    rawSample: text("raw_sample"),
    wireValue: integer("wire_value"),
    valueUnverified: integer("value_unverified").notNull().default(1),
    sensorState: text("sensor_state").notNull(),
    sensorStatus: integer("sensor_status"),
    sensorPartId: integer("sensor_part_id"),
    firmwareVersion: text("firmware_version").notNull(),
    hostReceivedAt: text("host_received_at").notNull(),
    serverReceivedAt: text("server_received_at").notNull(),
    uptimeMs: integer("uptime_ms").notNull(),
    droppedReports: integer("dropped_reports").notNull(),
    // Exact canonical fields support an acknowledgement only for the same
    // report already committed. This is signed content, never a secret.
    signedPayload: text("signed_payload").notNull(),
    signatureVerified: integer("signature_verified").notNull().default(1),
  },
  (table) => [
    uniqueIndex("device_reports_stream_seq_unique").on(table.deviceId, table.streamId, table.seq),
    index("device_reports_device_received_idx").on(table.deviceId, table.serverReceivedAt),
  ],
);

// Replay checkpoint per device stream. Used to reject a replayed frame even
// after a restart and under concurrent submissions.
export const replayCheckpoints = sqliteTable(
  "replay_checkpoints",
  {
    deviceId: text("device_id").notNull(),
    streamId: text("stream_id").notNull(),
    lastSeq: integer("last_seq").notNull().default(0),
    lastEventId: text("last_event_id"),
    sourceMode: text("source_mode").notNull(),
    updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [
    primaryKey({ columns: [table.deviceId, table.streamId] }),
  ],
);

// Explicit accepted/duplicate/rejected counters per stream.
export const ingestStats = sqliteTable(
  "ingest_stats",
  {
    deviceId: text("device_id").notNull(),
    streamId: text("stream_id").notNull(),
    accepted: integer("accepted").notNull().default(0),
    duplicates: integer("duplicates").notNull().default(0),
    rejected: integer("rejected").notNull().default(0),
    lastRejectedReason: text("last_rejected_reason"),
    updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [
    primaryKey({ columns: [table.deviceId, table.streamId] }),
  ],
);

// Private training records. No physical telemetry or dispatch destinations.
export const shenzhenIncidents = sqliteTable("shenzhen_incidents", {
  id: text("id").primaryKey(),
  owner: text("owner").notNull(),
  scenario: text("scenario").notNull(),
  openedAt: text("opened_at").notNull(),
  evidence: text("evidence").notNull(),
}, t => [index("shenzhen_incidents_owner_opened_idx").on(t.owner,t.openedAt)]);

export const shenzhenActions = sqliteTable("shenzhen_actions", {
  incidentId: text("incident_id").notNull().references(() => shenzhenIncidents.id),
  action: text("action").notNull(),
  occurredAt: text("occurred_at").notNull(),
}, t => [primaryKey({columns:[t.incidentId,t.action]})]);

// Operational records are separate from all legacy synthetic exercise tables.
export const fmImports=sqliteTable('fm_ops_imports',{
 id:text('id').primaryKey(),owner:text('owner').notNull(),kind:text('kind').notNull(),filename:text('filename').notNull(),
 digest:text('digest').notNull(),createdAt:text('created_at').notNull(),rowCount:integer('row_count').notNull(),
},t=>[index('fm_ops_import_owner').on(t.owner,t.createdAt)]);
export const fmBuildingEvidence=sqliteTable('fm_ops_building_evidence',{
 importId:text('import_id').notNull().references(()=>fmImports.id),owner:text('owner').notNull(),buildingId:text('building_id').notNull(),
 payload:text('payload').notNull(),createdAt:text('created_at').notNull(),
},t=>[primaryKey({columns:[t.importId,t.buildingId]}),index('fm_ops_building_owner').on(t.owner,t.buildingId)]);
export const fmOpsIncidents=sqliteTable('fm_ops_incidents',{
 id:text('id').primaryKey(),owner:text('owner').notNull(),buildingId:text('building_id').notNull(),title:text('title').notNull(),
 sourceMode:text('source_mode').notNull(),status:text('status').notNull(),revision:integer('revision').notNull(),
 floorText:text('floor_text'),note:text('note').notNull(),context:text('context'),createdAt:text('created_at').notNull(),updatedAt:text('updated_at').notNull(),
},t=>[index('fm_ops_incident_owner').on(t.owner,t.updatedAt)]);
export const fmOpsAudit=sqliteTable('fm_ops_audit',{
 incidentId:text('incident_id').notNull().references(()=>fmOpsIncidents.id),revision:integer('revision').notNull(),
 owner:text('owner').notNull(),action:text('action').notNull(),note:text('note').notNull(),createdAt:text('created_at').notNull(),
},t=>[primaryKey({columns:[t.incidentId,t.revision]})]);
export const fmOpsDocuments=sqliteTable('fm_ops_documents',{
 id:text('id').primaryKey(),owner:text('owner').notNull(),buildingId:text('building_id').notNull(),filename:text('filename').notNull(),
 contentType:text('content_type').notNull(),size:integer('size').notNull(),digest:text('digest').notNull(),objectKey:text('object_key').notNull(),createdAt:text('created_at').notNull(),
},t=>[index('fm_ops_document_owner').on(t.owner,t.buildingId)]);
export const fmSourceSnapshots=sqliteTable('fm_ops_source_snapshots',{
 sourceId:text('source_id').primaryKey(),fetchedAt:text('fetched_at').notNull(),observedAt:text('observed_at'),
 payload:text('payload').notNull(),digest:text('digest').notNull(),
});
