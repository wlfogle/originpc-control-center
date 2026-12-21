import { useState, type KeyboardEvent } from "react";
import "./App.css";
import { SystemTab } from "./components/tabs/SystemTab";
import { LedKeyboard } from "./components/LedKeyboard";
import { FlexikeyPanel } from "./components/FlexikeyPanel";
import { useSystemStats } from "./hooks/useSystemStats";
import { useConnectionStatus } from "./hooks/useConnectionStatus";
import { useLighting } from "./hooks/useLighting";
import { isPreview } from "./lib/api";
import { readSaved, saveLocal } from "./lib/uiModel";
import type { TemperatureUnit } from "./types";

const PAGES = [
  { id: "system", label: "System", icon: "◉", description: "Performance & monitoring" },
  { id: "keyboard", label: "LED Keyboard", icon: "▦", description: "Per-key color & effects" },
  { id: "flexikey", label: "Flexikey", icon: "ƒ", description: "Profiles & keyboard macros" },
] as const;
type Page = typeof PAGES[number]["id"];
const validPage = (v: unknown): v is Page => PAGES.some(p => p.id === v);
export default function App() {
  const [page, setPage] = useState(() => readSaved<Page>("occ-page", "system", validPage));
  const [unit, setUnit] = useState(() => readSaved<TemperatureUnit>("occ-unit", "F", (v): v is TemperatureUnit => v === "F" || v === "C"));
  const [preferenceError, setPreferenceError] = useState("");
  const connection = useConnectionStatus();
  const stats = useSystemStats();
  const lighting = useLighting();
  function persist(key: string, value: string) {
    try { saveLocal(key, value); setPreferenceError(""); }
    catch { setPreferenceError("Display preferences could not be saved; current settings still work."); }
  }
  function navigate(next: Page) { setPage(next); persist("occ-page", next); }
  function navKey(e: KeyboardEvent<HTMLButtonElement>, i: number) {
    let next = i;
    if (e.key === "ArrowDown" || e.key === "ArrowRight") next = (i + 1) % PAGES.length;
    else if (e.key === "ArrowUp" || e.key === "ArrowLeft") next = (i + PAGES.length - 1) % PAGES.length;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = PAGES.length - 1;
    else return;
    e.preventDefault(); navigate(PAGES[next].id);
    document.getElementById(`nav-${PAGES[next].id}`)?.focus();
  }
  return <div className="app-shell">
    <aside className="app-sidebar">
      <div className="brand"><span className="brand-mark">O</span><div>CONTROL<span>CENTER / LINUX</span></div></div>
      <div className="model-name">EON17-X <strong>v2</strong><small>Community edition · Clevo / ITE</small></div>
      <nav className="page-nav" role="tablist" aria-label="Control Center" aria-orientation="vertical">
        {PAGES.map((item, i) => <button key={item.id} id={`nav-${item.id}`} role="tab" aria-selected={page === item.id}
          aria-controls={`page-${item.id}`} tabIndex={page === item.id ? 0 : -1}
          onClick={() => navigate(item.id)} onKeyDown={e => navKey(e, i)}>
          <span className="nav-icon" aria-hidden="true">{item.icon}</span><span>{item.label}<small>{item.description}</small></span></button>)}
      </nav>
      <section className="connection-card" aria-live="polite"><span className={`connection-dot ${connection?.connected ? "connected" : ""}`} />
        <strong>{isPreview ? "Browser preview" : connection === null ? "Checking controller" : connection.connected ? "Keyboard connected" : "Keyboard unavailable"}</strong>
        <small>{isPreview ? "Sample telemetry · no hardware writes" : connection?.device_path ?? "USB 048d:8910"}</small>
        {!isPreview && connection?.error && <p>{connection.error}</p>}
      </section>
      <p className="sidebar-disclaimer">Independent Linux software.<br />Not affiliated with Origin PC or Clevo.</p>
    </aside>
    <main className="main-area">
      <header className="app-header"><div><p className="eyebrow">CONTROL CENTER</p><h1>{PAGES.find(p => p.id === page)?.label}</h1></div>
        <div className="header-controls">
          {lighting.status?.running && <button className="danger-button" disabled={lighting.busy} onClick={() => void lighting.stop()}>Stop lighting</button>}
          <label>Temperature<select aria-label="Temperature unit" value={unit} onChange={e => { const next = e.target.value as TemperatureUnit; setUnit(next); persist("occ-unit", next); }}>
            <option value="F">Fahrenheit °F</option><option value="C">Celsius °C</option></select></label>
        </div>
      </header>
      {isPreview && <div className="preview-banner" role="status">UI PREVIEW — sensor values and control responses are simulated. Your keyboard, fans and power settings are not accessed.</div>}
      {preferenceError && <p className="warning-text" role="status">{preferenceError}</p>}
      {page !== "keyboard" && (lighting.message || lighting.status?.error || lighting.readError) &&
        <p className={(lighting.error || lighting.status?.error || lighting.readError) ? "operation-banner error-text" : "operation-banner success-text"} role="status">
          {lighting.status?.error ?? lighting.readError ?? lighting.message}</p>}
      <div className="page-content">
        <div id="page-system" role="tabpanel" aria-labelledby="nav-system" hidden={page !== "system"} tabIndex={0}><SystemTab stats={stats} unit={unit} /></div>
        <div id="page-keyboard" role="tabpanel" aria-labelledby="nav-keyboard" hidden={page !== "keyboard"} tabIndex={0}><LedKeyboard lighting={lighting} connected={!!connection?.connected} /></div>
        <div id="page-flexikey" role="tabpanel" aria-labelledby="nav-flexikey" hidden={page !== "flexikey"} tabIndex={0}><FlexikeyPanel /></div>
      </div>
    </main>
  </div>;
}
