import { computeLiveStatus, type LiveStatus } from "./wire";

export type DashboardLiveReceipt = {
  hostReceivedAt: string;
  serverReceivedAt: string;
  backend: "d1" | "supabase";
};

type FreshnessInput = {
  lastLiveReceipt: string | null;
  lastLiveServerReceipt: string | null;
  liveCandidates?: DashboardLiveReceipt[];
};

export function receiptAgeMs(receipt: DashboardLiveReceipt, now: number): number | null {
  const host = Date.parse(receipt.hostReceivedAt);
  const server = Date.parse(receipt.serverReceivedAt);
  if (!Number.isFinite(now) || !Number.isFinite(host) || !Number.isFinite(server) || host > now || server > now) return null;
  return Math.max(now - host, now - server);
}

export function newestEligibleReceipt(receipts: DashboardLiveReceipt[], now: number): DashboardLiveReceipt | null {
  let selected: DashboardLiveReceipt | null = null;
  let minimumAge = Infinity;
  for (const receipt of receipts) {
    const age = receiptAgeMs(receipt, now);
    if (age !== null && age < minimumAge) { selected = receipt; minimumAge = age; }
  }
  return selected;
}

export function computeDashboardFreshness(data: FreshnessInput, now: number): {status: LiveStatus; ageSeconds: number | null} {
  if (!data.liveCandidates) return computeLiveStatus(data.lastLiveReceipt, now, data.lastLiveServerReceipt);
  let result: {status: LiveStatus; ageSeconds: number | null} = {status: "no_live_data", ageSeconds: null};
  const rank: Record<LiveStatus, number> = {no_live_data: 0, offline: 1, stale: 2, live_recent: 3};
  for (const receipt of data.liveCandidates) {
    const age = receiptAgeMs(receipt, now);
    if (age === null) continue;
    const recent = receipt.backend === "supabase" ? 75_000 : 30_000;
    const offline = receipt.backend === "supabase" ? 180_000 : 120_000;
    const status = age <= recent ? "live_recent" : age <= offline ? "stale" : "offline";
    const ageSeconds = Math.floor(age / 1000);
    if (rank[status] > rank[result.status] || (status === result.status && ageSeconds < (result.ageSeconds ?? Infinity))) result = {status, ageSeconds};
  }
  return result;
}
