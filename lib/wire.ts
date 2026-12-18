// Shared wire contract between the Mac USB gateway and the cloud API.
// This module is dependency-free, deterministic and runs unchanged in the
// Cloudflare Worker and in Node.js 22+ (globalThis.crypto.subtle).

export const SOURCE_MODES = [
  "live_esp32",
  "live_usb",
  "recorded_capture",
  "synthetic_fixture",
] as const;

export type SourceMode = (typeof SOURCE_MODES)[number];

export const SOURCE_LABELS: Record<SourceMode, string> = {
  live_esp32: "LIVE ESP32 WI-FI",
  live_usb: "LIVE USB GATEWAY",
  recorded_capture: "RECORDED CAPTURE",
  synthetic_fixture: "SYNTHETIC FIXTURE",
};

export type WireFrame =
  | { ok: true; raw: string; value: number }
  | { ok: false; raw: string; reason: string };

const NON_ASCII_DIGIT = /[^0-9]/;

// Recovered baseline grammar: complete LF or CRLF frames, 1..5 ASCII decimal
// digits, integer range 0..65535. Reject partial lines, signs, floats,
// labels, non-ASCII and values above 65535. `raw` excludes the line
// terminator and is preserved exactly.
export function parseWireFrame(rawLine: string): WireFrame {
  if (rawLine.length === 0) {
    return { ok: false, raw: rawLine, reason: "empty_frame" };
  }
  if (rawLine.length > 5) {
    return { ok: false, raw: rawLine, reason: "frame_too_long" };
  }
  if (NON_ASCII_DIGIT.test(rawLine)) {
    if (/^[+-]/.test(rawLine)) {
      return { ok: false, raw: rawLine, reason: "signed_value" };
    }
    if (/^\d*\.\d+$/.test(rawLine)) {
      return { ok: false, raw: rawLine, reason: "float_value" };
    }
    return { ok: false, raw: rawLine, reason: "non_numeric_or_non_ascii" };
  }
  const value = Number(rawLine);
  if (!Number.isInteger(value) || value < 0 || value > 65535) {
    return { ok: false, raw: rawLine, reason: "out_of_range" };
  }
  return { ok: true, raw: rawLine, value };
}

export type FrameBuffer = {
  push: (chunk: string) => WireFrame[];
  remainder: () => string;
};

// Splits an incoming byte stream into complete frames on LF or CRLF. A
// trailing partial line stays buffered and is never parsed as a frame.
export function createFrameBuffer(): FrameBuffer {
  let pending = "";
  let oversized = false;
  return {
    push(chunk: string): WireFrame[] {
      pending += chunk;
      const frames: WireFrame[] = [];
      let newlineIndex = pending.indexOf("\n");
      while (newlineIndex !== -1) {
        let line = pending.slice(0, newlineIndex);
        pending = pending.slice(newlineIndex + 1);
        if (line.endsWith("\r")) line = line.slice(0, -1);
        frames.push(oversized ? {ok:false,raw:"",reason:"frame_too_long"} : parseWireFrame(line));
        oversized=false;
        newlineIndex = pending.indexOf("\n");
      }
      if(pending.length>4096){pending="";oversized=true;}
      return frames;
    },
    remainder(): string {
      return pending;
    },
  };
}

export type IngestEnvelope = {
  device_id: string;
  stream_id: string;
  seq: number;
  event_id: string;
  source_mode: SourceMode;
  raw_sample: string;
  host_received_at: string;
  device_time_text?: string | null;
};

const EVENT_ID = /^[A-Za-z0-9._:-]{1,128}$/;
const STREAM_ID = /^[A-Za-z0-9._:-]{1,128}$/;
const DEVICE_ID = /^[A-Za-z0-9._:-]{1,64}$/;

// Canonical signing string. Both the gateway and the API derive it from the
// same parsed fields, so a tampered body or replayed signature fails closed.
export function canonicalSigningString(envelope: IngestEnvelope): string {
  return [
    "firemask-ingest-v1",
    envelope.device_id,
    envelope.stream_id,
    String(envelope.seq),
    envelope.event_id,
    envelope.source_mode,
    envelope.raw_sample,
    envelope.host_received_at,
  ].join("\n");
}

