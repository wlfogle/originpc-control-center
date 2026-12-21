import { useEffect, useState } from "react";
import { KEY_GROUPS, groupKeys } from "../lib/keyboardData";
import { downloadJson, EFFECTS, parseLightingPreset, readJsonFile, readSaved, saveLocal, type LightingPreset } from "../lib/uiModel";
import type { EffectName } from "../types";
import type { LightingControls } from "../hooks/useLighting";
import { useAction } from "../hooks/useAction";
import { Keyboard } from "./Keyboard";
import { Modal } from "./Modal";
import { isPreview } from "../lib/api";

const empty: LightingPreset = { version: 1, name: "Custom", brightness: 100, colors: {} };
const presetValid = (v: unknown): v is LightingPreset => { try { parseLightingPreset(v); return true; } catch { return false; } };
const presetsValid = (v: unknown): v is LightingPreset[] => Array.isArray(v) && v.length <= 24 && v.every(presetValid);
export function LedKeyboard({ lighting, connected }: { lighting: LightingControls; connected: boolean }) {
  const [draft, setDraft] = useState(() => readSaved("occ-lighting-draft", empty, presetValid));
  const [presets, setPresets] = useState(() => readSaved<LightingPreset[]>("occ-lighting-presets", [], presetsValid));
  const [selected, setSelected] = useState<string[]>(["w", "a", "s", "d"]);
  const [color, setColor] = useState("#9cfa22");
  const [mode, setMode] = useState<"keyboard" | "effects">("keyboard");
  const [effect, setEffect] = useState<EffectName>("wave");
  const [speed, setSpeed] = useState(5);
  const [pendingPreset, setPendingPreset] = useState<LightingPreset | null>(null);
  const [storageError, setStorageError] = useState("");
  const files = useAction();
  const unavailable = !connected || lighting.busy || lighting.status?.stopping;
  useEffect(() => {
    try { saveLocal("occ-lighting-draft", draft); setStorageError(""); }
    catch { setStorageError("Local storage is unavailable; this draft will not survive a reload."); }
  }, [draft]);
  function paint(hex: string) {
    setDraft(d => ({ ...d, colors: { ...d.colors, ...Object.fromEntries(selected.map(k => [k, hex])) } }));
  }
  async function storePreset() {
    if (!pendingPreset) return;
    await files.run(async () => {
      const clean = parseLightingPreset(pendingPreset);
      const next = [...presets.filter(p => p.name !== clean.name), clean];
      if (next.length > 24) throw new Error("Maximum 24 lighting presets; remove one first");
      saveLocal("occ-lighting-presets", next); setPresets(next); setDraft(clean); setPendingPreset(null);
    }, "Preset saved locally. Click Apply to send it to the keyboard.");
  }
  return <div className="workspace">
    <section className="panel-card led-top">
      <div><p className="eyebrow">LED MODE</p><h2>LED keyboard</h2>
        <p className="panel-hint">ITE 8910 · per-key software lighting · editor changes require Apply</p></div>
      <div className="segmented" role="group" aria-label="LED workspace">
        <button aria-pressed={mode === "keyboard"} onClick={() => setMode("keyboard")}>Keyboard</button>
        <button aria-pressed={mode === "effects"} onClick={() => setMode("effects")}>Keyboard effect</button>
      </div>
      <div className="lighting-toolbar">
        <label className="color-control"><span>Color</span><input aria-label="Lighting color" type="color" value={color} onChange={e => setColor(e.target.value)} /><code>{color.toUpperCase()}</code></label>
        <label className="slider-row">Brightness <output>{draft.brightness}%</output>
          <input aria-label="Keyboard brightness" type="range" min="0" max="100" value={draft.brightness}
            onChange={e => setDraft(d => ({ ...d, brightness: Number(e.target.value) }))} /></label>
        <div className="swatches">{["#ff3f55", "#ff9b32", "#9cfa22", "#31c6f7", "#ae68fa", "#ffffff"].map(hex =>
          <button key={hex} title={hex} aria-label={`Choose ${hex}`} style={{ background: hex }} onClick={() => setColor(hex)} />)}</div>
      </div>
    </section>
    {mode === "keyboard" ? <section className="panel-card">
      <div className="section-heading"><h3>Per-key editor</h3><span className="panel-hint">{selected.length} selected</span></div>
      <div className="group-grid">{KEY_GROUPS.map(g => <button key={g.id} onClick={() => setSelected(groupKeys(g.id))}>{g.label}</button>)}
        <button onClick={() => setSelected([])}>Deselect all</button></div>
      <Keyboard selected={selected} onSelect={key => setSelected(s => s.includes(key) ? s.filter(k => k !== key) : [...s, key])}
        colors={draft.colors} brightness={draft.brightness} />
      <p className="panel-hint">Logical map of supported LEDs, including four spacebar zones. Arrow keys navigate; Space selects. Preview is the editor draft, not a hardware readback.</p>
      <div className="button-row">
        <button disabled={!selected.length} onClick={() => paint(color)}>Paint selection</button>
        <button disabled={!selected.length} onClick={() => paint("#000000")}>Erase selection</button>
        <button className="primary" disabled={!!unavailable} onClick={() => void lighting.apply(draft)}>Apply to keyboard</button>
        <button className="danger-button" disabled={!connected || lighting.busy} onClick={async () => {
          if (await lighting.stop()) setDraft(d => ({ ...d, colors: {} }));
        }}>Clear all / Stop</button>
      </div>
    </section> : <section className="panel-card">
      <h3>Keyboard effects</h3>
      <div className="effect-grid">{EFFECTS.map(e => <button key={e.id} className={`effect-option ${effect === e.id ? "is-active" : ""}`}
        aria-pressed={effect === e.id} onClick={() => setEffect(e.id)}><strong>{e.label}</strong><span>{e.description}</span></button>)}</div>
      <label className="slider-row">LED speed <output>{speed}</output><input aria-label="Effect speed" type="range" min="1" max="10" value={speed} onChange={e => setSpeed(Number(e.target.value))} /></label>
      <p className="panel-hint">Software-generated effects. Breath, Scan, Blink and Snake use the color above. Changing settings does not alter a running effect until Start / Update.</p>
      <div className="button-row"><button className="primary" disabled={!!unavailable} onClick={() => void lighting.start(effect, speed, draft.brightness, color)}>
        {lighting.status?.running ? "Update effect" : "Start effect"}</button>
        <button className="danger-button" disabled={!connected || lighting.busy} onClick={() => void lighting.stop()}>Stop effect / Clear</button></div>
    </section>}
    <div className="lighting-runtime" role="status" aria-live="polite">
      {isPreview && "PREVIEW · "}{lighting.readError && "Last observed state · "}{!lighting.status ? "Reading lighting status…" : lighting.status.stopping ? "Waiting for a pending device write" : lighting.status.running
        ? `Running: ${lighting.status.effect} · speed ${lighting.status.speed} · brightness ${lighting.status.brightness}%`
        : "No software effect running"}
      {(lighting.status?.error || lighting.readError) && <p className="error-text">{lighting.status?.error ?? lighting.readError}</p>}
      {lighting.message && <p className={lighting.error ? "error-text" : "success-text"}>{lighting.message}</p>}
      {!connected && <p>RGB controls are unavailable until the supported keyboard is connected and accessible.</p>}
    </div>
    <section className="panel-card">
      <h3>Lighting profiles</h3><p className="panel-hint">Native Linux JSON presets. Loading/importing only changes the draft; nothing is applied automatically.</p>
      <div className="button-row">
        <label>Profile name <input aria-label="Lighting profile name" value={draft.name} maxLength={64} onChange={e => setDraft(d => ({ ...d, name: e.target.value }))} /></label>
        <button onClick={() => void files.run(async () => { setPendingPreset(parseLightingPreset(draft)); }, "")}>Save profile</button>
        <button onClick={() => void files.run(async () => downloadJson(draft.name || "lighting", parseLightingPreset(draft)), "Preset exported")}>Export JSON</button>
        <label className="file-label">Import JSON<input aria-label="Import lighting profile" type="file" accept=".json,application/json"
          onChange={e => { const file = e.target.files?.[0]; e.target.value = ""; if (file) void files.run(async () => setPendingPreset(parseLightingPreset(await readJsonFile(file))), "Import ready for review"); }} /></label>
      </div>
      <div className="saved-profiles">{presets.map(p => <div key={p.name}>
        <button onClick={() => setDraft(structuredClone(p))}>{p.name}</button>
        <button aria-label={`Delete lighting profile ${p.name}`} onClick={() => void files.run(async () => {
          const next = presets.filter(item => item.name !== p.name); saveLocal("occ-lighting-presets", next); setPresets(next);
        }, "Local preset removed")}>Remove</button></div>)}</div>
      {storageError && <p role="status" className="error-text">{storageError}</p>}
      {files.message && <p role="status" className={files.error ? "error-text" : "success-text"}>{files.message}</p>}
    </section>
    {pendingPreset && <Modal title="Review lighting profile" onClose={() => setPendingPreset(null)} footer={<div className="button-row">
      <button onClick={() => setPendingPreset(null)}>Cancel</button><button className="primary" disabled={files.busy} onClick={() => void storePreset()}>
        {presets.some(p => p.name === pendingPreset.name) ? "Replace saved preset" : "Save preset"}</button></div>}>
      <p>{pendingPreset.name} · {Object.keys(pendingPreset.colors).length} colored keys · {pendingPreset.brightness}% brightness</p>
      <p>No hardware writes occur here. {presets.some(p => p.name === pendingPreset.name) && "This replaces the local preset with the same name."}</p>
      {files.error && <p role="alert">{files.message}</p>}
    </Modal>}
  </div>;
}
