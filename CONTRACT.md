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
- `start_effect(effect: "wave" | "breathing" | "rainbow", speed: number) -> void`.
- `stop_effect() -> void`.

Effect replacement/stopping requests cooperative cancellation, waits
up to two seconds, then clears the keyboard. A genuinely blocked HID
write cannot be interrupted by aborting its parent Tokio task.

## System information and controls

- `get_sensor_snapshot() -> SensorSnapshot`.
- `get_power_info() -> PowerInfo`.
- `get_system_usage() -> SystemUsage`.
- `get_tlp_stats() -> string`: output of `tlp-stat -s`.
- `set_power_profile(profile: "performance" | "balanced" | "power_save") -> void`:
  maps to `sudo -n tlp ac`, `sudo -n tlp start`, or `sudo -n tlp bat`,
  respectively; requires separately configured privileges.
- `set_fan_mode(mode: "auto" | "silent") -> void`: maps to
  `nbfc set -a` or `nbfc set -s 30`, respectively.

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

## Flexikey

- `list_flexikey_profiles() -> { active_profile: string | null, profiles: string[] }`.
- `get_flexikey_profile(name: string) -> Profile`.
- `save_flexikey_profile(profile: Profile) -> void`.
- `delete_flexikey_profile(name: string) -> void`.
- `set_active_flexikey_profile(name: string) -> void`.
- `capture_next_key() -> string`: reads a keyboard event and returns
  an evdev name such as `KEY_F13`; this waits for real input.
- `start_flexikey_engine() -> void` / `stop_flexikey_engine() -> void`:
  grabs/releases the source keyboard and manages a uinput device.

Profiles use `~/.config/originpc-control-center/flexikey/`:
`profiles.json` holds `{ active_profile, profiles }`; each profile file
holds `{ name: string, mappings: Record<string, Action> }`.
An `Action` is `{ type: "remap", target: string }`,
`{ type: "combo", keys: string[] }`, `{ type: "text", text: string }`,
`{ type: "launch", command: string }`, or `{ type: "disabled" }`.
Keys/targets use evdev names. Launch actions execute user commands;
profiles must be trusted.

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
the real desktop app invokes backend commands.
