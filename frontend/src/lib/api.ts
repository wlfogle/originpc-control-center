import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type { ConnectionStatus, EffectName, FanModeName, LightingStatus, PowerInfo, PowerProfileName, Profile, ProfilesIndex, SensorSnapshot, SystemStatsEvent, SystemUsage } from "../types";
import { MOCK_CONNECTION_STATUS, mockPowerInfo, mockSensorSnapshot, mockSystemUsage } from "./mockData";
import { hexToColor, parseProfile, type LightingPreset } from "./uiModel";

export const isPreview = !isTauri();
let previewLighting: LightingStatus = { running: false, stopping: false, effect: null, speed: 5, brightness: 100, error: null };
let previewEngine = false;
export const getConnectionStatus = (): Promise<ConnectionStatus> => isPreview ? Promise.resolve(MOCK_CONNECTION_STATUS) : invoke("get_connection_status");
export const getSensorSnapshot = (): Promise<SensorSnapshot> => isPreview ? Promise.resolve(mockSensorSnapshot()) : invoke("get_sensor_snapshot");
export const getPowerInfo = (): Promise<PowerInfo> => isPreview ? Promise.resolve(mockPowerInfo()) : invoke("get_power_info");
export const getSystemUsage = (): Promise<SystemUsage> => isPreview ? Promise.resolve(mockSystemUsage()) : invoke("get_system_usage");
export const getLightingStatus = (): Promise<LightingStatus> => isPreview ? Promise.resolve({ ...previewLighting }) : invoke("get_lighting_status");
export async function applyLightingScene(preset: LightingPreset): Promise<void> {
  if (isPreview) { previewLighting = { ...previewLighting, running: false, stopping: false, effect: null, error: null, brightness: preset.brightness }; return; }
  const colors = Object.fromEntries(Object.entries(preset.colors).map(([key, hex]) => [key, hexToColor(hex)]));
  await invoke("set_lighting_scene", { colors, brightness: preset.brightness });
}
export async function startEffect(effect: EffectName, speed: number, brightness: number, hex: string): Promise<void> {
  if (isPreview) { previewLighting = { running: true, stopping: false, effect, speed, brightness, error: null }; return; }
  await invoke("start_effect", { effect, speed, brightness, color: hexToColor(hex) });
}
export async function stopEffect(): Promise<void> {
  if (isPreview) { previewLighting = { ...previewLighting, running: false, stopping: false, effect: null, error: null }; return; }
  await invoke("stop_effect");
}
export async function getTlpStats(): Promise<string> {
  return isPreview ? "Browser preview — no TLP process was invoked." : invoke("get_tlp_stats");
}
export async function setPowerProfile(profile: PowerProfileName): Promise<void> {
  if (!isPreview) await invoke("set_power_profile", { profile });
}
export async function setFanMode(mode: FanModeName): Promise<void> {
  if (!isPreview) await invoke("set_fan_mode", { mode });
}
export async function listenSystemStats(callback: (payload: SystemStatsEvent) => void): Promise<UnlistenFn> {
  if (isPreview) {
    const timer = setInterval(() => callback({ sensors: mockSensorSnapshot(), power: mockPowerInfo(), usage: mockSystemUsage() }), 2000);
    return () => clearInterval(timer);
  }
  return listen<SystemStatsEvent>("system-stats", event => callback(event.payload));
}

interface PreviewStore { active: string | null; profiles: Profile[] }
function previewStore(): PreviewStore {
  const raw = localStorage.getItem("occ-preview-profiles");
  if (!raw) return { active: null, profiles: [] };
  const store = JSON.parse(raw) as PreviewStore;
  if (!Array.isArray(store.profiles) || store.profiles.length > 12) throw new Error("Invalid browser preview profile store");
  return { active: store.active, profiles: store.profiles.map(parseProfile) };
}
function writePreview(store: PreviewStore) { localStorage.setItem("occ-preview-profiles", JSON.stringify(store)); }
export async function listProfiles(): Promise<ProfilesIndex> {
  if (!isPreview) return invoke("list_flexikey_profiles");
  const store = previewStore(); return { active_profile: store.active, profiles: store.profiles.map(p => p.name) };
}
export async function getProfile(name: string): Promise<Profile> {
  if (!isPreview) return invoke("get_flexikey_profile", { name });
  const profile = previewStore().profiles.find(p => p.name === name);
  if (!profile) throw new Error("Unknown profile");
  return structuredClone(profile);
}
export async function saveProfile(profile: Profile): Promise<void> {
  const clean = parseProfile(profile);
  if (!isPreview) return invoke("save_flexikey_profile", { profile: clean });
  const store = previewStore(); const i = store.profiles.findIndex(p => p.name === clean.name);
  if (i < 0) { if (store.profiles.length >= 12) throw new Error("Maximum 12 profiles"); store.profiles.push(clean); }
  else store.profiles[i] = clean;
  writePreview(store);
}
export async function renameProfile(name: string, newName: string): Promise<void> {
  if (!isPreview) return invoke("rename_flexikey_profile", { name, newName });
  const store = previewStore(); const p = store.profiles.find(p => p.name === name);
  if (!p || store.profiles.some(p => p.name === newName)) throw new Error("Unknown source or duplicate profile name");
  parseProfile({ ...p, name: newName }); p.name = newName;
  if (store.active === name) store.active = newName;
  writePreview(store);
}
export async function deleteProfile(name: string): Promise<void> {
  if (!isPreview) return invoke("delete_flexikey_profile", { name });
  const store = previewStore(); store.profiles = store.profiles.filter(p => p.name !== name);
  if (store.active === name) store.active = null; writePreview(store);
}
export async function activateProfile(name: string): Promise<void> {
  if (!isPreview) return invoke("set_active_flexikey_profile", { name });
  const store = previewStore(); if (!store.profiles.some(p => p.name === name)) throw new Error("Unknown profile");
  store.active = name; writePreview(store);
}
export async function engineStatus(): Promise<boolean> { return isPreview ? previewEngine : invoke("get_flexikey_status"); }
export async function setEngine(enabled: boolean): Promise<void> {
  if (!isPreview) return invoke(enabled ? "start_flexikey_engine" : "stop_flexikey_engine");
  const store = previewStore();
  if (enabled && !store.profiles.some(p => p.name === store.active && Object.keys(p.mappings).length)) throw new Error("Activate a profile with mappings first");
  previewEngine = enabled;
}