export function validateEnvelope(
  candidate: Record<string, unknown>,
):
  | { ok: true; envelope: IngestEnvelope }
  | { ok: false; errors: string[] } {
  const errors: string[] = [];
  const deviceId = candidate.device_id;
  const streamId = candidate.stream_id;
  const seq = candidate.seq;
  const eventId = candidate.event_id;
  const sourceMode = candidate.source_mode;
  const rawSample = candidate.raw_sample;
  const hostReceivedAt = candidate.host_received_at;
  const deviceTimeText = candidate.device_time_text ?? null;

  if (typeof deviceId !== "string" || !DEVICE_ID.test(deviceId)) {
    errors.push("device_id");
  }
  if (typeof streamId !== "string" || !STREAM_ID.test(streamId)) {
    errors.push("stream_id");
  }
  if (
    typeof seq !== "number" ||
    !Number.isInteger(seq) ||
    seq < 1 ||
    seq > Number.MAX_SAFE_INTEGER
  ) {
    errors.push("seq");
  }
  if (typeof eventId !== "string" || !EVENT_ID.test(eventId)) {
    errors.push("event_id");
  }
  if (
    typeof sourceMode !== "string" ||
    !(SOURCE_MODES as readonly string[]).includes(sourceMode) ||
    sourceMode === "live_esp32"
  ) {
    errors.push("source_mode");
  }
  if (typeof rawSample !== "string" || rawSample.length > 5) {
    errors.push("raw_sample");
  }
  if (typeof hostReceivedAt !== "string" || hostReceivedAt.length > 64) {
    errors.push("host_received_at");
  }
  if (deviceTimeText !== null && typeof deviceTimeText !== "string") {
    errors.push("device_time_text");
  }
  if (errors.length > 0) return { ok: false, errors };

  return {
    ok: true,
    envelope: {
      device_id: deviceId as string,
      stream_id: streamId as string,
      seq: seq as number,
      event_id: eventId as string,
      source_mode: sourceMode as SourceMode,
      raw_sample: rawSample as string,
      host_received_at: hostReceivedAt as string,
      device_time_text: deviceTimeText as string | null,
    },
  };
}

export async function signCanonical(
  secret: string,
  canonical: string,
): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    encoder.encode(canonical),
  );
  return [...new Uint8Array(signature)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

export function constantTimeEqual(left: string, right: string): boolean {
  const a = left.toLowerCase();
  const b = right.toLowerCase();
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let index = 0; index < a.length; index += 1) {
    diff |= a.charCodeAt(index) ^ b.charCodeAt(index);
  }
  return diff === 0;
}

export async function verifySignature(
  secret: string,
  canonical: string,
  presented: string,
): Promise<boolean> {
  if (!presented || presented.length > 128) return false;
  const expected = await signCanonical(secret, canonical);
  return constantTimeEqual(expected, presented);
}

// Freshness window for the live preview status. This is a display-age
// boundary only: it never asserts safety and never upgrades validity.
export const LIVE_FRESH_MS = 30_000;
export const LIVE_OFFLINE_MS = 120_000;

export type LiveStatus = "no_live_data" | "live_recent" | "stale" | "offline";

export function computeLiveStatus(
  hostReceivedAt: string | null,
  nowMs: number,
  serverReceivedAt: string | null = null,
): { status: LiveStatus; ageSeconds: number | null } {
  if (!hostReceivedAt || !serverReceivedAt) return {status:"no_live_data",ageSeconds:null};
  const host=Date.parse(hostReceivedAt), server=Date.parse(serverReceivedAt);
  if (!Number.isFinite(host) || !Number.isFinite(server) || host>nowMs || server>nowMs)
    return {status:"no_live_data",ageSeconds:null};
  const ageMs=Math.max(nowMs-host,nowMs-server), ageSeconds=Math.floor(ageMs/1000);
  return {status:ageMs<=LIVE_FRESH_MS?"live_recent":ageMs<=LIVE_OFFLINE_MS?"stale":"offline",ageSeconds};
}
