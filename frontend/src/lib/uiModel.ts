import { KEY_NAMES } from "./keyboardData.ts";
import type { Action, EffectName, Profile, TemperatureUnit } from "../types";

export interface LightingPreset {
  version: 1;
  name: string;
  brightness: number;
  colors: Record<string, string>;
}
export const EFFECTS: { id: EffectName; label: string; description: string }[] = [
  { id: "wave", label: "Wave", description: "Spectrum across the keyboard" },
  { id: "breathing", label: "Breath", description: "Pulse your selected color" },
  { id: "scan", label: "Scan", description: "A moving column of light" },
  { id: "blink", label: "Blink", description: "Alternate on and off" },
  { id: "random", label: "Random", description: "Changing per-key spectrum" },
  { id: "snake", label: "Snake", description: "A trail across mapped keys" },
  { id: "rainbow", label: "Rainbow", description: "Flowing spectrum gradient" },
];

export function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
export function validName(name: unknown): name is string {
  return typeof name === "string" && name === name.trim() && new TextEncoder().encode(name).length <= 64
    && /^[\p{L}\p{N} _-]+$/u.test(name) && name.toLowerCase() !== "profiles";
}
export function hexToColor(hex: string): { r: number; g: number; b: number } {
  if (!/^#[0-9a-f]{6}$/i.test(hex)) throw new Error("Use a six-digit hex color");
  return { r: parseInt(hex.slice(1, 3), 16), g: parseInt(hex.slice(3, 5), 16), b: parseInt(hex.slice(5, 7), 16) };
}
export function scaleHex(hex: string, brightness: number): string {
  const { r, g, b } = hexToColor(hex);
  return "#" + [r, g, b].map(v => Math.round(v * Math.max(0, Math.min(100, brightness)) / 100).toString(16).padStart(2, "0")).join("");
}
export function parseLightingPreset(value: unknown): LightingPreset {
  if (!record(value) || value.version !== 1 || !validName(value.name)
    || !Number.isInteger(value.brightness) || (value.brightness as number) < 0 || (value.brightness as number) > 100
    || !record(value.colors) || Object.keys(value.colors).length > KEY_NAMES.length) {
    throw new Error("Invalid native lighting preset");
  }
  for (const [key, hex] of Object.entries(value.colors)) {
    if (!KEY_NAMES.includes(key) || typeof hex !== "string") throw new Error(`Invalid preset key: ${key}`);
    hexToColor(hex);
  }
  return { version: 1, name: value.name, brightness: value.brightness as number, colors: { ...value.colors } as Record<string, string> };
}
const keySyntax = (v: unknown): v is string => typeof v === "string" && /^KEY_[A-Z0-9_]{1,40}$/.test(v);
export function parseProfile(value: unknown): Profile {
  if (!record(value) || !validName(value.name) || !record(value.mappings) || Object.keys(value.mappings).length > 248) {
    throw new Error("Invalid profile name or mappings");
  }
  const mappings: Record<string, Action> = {};
  for (const [source, action] of Object.entries(value.mappings)) {
    if (!keySyntax(source) || !record(action)) throw new Error(`Invalid key/action: ${source}`);
    switch (action.type) {
      case "remap":
        if (!keySyntax(action.target)) throw new Error("Invalid remap target");
        mappings[source] = { type: "remap", target: action.target }; break;
      case "combo":
        if (!Array.isArray(action.keys) || action.keys.length < 1 || action.keys.length > 16 || !action.keys.every(keySyntax)) throw new Error("Combos need 1–16 key names");
        mappings[source] = { type: "combo", keys: [...action.keys] }; break;
      case "text":
        if (typeof action.text !== "string" || action.text.length > 4096 || /[^\x20-\x7e\n]/.test(action.text)) throw new Error("Text supports printable ASCII and newlines (4096 characters maximum)");
        mappings[source] = { type: "text", text: action.text }; break;
      case "launch":
        if (typeof action.command !== "string" || !action.command.trim() || action.command.length > 4096 || action.command.includes("\0")) throw new Error("Enter an executable and arguments");
        mappings[source] = { type: "launch", command: action.command }; break;
      case "disabled": mappings[source] = { type: "disabled" }; break;
      default: throw new Error("Unknown mapping action");
    }
  }
  // The backend additionally checks actual evdev codes and parses launch arguments.
  return { name: value.name, mappings };
}
export function formatTemperature(celsius: number | undefined, unit: TemperatureUnit): string {
  if (celsius === undefined || !Number.isFinite(celsius)) return "—";
  return `${(unit === "F" ? celsius * 9 / 5 + 32 : celsius).toFixed(1)}°${unit}`;
}
export function readSaved<T>(key: string, fallback: T, validate: (value: unknown) => value is T): T {
  try { const value: unknown = JSON.parse(localStorage.getItem(key) ?? "null"); return validate(value) ? value : fallback; }
  catch { return fallback; }
}
export function saveLocal(key: string, value: unknown): void { localStorage.setItem(key, JSON.stringify(value)); }
export function downloadJson(name: string, value: unknown): void {
  const url = URL.createObjectURL(new Blob([JSON.stringify(value, null, 2)], { type: "application/json" }));
  const a = document.createElement("a"); a.href = url; a.download = `${name}.json`; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export async function readJsonFile(file: File): Promise<unknown> {
  if (file.size > 256 * 1024) throw new Error("Import files must be smaller than 256 KiB");
  return JSON.parse(await file.text()) as unknown;
}
