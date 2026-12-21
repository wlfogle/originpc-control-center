# Tauri command/event contract

Current interface between `frontend/` and `src-tauri/src/lib.rs`.
Rust serde types are mirrored in `frontend/src/types.ts`; update both
sides and this document together when changing a shape or signature.
These commands are implemented, not a future scaffold.

Commands return `Result<T, String>` on Rust's side. Rejected commands
surface a string error through Tauri. Filesystem/device operations use
`tokio::task::spawn_blocking` from async commands; do not add blocking
device I/O directly to the webview thread.

## Connection and RGB

- `get_connection_status() -> { connected: bool, device_path: string | null, error: string | null }`.
  A successful connection supplies a path and null error; disconnection
  supplies a null path and diagnostic error. Discovery opens only USB HID
  controller `048d:8910`, identified through `/sys/class/hidraw`.
- `set_key_color(key: string, r: u8, g: u8, b: u8) -> void`.
- `set_group_color(group: string, r: u8, g: u8, b: u8) -> void`.
  Group/key names come from `hw/src/keymap.rs`.
- `clear_all_keys() -> void`.
- `set_lighting_scene(colors: Record<string, { r: u8, g: u8, b: u8 }>, brightness: u8) -> void`.
  Replaces the full scene; unspecified keys are off. Brightness is 0–100.
  All key names/parameters are checked before any cancellation or write.
- `get_lighting_status() -> { running: bool, stopping: bool, effect: string | null, speed: number, brightness: number, error: string | null }`.
  Reads application-owned state without opening/writing a device. This
  is not firmware RGB readback; a completed/failed effect may retain its
  name with `running: false`. Device/task errors are returned in `error`.
- `start_effect(effect: "wave" | "breathing" | "rainbow" | "scan" | "blink" | "random" | "snake", speed: number, brightness?: u8, color?: { r: u8, g: u8, b: u8 }) -> void`.
  Speed must be finite and 0.1–10; defaults are brightness 100 and orange.
  The first frame must succeed before Start acknowledges success.
  Breath, Scan, Blink and Snake use the supplied color; other effects
  generate their own spectrum.
- `stop_effect() -> void`.

All GUI/tray scene/effect/clear operations use one serialized lighting
owner. Legacy single-key/group commands update its remembered static
palette and cancel any animation; a complete scene replaces that palette.
Effect replacement/stopping requests cooperative cancellation and waits
up to two seconds. A timed-out effect handle is retained: no replacement
write or clear is issued until it actually finishes. A genuinely blocked
HID write cannot be interrupted by aborting its parent Tokio task.
Stop/Clear then performs a forced clear. Static scenes and effect frames
use brightness scaling without changing the RGB packet format.

## System information and controls

- `get_sensor_snapshot() -> SensorSnapshot`.
- `get_power_info() -> PowerInfo`.
- `get_system_usage() -> SystemUsage`.
- `get_tlp_stats() -> string`: output of `tlp-stat -s`.
- `set_power_profile(profile: "performance" | "balanced" | "power_save") -> void`:
  maps to `sudo -n tlp ac`, `sudo -n tlp start`, or `sudo -n tlp bat`,
  respectively; requires separately configured privileges.
- `set_fan_mode(mode: "auto" | "maximum" | "silent") -> void`: maps to
  `nbfc set -a`, `nbfc set -s 100`, or `nbfc set -s 30`, respectively.
  The UI labels the latter Fixed 30% and requires confirmation.

`SensorSnapshot = { cpu, gpu, nvme, fans_rpm: TemperatureReading[] }`,
where each field is an array and
`TemperatureReading = { label: string, celsius: number }`.
The legacy `fans_rpm[].celsius` field contains RPM, not degrees.

`PowerInfo = { battery_percent: number, ac_connected: bool,
status: string, tlp_active: bool }`.

`SystemUsage` contains numeric `cpu_percent`, `memory_percent`,
`memory_used_gb`, `memory_total_gb`, `disk_percent`, `disk_used_gb`,
`disk_total_gb`, `uptime_secs`, and a three-number `load_avg` array.

The backend emits `system-stats` approximately every two seconds with
`{ sensors: SensorSnapshot, power: PowerInfo, usage: SystemUsage }`.
The on-demand getters remain available.
The frontend labels streaming, polled, stale/unavailable and preview
data separately. It catches subscription failures and does not overlap
fallback polls. Temperature conversion is display-only; backend values
and thresholds remain Celsius.

## Flexikey

- `list_flexikey_profiles() -> { active_profile: string | null, profiles: string[] }`.
- `get_flexikey_profile(name: string) -> Profile`.
- `save_flexikey_profile(profile: Profile) -> void`.
- `rename_flexikey_profile(name: string, newName: string) -> void`.
  Tauri argument spelling is camelCase; preserves mappings and active
  selection and refuses duplicate/aliased target filenames.
- `delete_flexikey_profile(name: string) -> void`.
- `set_active_flexikey_profile(name: string) -> void`.
- `capture_next_key() -> string`: reads a keyboard event and returns
  an evdev name such as `KEY_F13`; this waits for real input.
- `start_flexikey_engine() -> void` / `stop_flexikey_engine() -> void`:
  grabs/releases the source keyboard and manages a uinput device.
- `get_flexikey_status() -> bool`: reports a live engine thread rather
  than inferring state from a frontend button.

Profiles use `~/.config/originpc-control-center/flexikey/`:
`profiles.json` holds `{ active_profile, profiles }`; each profile file
holds `{ name: string, mappings: Record<string, Action> }`.
An `Action` is `{ type: "remap", target: string }`,
`{ type: "combo", keys: string[] }`, `{ type: "text", text: string }`,
`{ type: "launch", command: string }`, or `{ type: "disabled" }`.
Keys/targets use evdev names. Launch actions execute user commands;
profiles must be trusted. Backend validation rejects unsupported evdev
codes, empty/oversized combinations, unsupported text, invalid launch
arguments, reserved/unsafe names and filename collisions. The frontend
provides structural import review; the backend remains authoritative for
exact key codes/command syntax. Individual storage writes are atomic and
corrupt indexes are errors, never silently replaced with empty indexes.
The index remains limited to 12 profiles. Imports use normal profile
validation/persistence, with explicit UI replacement confirmation and
without automatic activation or input grabbing.

## Hotkey OSD and lid monitor

The backend discovers the `Clevo WMI Hotkeys` input device by name.
Recognized key-down events emit `hotkey-event` to the `osd` window with
`{ key: string, label: string, icon: string }`. The window is shown and
hidden about 1.5 seconds after the latest event. This reports hotkeys;
it does not itself implement every firmware action.

The separate `occ-lid-monitor` binary is not a Tauri command.
With no arguments it monitors lid state; `--clear-once` writes a single
keyboard-clear pass and exits. See `README.md` for access and fallback
limitations before enabling its optional user service.

## Browser preview

Outside a Tauri webview, the frontend's API wrappers use sample data and
simulated controls. That preview is distinct from hardware verification;
the real desktop app invokes backend commands. Preview Flexikey profiles
live only in browser local storage. The browser preview never reads or
writes native profile files, input devices, fan settings or TLP.
