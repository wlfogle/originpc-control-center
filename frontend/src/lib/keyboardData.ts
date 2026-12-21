// Mirrors `hw/src/keymap.rs`'s `KEYBOARD_MAP` and `KEY_GROUPS`. This is a
// plain UI-only data file (there is no "list keys/groups" command in
// CONTRACT.md), used to populate the RGB Control tab's group buttons and
// per-key picker. The actual protocol index lookup and validation always
// happens in Rust (`RgbController::set_key_color`/`set_group_color`) - if a
// name here were ever wrong, the backend would reject it with an
// `UnknownKey`/`UnknownGroup` error rather than silently misbehaving.
// If `hw/src/keymap.rs` ever changes, update this file to match.

export interface KeyGroupOption {
  id: string;
  label: string;
}

export const KEY_GROUPS: KeyGroupOption[] = [
  { id: "all_keys", label: "All Keys" },
  { id: "wasd", label: "WASD" },
  { id: "arrow_keys", label: "Arrow Keys" },
  { id: "function_keys", label: "Function Keys (F1-F12)" },
  { id: "numbers", label: "Number Row" },
  { id: "letters", label: "Letters" },
  { id: "keypad", label: "Numeric Keypad" },
  { id: "modifiers", label: "Modifiers" },
  { id: "spacebar", label: "Spacebar" },
  { id: "navigation", label: "Navigation Cluster" },
];

// Logical presentation, not a newly inferred hardware address map.
export const KEY_ROWS: string[][] = [
  ["esc", "f1", "f2", "f3", "f4", "f5", "f6", "f7", "f8", "f9", "f10", "f11", "f12", "prtsc", "scroll", "pause"],
  ["`", "1", "2", "3", "4", "5", "6", "7", "8", "9", "0", "-", "=", "backspace"],
  ["tab", "q", "w", "e", "r", "t", "y", "u", "i", "o", "p", "[", "]", "\\"],
  ["caps", "a", "s", "d", "f", "g", "h", "j", "k", "l", ";", "'", "enter"],
  ["lshift", "z", "x", "c", "v", "b", "n", "m", ",", ".", "/", "rshift", "up"],
  ["lctrl", "fn", "super", "lalt", "space_left", "space_center", "space", "space_far_right", "ralt", "menu", "rctrl", "left", "down", "right"],
  ["home", "ins", "pgup"],
  ["del", "end", "pgdn"],
  ["numlock", "kp_divide", "kp_multiply", "kp_minus"],
  ["kp_7", "kp_8", "kp_9", "kp_plus"],
  ["kp_4", "kp_5", "kp_6"],
  ["kp_1", "kp_2", "kp_3", "kp_enter"],
  ["kp_0", "kp_period"],
];
export const KEY_LABELS: Record<string, string> = {
  backspace: "Back", caps: "Caps", enter: "Enter", lshift: "Shift", rshift: "Shift",
  lctrl: "Ctrl", rctrl: "Ctrl", lalt: "Alt", ralt: "Alt", super: "Super",
  space_left: "Space L", space_center: "Space C", space: "Space", space_far_right: "Space R",
  kp_divide: "Num /", kp_multiply: "Num *", kp_minus: "Num −", kp_plus: "Num +",
  kp_enter: "Num ↵", kp_period: "Num .", numlock: "Num", prtsc: "PrtSc",
  up: "↑", left: "←", down: "↓", right: "→",
};
const SPECIAL_EVDEV: Record<string, string> = {
  esc: "ESC", prtsc: "SYSRQ", scroll: "SCROLLLOCK", pause: "PAUSE", home: "HOME", ins: "INSERT",
  pgup: "PAGEUP", pgdn: "PAGEDOWN", del: "DELETE", end: "END", "`": "GRAVE", "-": "MINUS", "=": "EQUAL",
  backspace: "BACKSPACE", numlock: "NUMLOCK", kp_divide: "KPSLASH", kp_multiply: "KPASTERISK", kp_minus: "KPMINUS",
  tab: "TAB", "[": "LEFTBRACE", "]": "RIGHTBRACE", "\\": "BACKSLASH", kp_plus: "KPPLUS",
  caps: "CAPSLOCK", ";": "SEMICOLON", "'": "APOSTROPHE", enter: "ENTER",
  lshift: "LEFTSHIFT", rshift: "RIGHTSHIFT", ",": "COMMA", ".": "DOT", "/": "SLASH",
  lctrl: "LEFTCTRL", rctrl: "RIGHTCTRL", lalt: "LEFTALT", ralt: "RIGHTALT", super: "LEFTMETA", menu: "COMPOSE",
  space_left: "SPACE", space_center: "SPACE", space: "SPACE", space_far_right: "SPACE",
  left: "LEFT", right: "RIGHT", up: "UP", down: "DOWN", kp_enter: "KPENTER", kp_period: "KPDOT",
};
export function evdevName(key: string): string | null {
  if (key === "fn") return null; // Firmware Fn is outside this engine's registered keycode range.
  if (/^kp_[0-9]$/.test(key)) return `KEY_KP${key.slice(-1)}`;
  return `KEY_${SPECIAL_EVDEV[key] ?? key.toUpperCase()}`;
}
export function groupKeys(group: string): string[] {
  const sets: Record<string, string[]> = {
    all_keys: KEY_NAMES, wasd: ["w", "a", "s", "d"], arrow_keys: ["up", "left", "down", "right"],
    function_keys: KEY_NAMES.filter(k => /^f[0-9]+$/.test(k)),
    numbers: ["`", "1", "2", "3", "4", "5", "6", "7", "8", "9", "0", "-", "="],
    letters: KEY_NAMES.filter(k => /^[a-z]$/.test(k)), keypad: KEY_NAMES.filter(k => k.startsWith("kp_") || k === "numlock"),
    modifiers: ["lshift", "rshift", "lctrl", "rctrl", "lalt", "ralt", "fn", "super", "menu", "caps"],
    spacebar: ["space_left", "space_center", "space", "space_far_right"], navigation: ["ins", "home", "pgup", "del", "end", "pgdn"],
  };
  return [...(sets[group] ?? [])];
}

// Every key name accepted by `set_key_color`, in physical-layout order.
export const KEY_NAMES: string[] = [
  "esc",
  "f1", "f2", "f3", "f4", "f5", "f6", "f7", "f8", "f9", "f10", "f11", "f12",
  "prtsc", "scroll", "pause",
  "home", "ins", "pgup", "pgdn", "del", "end",
  "`", "1", "2", "3", "4", "5", "6", "7", "8", "9", "0", "-", "=", "backspace",
  "numlock", "kp_divide", "kp_multiply", "kp_minus",
  "tab", "q", "w", "e", "r", "t", "y", "u", "i", "o", "p", "[", "]", "\\",
  "kp_7", "kp_8", "kp_9", "kp_plus",
  "caps", "a", "s", "d", "f", "g", "h", "j", "k", "l", ";", "'", "enter",
  "kp_4", "kp_5", "kp_6",
  "lshift", "z", "x", "c", "v", "b", "n", "m", ",", ".", "/", "rshift", "up",
  "kp_1", "kp_2", "kp_3", "kp_enter",
  "lctrl", "fn", "super", "lalt", "space_left", "space_center", "space", "space_far_right",
  "ralt", "menu", "rctrl", "left", "down", "right",
  "kp_0", "kp_period",
];
