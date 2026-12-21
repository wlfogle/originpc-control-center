import { useEffect, useRef, useState } from "react";
import { applyLightingScene, getLightingStatus, startEffect, stopEffect } from "../lib/api";
import type { EffectName, LightingStatus } from "../types";
import type { LightingPreset } from "../lib/uiModel";
import { useAction } from "./useAction";

export function useLighting() {
  const [status, setStatus] = useState<LightingStatus | null>(null);
  const [readError, setReadError] = useState<string | null>(null);
  const action = useAction();
  const version = useRef(0);
  async function refresh() {
    const request = ++version.current;
    const result = await getLightingStatus();
    if (request === version.current) { setStatus(result); setReadError(null); }
  }
  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      const request = ++version.current;
      try { const result = await getLightingStatus(); if (!cancelled && request === version.current) { setStatus(result); setReadError(null); } }
      catch (e) { if (!cancelled && request === version.current) setReadError(String(e)); }
      if (!cancelled) timer = setTimeout(poll, 1000);
    }
    void poll();
    return () => { cancelled = true; clearTimeout(timer); };
  }, []);
  return {
    status, readError, ...action,
    apply: (preset: LightingPreset) => action.run(async () => { await applyLightingScene(preset); await refresh(); }, "Lighting scene applied"),
    start: (effect: EffectName, speed: number, brightness: number, color: string) =>
      action.run(async () => { await startEffect(effect, speed, brightness, color); await refresh(); }, "Effect started"),
    stop: () => action.run(async () => { await stopEffect(); await refresh(); }, "Effect stopped and keyboard cleared"),
  };
}
export type LightingControls = ReturnType<typeof useLighting>;
