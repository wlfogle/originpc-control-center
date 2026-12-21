import { useState } from "react";
import { getTlpStats, isPreview, setFanMode, setPowerProfile } from "../../lib/api";
import { formatTemperature } from "../../lib/uiModel";
import { formatUptime } from "../../lib/format";
import { useAction } from "../../hooks/useAction";
import type { SystemStatsState } from "../../hooks/useSystemStats";
import type { FanModeName, PowerProfileName, TemperatureReading, TemperatureUnit } from "../../types";
import { Modal } from "../Modal";
import { GaugeRing } from "../GaugeRing";

const maxTemp = (readings: TemperatureReading[] | undefined): number | undefined =>
  readings?.length ? Math.max(...readings.map(r => r.celsius).filter(Number.isFinite)) : undefined;
const powerOptions: { id: PowerProfileName; label: string; detail: string }[] = [
  { id: "performance", label: "AC profile", detail: "TLP ac" },
  { id: "balanced", label: "Automatic", detail: "TLP start · current power source" },
  { id: "power_save", label: "Battery profile", detail: "TLP bat" },
];
const fanOptions: { id: FanModeName; label: string }[] = [
  { id: "auto", label: "Automatic" }, { id: "maximum", label: "Maximum" }, { id: "silent", label: "Fixed 30%" },
];
export function SystemTab({ stats, unit }: { stats: SystemStatsState; unit: TemperatureUnit }) {
  const { sensors, power, usage } = stats;
  const [requestedPower, setRequestedPower] = useState<PowerProfileName | null>(null);
  const [requestedFan, setRequestedFan] = useState<FanModeName | null>(null);
  const [confirmFan, setConfirmFan] = useState(false);
  const [tlp, setTlp] = useState<string | null>(null);
  const action = useAction();
  const fan = async (mode: FanModeName) => {
    if (await action.run(() => setFanMode(mode), `${isPreview ? "Previewed" : "NBFC accepted"} fan request: ${mode}`)) setRequestedFan(mode);
  };
  return <div className="dashboard">
    <section className="panel-card cpu-card">
      <div className="section-heading"><div><p className="eyebrow">SYSTEM</p><h2>Processor</h2></div><span className={`source-badge source-${stats.source}`}>{stats.source}</span></div>
      <div className="cpu-dial"><GaugeRing label="CPU utilization" percent={usage?.cpu_percent ?? null} color="var(--accent)" /></div>
      <div className="hero-readouts"><div><strong>{formatTemperature(maxTemp(sensors?.cpu), unit)}</strong><span>CPU temperature</span></div>
        <div><strong>{usage ? usage.load_avg[0].toFixed(2) : "—"}</strong><span>1-minute load</span></div></div>
      <p className="panel-hint">{isPreview ? "Sample processor readings for interface preview." : "CPU utilization and available temperature sensors."}</p>
    </section>
    <section className="panel-card resource-card">
      <h3>Memory and storage</h3><div className="gauge-row">
        <GaugeRing label="Memory" percent={usage?.memory_percent ?? null} color="var(--accent)" />
        <GaugeRing label="Root filesystem" percent={usage?.disk_percent ?? null} color="var(--cyan)" />
      </div>
      <div className="resource-details"><span>RAM <strong>{usage ? `${usage.memory_used_gb.toFixed(1)} / ${usage.memory_total_gb.toFixed(1)} GiB` : "—"}</strong></span>
        <span>Storage <strong>{usage ? `${usage.disk_used_gb.toFixed(1)} / ${usage.disk_total_gb.toFixed(1)} GiB` : "—"}</strong></span></div>
    </section>
    <section className="panel-card gpu-card">
      <h3>GPU and thermal information</h3>
      <div className="temperature-number">{formatTemperature(maxTemp(sensors?.gpu), unit)}</div><p className="panel-hint">GPU temperature · highest available sensor</p>
      <dl className="stat-list">{(sensors?.nvme ?? []).map(r => <div className="stat-row" key={r.label}><dt>{r.label}</dt><dd>{formatTemperature(r.celsius, unit)}</dd></div>)}</dl>
    </section>
    <section className="panel-card fans-card">
      <h3>Fan speed</h3>
      {!sensors?.fans_rpm.length && <p className="panel-hint">No RPM sensors exposed by this system.</p>}
      <div className="fan-readings">{sensors?.fans_rpm.map(r => <div key={r.label}><strong>{Math.round(r.celsius)} <small>RPM</small></strong><span>{r.label}</span></div>)}</div>
      <div className="segmented">{fanOptions.map(option => <button key={option.id} disabled={action.busy} aria-pressed={requestedFan === option.id}
        onClick={() => option.id === "silent" ? setConfirmFan(true) : void fan(option.id)}>{option.label}</button>)}</div>
      <p className="panel-hint">NBFC requests, not Clevo firmware curves. Needs an independently verified NBFC profile. Highlight = last accepted request in this app, not a hardware readback.</p>
    </section>
    <section className="panel-card power-card">
      <h3>Power mode <span className="subtle">LINUX / TLP</span></h3>
      <div className="power-modes">{powerOptions.map(option => <button key={option.id} disabled={action.busy} aria-pressed={requestedPower === option.id}
        onClick={() => void action.run(async () => { await setPowerProfile(option.id); setRequestedPower(option.id); },
          `${isPreview ? "Previewed" : "TLP accepted"} power request: ${option.label}`)}>
        <strong>{option.label}</strong><small>{option.detail}</small></button>)}</div>
      <p className="panel-hint">Requires TLP and scoped administrator authorization. These source profiles are not Windows Quiet/Entertainment/Performance firmware modes.</p>
      <button disabled={action.busy} onClick={() => void action.run(async () => setTlp(await getTlpStats()), "")}>TLP details</button>
    </section>
    <section className="panel-card battery-card">
      <h3>Battery and AC</h3><div className="temperature-number">{power && power.status !== "unknown" ? `${Math.round(power.battery_percent)}%` : "—"}</div>
      <dl className="stat-list"><div className="stat-row"><dt>Power source</dt><dd>{power && power.status !== "unknown" ? power.ac_connected ? "AC connected" : "Battery" : "Unavailable"}</dd></div>
        <div className="stat-row"><dt>Battery status</dt><dd>{power?.status ?? "—"}</dd></div>
        <div className="stat-row"><dt>TLP service</dt><dd>{power ? power.tlp_active ? "Active" : "Inactive" : "—"}</dd></div></dl>
    </section>
    <section className="panel-card system-details">
      <h3>Sensor details</h3><div className="sensor-columns">{[["CPU", sensors?.cpu], ["GPU", sensors?.gpu]] .map(([title, readings]) =>
        <div key={title as string}><h4>{title as string}</h4><dl className="stat-list">{(readings as TemperatureReading[] | undefined)?.map(r =>
          <div className="stat-row" key={r.label}><dt>{r.label}</dt><dd>{formatTemperature(r.celsius, unit)}</dd></div>)}</dl></div>)}</div>
      <p className="panel-hint">{usage ? `Uptime ${formatUptime(usage.uptime_secs)} · Load ${usage.load_avg.map(v => v.toFixed(2)).join(" / ")}` : "Waiting for readings"}</p>
      {stats.error && <p className="error-text" role="status">{stats.error}</p>}
    </section>
    {action.message && <p className={`action-message ${action.error ? "error-text" : "success-text"}`} role="status">{action.message}</p>}
    {confirmFan && <Modal title="Confirm fixed 30% fan speed" onClose={() => setConfirmFan(false)}
      footer={<div className="button-row"><button onClick={() => setConfirmFan(false)}>Cancel</button><button className="danger-button" onClick={() => { setConfirmFan(false); void fan("silent"); }}>Request fixed 30%</button></div>}>
      <p>This requests a fixed 30% speed from NBFC, not a temperature-aware quiet curve. It can reduce cooling under load.</p>
      <p>Only proceed with a verified NBFC profile and thermal monitoring. Automatic returns control to NBFC’s configured curve.</p>
    </Modal>}
    {tlp !== null && <Modal title="TLP details" onClose={() => setTlp(null)}><pre>{tlp}</pre></Modal>}
  </div>;
}
