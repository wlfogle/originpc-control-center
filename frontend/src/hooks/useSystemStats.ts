import { useEffect, useState } from "react";
import { getPowerInfo, getSensorSnapshot, getSystemUsage, isPreview, listenSystemStats } from "../lib/api";
import type { PowerInfo, SensorSnapshot, SystemUsage, TelemetrySource } from "../types";

export interface SystemStatsState {
  sensors: SensorSnapshot | null;
  power: PowerInfo | null;
  usage: SystemUsage | null;
  source: TelemetrySource;
  error: string | null;
}
export function useSystemStats(): SystemStatsState {
  const [state, setState] = useState<SystemStatsState>({ sensors: null, power: null, usage: null, source: "loading", error: null });
  useEffect(() => {
    let cancelled = false, polling = false, eventAt = 0, successAt = 0, revision = 0;
    let unlisten: (() => void) | undefined;
    async function poll() {
      if (polling || cancelled) return;
      polling = true;
      const startedRevision = revision;
      try {
        // Wait for every request to settle, even if one fails early, so a
        // slow sibling cannot overlap the next fallback poll.
        const [sensorResult, powerResult, usageResult] = await Promise.allSettled([getSensorSnapshot(), getPowerInfo(), getSystemUsage()]);
        if (sensorResult.status === "rejected") throw sensorResult.reason;
        if (powerResult.status === "rejected") throw powerResult.reason;
        if (usageResult.status === "rejected") throw usageResult.reason;
        if (!cancelled && revision === startedRevision) {
          successAt = Date.now();
          setState({ sensors: sensorResult.value, power: powerResult.value, usage: usageResult.value, source: isPreview ? "preview" : "polling", error: null });
        }
      } catch (e) {
        if (!cancelled && revision === startedRevision) setState(s => ({ ...s, source: successAt ? "stale" : "unavailable", error: String(e) }));
      } finally { polling = false; }
    }
    void listenSystemStats(payload => {
      if (cancelled) return;
      eventAt = Date.now(); successAt = eventAt; revision++;
      setState({ ...payload, source: isPreview ? "preview" : "streaming", error: null });
    }).then(fn => { if (cancelled) fn(); else unlisten = fn; })
      .catch(e => { if (!cancelled) setState(s => ({ ...s, error: `Subscription unavailable; using polling. ${String(e)}` })); });
    void poll();
    const timer = setInterval(() => {
      const now = Date.now();
      if (successAt && now - successAt > 8000) setState(s => ({ ...s, source: "stale" }));
      if (now - eventAt > 4000) void poll();
    }, 2500);
    return () => { cancelled = true; clearInterval(timer); unlisten?.(); };
  }, []);
  return state;
}
