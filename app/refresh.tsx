"use client";

import { useEffect } from "react";

export function Refresh({
  onRefresh,
  refreshing,
}: {
  onRefresh: () => void;
  refreshing: boolean;
}) {
  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") onRefresh();
    }, 15_000);
    return () => clearInterval(timer);
  }, [onRefresh]);

  return (
    <button
      type="button"
      onClick={onRefresh}
      disabled={refreshing}
      className="rounded-md border border-slate-300 px-3 py-1.5 text-sm text-slate-700 disabled:opacity-60"
    >
      {refreshing ? "Refreshing…" : "Refresh · every 15s"}
    </button>
  );
}
