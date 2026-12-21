import test from "node:test";
import assert from "node:assert/strict";
import { KEY_NAMES, KEY_ROWS, evdevName, groupKeys } from "../src/lib/keyboardData.ts";
import { EFFECTS, formatTemperature, hexToColor, parseLightingPreset, parseProfile, readSaved, scaleHex, validName } from "../src/lib/uiModel.ts";

test("visual keyboard covers every mapped key once", () => {
  const keys = KEY_ROWS.flat();
  assert.equal(new Set(keys).size, keys.length);
  assert.deepEqual([...keys].sort(), [...KEY_NAMES].sort());
});
test("all named group selections reference real mapped keys", () => {
  for (const id of ["all_keys", "wasd", "arrow_keys", "function_keys", "numbers", "letters", "keypad", "modifiers", "spacebar", "navigation"])
    assert.ok(groupKeys(id).every(k => KEY_NAMES.includes(k)));
  assert.deepEqual(groupKeys("wasd"), ["w", "a", "s", "d"]);
  assert.equal(groupKeys("spacebar").length, 4);
  assert.deepEqual(groupKeys("unknown"), []);
});
test("mapped keys use evdev names, not HID protocol addresses", () => {
  assert.equal(evdevName("a"), "KEY_A");
  assert.equal(evdevName("kp_7"), "KEY_KP7");
  assert.equal(evdevName("space_left"), "KEY_SPACE");
  assert.equal(evdevName("prtsc"), "KEY_SYSRQ");
  assert.equal(evdevName("fn"), null);
});
test("display scaling preserves hue and rejects malformed hex", () => {
  assert.deepEqual(hexToColor("#ff6401"), { r: 255, g: 100, b: 1 });
  assert.equal(scaleHex("#ff6401", 50), "#803201");
  assert.equal(scaleHex("#ff6401", 0), "#000000");
  assert.equal(scaleHex("#ff6401", 100), "#ff6401");
  assert.throws(() => hexToColor("#fff"));
  assert.throws(() => hexToColor("invalid"));
});
test("temperature units default to display-only conversion and handle missing data", () => {
  assert.equal(formatTemperature(0, "F"), "32.0°F");
  assert.equal(formatTemperature(25, "C"), "25.0°C");
  assert.equal(formatTemperature(undefined, "F"), "—");
  assert.equal(formatTemperature(NaN, "C"), "—");
});
test("lighting preset import validates schema, keys, brightness and colors", () => {
  const preset = { version: 1, name: "Work", brightness: 75, colors: { a: "#abcdef" } };
  assert.deepEqual(parseLightingPreset(preset), preset);
  for (const patch of [{ version: 2 }, { brightness: 101 }, { brightness: 1.5 }, { name: "../x" },
    { colors: { unknown: "#000000" } }, { colors: { a: "#xxx" } }, { colors: [] }])
    assert.throws(() => parseLightingPreset({ ...preset, ...patch }));
  const parsed = parseLightingPreset(preset);
  parsed.colors.a = "#000000";
  assert.equal(preset.colors.a, "#abcdef");
});
test("all implemented software effects have unique selectors", () => {
  assert.equal(EFFECTS.length, 7);
  assert.equal(new Set(EFFECTS.map(e => e.id)).size, 7);
});
test("profile names cannot escape or overwrite the index", () => {
  for (const name of ["", "profiles", "Profiles", "../test", " a", "a ", "x".repeat(65)]) assert.equal(validName(name), false);
  assert.equal(validName("Gaming 1"), true);
});
test("native profile import supports all implemented actions", () => {
  const profile = { name: "Work", mappings: {
    KEY_A: { type: "remap", target: "KEY_B" }, KEY_C: { type: "combo", keys: ["KEY_LEFTCTRL", "KEY_C"] },
    KEY_D: { type: "text", text: "Hello\nworld!" }, KEY_E: { type: "launch", command: "gnome-terminal" },
    KEY_F: { type: "disabled" },
  } };
  assert.deepEqual(parseProfile(profile), profile);
});
test("malformed profile actions are rejected without running anything", () => {
  for (const action of [{ type: "unknown" }, { type: "remap", target: "not a key" }, { type: "combo", keys: [] },
    { type: "combo", keys: Array(17).fill("KEY_A") }, { type: "text", text: "😀" }, { type: "launch", command: "" }])
    assert.throws(() => parseProfile({ name: "Work", mappings: { KEY_A: action } }));
  assert.throws(() => parseProfile({ name: "Work", mappings: { "../escape": { type: "disabled" } } }));
});
test("invalid or inaccessible local storage falls back safely", () => {
  const old = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  try {
    Object.defineProperty(globalThis, "localStorage", { configurable: true, writable: true, value: { getItem: () => "{broken" } });
    assert.equal(readSaved("unit", "F", v => v === "C" || v === "F"), "F");
    globalThis.localStorage = { getItem: () => { throw new Error("denied"); } };
    assert.equal(readSaved("unit", "F", v => v === "C" || v === "F"), "F");
    globalThis.localStorage = { getItem: () => '"C"' };
    assert.equal(readSaved("unit", "F", v => v === "C" || v === "F"), "C");
  } finally {
    if (old === undefined) delete globalThis.localStorage; else Object.defineProperty(globalThis, "localStorage", old);
  }
});
