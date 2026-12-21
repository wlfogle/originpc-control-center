import { useEffect, useState } from "react";
import { activateProfile, deleteProfile, engineStatus, getProfile, isPreview, listProfiles, renameProfile, saveProfile, setEngine } from "../lib/api";
import { downloadJson, parseProfile, readJsonFile, validName } from "../lib/uiModel";
import { evdevName, KEY_NAMES } from "../lib/keyboardData";
import { useAction } from "../hooks/useAction";
import type { Action, Profile, ProfilesIndex } from "../types";
import { Keyboard } from "./Keyboard";
import { Modal } from "./Modal";

const actionOptions: { type: Action["type"]; label: string; hint: string }[] = [
  { type: "remap", label: "Remap", hint: "Target evdev key, e.g. KEY_B" },
  { type: "combo", label: "Express Key", hint: "Comma-separated keys, e.g. KEY_LEFTCTRL,KEY_C" },
  { type: "text", label: "Express Text", hint: "Printable ASCII text and newlines" },
  { type: "disabled", label: "Disable", hint: "Swallow this key while the engine is enabled" },
  { type: "launch", label: "Launch program", hint: "Executable and arguments, not a shell script" },
];
function actionValue(action: Action): string {
  switch (action.type) {
    case "remap": return action.target;
    case "combo": return action.keys.join(",");
    case "text": return action.text;
    case "launch": return action.command;
    case "disabled": return "";
  }
}
function makeAction(type: Action["type"], value: string): Action {
  switch (type) {
    case "remap": return { type, target: value.trim() };
    case "combo": return { type, keys: value.split(",").map(k => k.trim()).filter(Boolean) };
    case "text": return { type, text: value };
    case "launch": return { type, command: value.trim() };
    case "disabled": return { type };
  }
}
interface Confirmation { title: string; description: string; run: () => Promise<void>; profile?: Profile }
export function FlexikeyPanel() {
  const [index, setIndex] = useState<ProfilesIndex>({ active_profile: null, profiles: [] });
  const [profile, setProfile] = useState<Profile | null>(null);
  const [name, setName] = useState("");
  const [source, setSource] = useState("KEY_A");
  const [kind, setKind] = useState<Action["type"]>("combo");
  const [value, setValue] = useState("");
  const [running, setRunning] = useState<boolean | null>(null);
  const [readError, setReadError] = useState("");
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const action = useAction();
  function openProfile(next: Profile) {
    setProfile(next); setName(next.name);
    const key = Object.keys(next.mappings)[0] ?? "KEY_A";
    const mapping = next.mappings[key];
    setSource(key); setKind(mapping?.type ?? "combo"); setValue(mapping ? actionValue(mapping) : "");
  }
  async function refresh() { setIndex(await listProfiles()); setRunning(await engineStatus()); }
  useEffect(() => { void action.run(refresh, ""); }, []); // Read-only; never enables the engine.
  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try { const live = await engineStatus(); if (!cancelled) { setRunning(live); setReadError(""); } }
      catch (e) { if (!cancelled) setReadError(String(e)); }
      if (!cancelled) timer = setTimeout(poll, 1500);
    }
    void poll();
    return () => { cancelled = true; clearTimeout(timer); };
  }, []);
  function confirmDelete() {
    if (!profile) return;
    const selected = profile.name;
    setConfirmation({ title: "Delete profile?", description: `Delete "${selected}" and its mappings? This cannot be undone from the app.`,
      run: async () => { await deleteProfile(selected); setProfile(null); await refresh(); } });
  }
  async function importFile(file: File) {
    const candidate = parseProfile(await readJsonFile(file));
    const current = await listProfiles();
    const exists = current.profiles.includes(candidate.name);
    setConfirmation({
      title: exists ? "Replace existing Flexikey profile?" : "Import Flexikey profile",
      description: `${candidate.name}: ${Object.keys(candidate.mappings).length} mappings. ${exists ? "This replaces the existing saved profile." : "This saves a native Linux profile."} It will not activate the profile or start the engine.`,
      profile: candidate,
      run: async () => { await saveProfile(candidate); openProfile(candidate); await refresh(); },
    });
  }
  async function updateMapping(remove = false) {
    if (!profile) throw new Error("Select or create a profile first");
    const mappings = { ...profile.mappings };
    if (remove) delete mappings[source]; else mappings[source] = makeAction(kind, value);
    const next = parseProfile({ ...profile, mappings });
    await saveProfile(next); setProfile(next);
  }
  function selectSource(key: string) {
    const code = evdevName(key);
    setSource(code ?? "");
    const existing = code ? profile?.mappings[code] : undefined;
    if (existing) { setKind(existing.type); setValue(actionValue(existing)); } else { setValue(""); }
  }
  return <div className="workspace">
    <section className="panel-card section-heading"><div><p className="eyebrow">KEYBOARD MACRO</p><h2>Flexikey</h2><p className="panel-hint">Express Key · Express Text · Remap · Disable · Launch</p></div>
      <div className="engine-control"><span className="source-badge">{isPreview ? "Preview" : "Input engine"} · {running === null ? "checking" : running ? "enabled" : "disabled"}</span>
        <button className={running ? "danger-button" : "primary"} disabled={action.busy || running === null || (!!readError && !running)}
          onClick={() => void action.run(async () => { await setEngine(!running); await refresh(); },
            isPreview ? "Preview engine state updated; no input device was accessed" : running ? "Keyboard released" : "Input engine enabled")}>
          {running ? "Disable engine" : "Enable engine"}</button></div></section>
    <div className="flexikey-layout">
      <section className="panel-card profile-sidebar"><h3>Profiles <span className="subtle">{index.profiles.length} / 12</span></h3>
        <p className="panel-hint">Active: {index.active_profile ?? "none"}</p>
        <div className="profile-list">{index.profiles.map(item => <button key={item} aria-pressed={profile?.name === item} disabled={action.busy}
          onClick={() => void action.run(async () => { openProfile(await getProfile(item)); }, "")}>
          {item}{index.active_profile === item && <span>ACTIVE</span>}</button>)}</div>
        <label>Profile name<input aria-label="Flexikey profile name" maxLength={64} value={name} onChange={e => setName(e.target.value)} /></label>
        <div className="button-row">
          <button disabled={action.busy || index.profiles.length >= 12} onClick={() => void action.run(async () => {
            if (!validName(name) || index.profiles.includes(name)) throw new Error("Choose a new valid profile name");
            const next = parseProfile({ name, mappings: {} }); await saveProfile(next); openProfile(next); await refresh();
          }, "Profile created")}>New</button>
          <button disabled={!profile || action.busy} onClick={() => void action.run(async () => {
            if (!profile || !validName(name)) throw new Error("Enter a valid new name");
            await renameProfile(profile.name, name); setProfile({ ...profile, name }); await refresh();
          }, "Profile renamed")}>Rename</button>
        </div>
        <div className="button-row"><button disabled={!profile || action.busy} onClick={() => void action.run(async () => {
          if (!profile) return; await activateProfile(profile.name); await refresh();
        }, "Profile selected. Restart a running engine to use the new mapping snapshot.")}>Set active</button>
          <button className="danger-button" disabled={!profile || action.busy} onClick={confirmDelete}>Delete</button></div>
        <button disabled={!profile} onClick={() => void action.run(async () => { if (profile) downloadJson(profile.name, await getProfile(profile.name)); }, "Native profile exported")}>Export JSON</button>
        <label className="file-label">Import JSON<input aria-label="Import Flexikey profile" type="file" accept=".json,application/json" disabled={action.busy}
          onChange={e => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void action.run(() => importFile(f), "Import ready for review"); }} /></label>
      </section>
      <section className="panel-card macro-editor">
        <h3>Keyboard macro {profile && <span className="subtle">{profile.name}</span>}</h3>
        {!profile ? <p className="panel-hint">Select or create a profile. The engine remains off until you explicitly enable it.</p> : <>
          <Keyboard selected={KEY_NAMES.filter(key => evdevName(key) === source)} onSelect={selectSource} />
          <p className="panel-hint">Select a key or enter its evdev name. Firmware Fn is not remappable. This diagram never records background keystrokes.</p>
          <label>Source key<input aria-label="Macro source key" value={source} onChange={e => setSource(e.target.value)} placeholder="KEY_A" /></label>
          <div className="action-kinds" role="group" aria-label="Macro action">{actionOptions.map(option =>
            <button key={option.type} aria-pressed={kind === option.type} onClick={() => { setKind(option.type); setValue(""); }}>{option.label}</button>)}</div>
          <p className="panel-hint">{actionOptions.find(a => a.type === kind)?.hint}</p>
          {kind !== "disabled" && <label>Action value<textarea aria-label="Macro action value" value={value} onChange={e => setValue(e.target.value)} maxLength={4096} rows={kind === "text" ? 4 : 2} /></label>}
          {kind === "launch" && <p className="warning-text">Launch actions execute an executable as your user. Only use commands and imported profiles you trust.</p>}
          <div className="button-row"><button className="primary" disabled={action.busy || !source} onClick={() => void action.run(() => updateMapping(), "Mapping saved; restart an enabled engine to apply changes")}>Save mapping</button>
            <button disabled={action.busy || !profile.mappings[source]} onClick={() => void action.run(() => updateMapping(true), "Mapping removed")}>Remove mapping</button></div>
          <h4>Saved mappings</h4><div className="mapping-list">{Object.entries(profile.mappings).map(([key, mapped]) =>
            <button key={key} onClick={() => { setSource(key); setKind(mapped.type); setValue(actionValue(mapped)); }}>
              <code>{key}</code><span>{mapped.type}: {actionValue(mapped) || "disabled"}</span></button>)}</div>
        </>}
      </section>
    </div>
    <p className="panel-hint">The native engine uses evdev/uinput permissions and an active profile snapshot. Importing, renaming or editing does not grab your keyboard. Windows proprietary profile files are not supported.</p>
    {readError && <p className="error-text" role="status">Engine status unavailable: {readError}</p>}
    {action.message && <p className={action.error ? "error-text" : "success-text"} role="status">{action.message}</p>}
    {confirmation && <Modal title={confirmation.title} onClose={() => setConfirmation(null)} footer={<div className="button-row">
      <button disabled={action.busy} onClick={() => setConfirmation(null)}>Cancel</button><button className="primary" disabled={action.busy}
        onClick={() => void action.run(async () => { await confirmation.run(); setConfirmation(null); }, "Profile operation completed")}>Confirm</button></div>}>
      <p>{confirmation.description}</p>
      {confirmation.profile && <><p className="warning-text">Inspect every mapping before importing. Launch actions can run programs when the engine is enabled.</p>
        <pre>{JSON.stringify(confirmation.profile.mappings, null, 2)}</pre></>}
      {action.error && <p className="error-text" role="alert">{action.message}</p>}
    </Modal>}
  </div>;
}
