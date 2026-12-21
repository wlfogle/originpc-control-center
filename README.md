# OriginPC Control Center for Linux

Unofficial, community-developed Rust/Tauri control center for the **OriginPC
EON17-X v2 (Clevo X370SNx)** with the **ITE RGB controller USB `048d:8910`**.
Not affiliated with or endorsed by Origin PC, Clevo, or ITE.

This is not a universal OriginPC driver. Other laptop models, keyboard
layouts, and controllers are unverified. RGB discovery checks the USB HID
identity in sysfs before opening a device; there is no arbitrary
`/dev/hidraw0` fallback. Unsupported devices remain disconnected.

## Features and limits

- Windows-inspired System / LED Keyboard / Flexikey navigation and a
  dark/green dashboard for CPU, GPU temperatures, memory, storage, fans,
  battery, and uptime. Missing readings remain unavailable, not zero.
- A visual multi-select keyboard, named key groups, four spacebar lighting
  zones, color previews, explicit Apply, and software brightness scaling.
- Wave, Breath, Scan, Blink, Random, Snake, and Rainbow software effects.
  Effect status comes from the backend, survives page changes, and reports
  device errors. Manual scene changes stop the previous effect first.
- Up to 24 named lighting presets with reviewed native JSON import/export.
  Presets and editor drafts are stored in the webview's local storage.
- Flexikey keyboard remapping, combinations, ASCII text, disable and
  executable-launch actions; up to 12 profiles with native JSON
  import/export/rename, import review and deletion confirmation.
- Saved Celsius/Fahrenheit preference (Fahrenheit default), keyboard
  navigation, focus-managed dialogs and responsive layouts.
- Optional Fn-hotkey OSD and standalone lid-close RGB monitor.
- Fan controls require separately configured **NBFC**. Automatic returns
  control to NBFC; Maximum requests 100%. "Fixed 30%" requests
  a fixed **30% fan speed**, not an automatically temperature-safe curve,
  and requires explicit confirmation in the UI.
  Do not use it without a verified NBFC profile and thermal monitoring.
- Power controls require separately installed **TLP** and administrator-
  reviewed authorization for exactly `sudo -n tlp ac`, `tlp bat`, and
  `tlp start`. The labels map to those TLP modes, not universal hardware
  performance presets. The UI labels them AC profile, Automatic and
  Battery profile. Highlighting means the last successful request in this
  app, not a firmware readback. Missing tools/permissions produce errors.

The source includes real hardware operations, not just a web mockup.
Running the frontend in an ordinary browser deliberately uses labeled
sample data; it does **not** validate the backend or control hardware.
The RGB protocol and Fn-hotkey driver were developed on the reference
machine. That historical testing does not certify every effect, service,
kernel version, or laptop model.

## Windows reference and remaining parity

The interface and workflows were informed by the EON17-X v2
[official Control Center download](https://support.originpc.com/hc/en-us/articles/28376528354445-EON17-Xv2-X370xxx-OR-9050019-NA-OR-905022-NA):
ControlCenter 3.0 Package v6.025, with Control Center 6.22.0.0, Fan Speed
Setting 6.18.0.0, LED Keyboard 3.98.0.0 and FnKey/OSD 6.25.2.0.
The supplied installer, app manifests, OEM configuration and bundled
manual screenshots were examined statically. This project contains
independently written UI/code, not vendor binaries, artwork or manuals.

This is a functional Linux counterpart, **not complete Windows hardware
parity**. The vendor manual itself makes support model-dependent.
The following still need a separately verified Linux interface and
hardware validation: Clevo CPU/GPU fan curves and offsets, firmware
Quiet/Entertainment/Performance modes, GPU switching, FlexiCharger
charging thresholds, boot-effect override, and CPU/GPU overclocking.
No guessed EC/ACPI writes or dummy controls are provided.
System-idle keyboard sleep, system-wide reactive Ripple, timed macros,
mouse macros and key-use statistics are also not implemented.

Lighting brightness and effects are software-generated over the existing
RGB packet protocol, not newly discovered firmware commands. The diagram
is a logical presentation of mapped LEDs, not a certification of every
physical keyboard layout. Native Linux profile JSON is not the proprietary
Windows profile format.

### Profile and input behavior

Painting, loading a preset or importing lighting JSON edits a draft.
**Apply to keyboard** sends it; changing effect settings requires
**Start/Update**. Reloading or switching pages does not start an effect or
replay stored hardware settings. **Clear/Stop** cancels the effect and
clears the keyboard.

Flexikey imports preview every mapping and require explicit confirmation;
replacing an existing profile is disclosed before saving. No import,
rename or edit automatically enables the engine. Select **Set active**,
then explicitly enable the engine to grab input. A running engine uses a
mapping snapshot: stop and start it to apply profile changes.
The UI's key selector does not record background keystrokes.
Disabling the engine cancels text playback between completed character
taps, rather than waiting for an entire long text macro to finish.

Flexikey storage uses atomic individual JSON writes, rejects reserved
names and filename aliases, and surfaces a corrupt index instead of
silently resetting it. New names allow letters, numbers, spaces,
underscores and hyphens (64 UTF-8 bytes maximum); `profiles` is reserved.
Actions are checked against the engine's registered evdev keycode range.
Text supports printable ASCII and newlines only. Launch actions execute
an executable with parsed arguments as your user; no shell is added
implicitly. Do not import untrusted launch actions.

## Build from source

Requirements: Linux, a current stable Rust toolchain, Node.js/npm, a C/C++
build toolchain, pkg-config, GTK 3, WebKitGTK 4.1, and Ayatana AppIndicator
development libraries. See the upstream [Tauri Linux prerequisites](https://v2.tauri.app/start/prerequisites/#linux)
for your distribution. No installation script runs automatically.
The dependency-free frontend tests require Node.js 22.18 or newer.

From the repository root:

```sh
npm --prefix frontend ci
npm --prefix frontend test
npm --prefix frontend run build
cargo build --workspace --locked
cargo test --workspace --locked
cargo clippy --workspace --all-targets --locked -- -D warnings
```

The frontend must be built before a plain Cargo production build because
the Tauri backend embeds `frontend/dist`. The GUI binary is
`target/debug/originpc-control-center`; do not launch it until you have
reviewed the hardware/access notes below. Run it as your regular desktop
user, **not root**.

For a development session or distribution bundles, install the Tauri 2
CLI separately if needed (`cargo install tauri-cli --version '^2' --locked`):

```sh
cargo tauri dev
cargo tauri build
```

The latter is configured to produce `.deb` and AppImage bundles, but
this repository does not claim prebuilt or tested distribution artifacts.
For a hardware-free UI preview only:

```sh
npm --prefix frontend run dev
```

For repeatable browser-only verification using an already installed,
recent Firefox (no extra test dependencies):

```sh
npm --prefix frontend run build
npm --prefix frontend run test:browser
```

The test serves production assets on a dynamically assigned loopback
port, uses an isolated headless Firefox profile, and exercises preview
data only. It never starts the Tauri desktop app, enables a real input
engine or writes hardware. Screenshots and a JSON receipt are saved to a
printed temporary directory. Set `FIREFOX_BIN` if Firefox is not on PATH.

## Hardware access and optional integration

### RGB

Check `lsusb` for USB `048d:8910` before configuring access.
`packaging/70-originpc-rgb.rules` grants access only to the active local
session using `uaccess`, rather than making every hidraw node writable.
An administrator can review and install it:

```sh
sudo install -m 0644 packaging/70-originpc-rgb.rules /etc/udev/rules.d/70-originpc-rgb.rules
sudo udevadm control --reload-rules
```

Log out and back in or reconnect the device for permissions to take
effect. An older `99-originpc-rgb.rules` granting `MODE="0666"` can
override this policy: have an administrator inspect and remove/replace
that old rule if present. Do not apply blanket `chmod`, grant global
input access, or run the GUI as root. The app distinguishes an unsupported
controller from denied access.

RGB uses unchanged 16-byte packets
`[0xCC, 0x01, key_index, r, g, b, 0x00 * 10]`; see `hw/src/rgb.rs`
and `hw/src/keymap.rs`. Do not broaden the USB allowlist or change the
packet/key map without validation on the target hardware.

### Optional components

- **Lid monitor:** `lid-monitor/` builds `occ-lid-monitor`. The optional
  user unit expects it at
  `~/.local/share/originpc-control-center/occ-lid-monitor`.
  Review `packaging/originpc-lid-monitor.service` before installing it
  under `~/.config/systemd/user/`; it is not enabled automatically.
  ACPI lid state is preferred. Fallbacks include display/session state
  and the legacy `/tmp/test_lid_closed` marker, so non-ACPI detections
  are not proof that the physical lid is closed.
- **Fn-hotkey OSD:** the optional `kernel/clevo-hotkeys/` GPL module
  exposes an input device named `Clevo WMI Hotkeys`. It enables Clevo WMI
  notifications when loaded. Installation needs a kernel-compatible
  build, administrator review, and potentially Secure Boot signing.
  The RGB udev rule does not grant access to this input device.
- **Flexikey:** requires access to the intended keyboard evdev device
  and `/dev/uinput`; it grabs and re-emits keyboard input. Granting those
  permissions can expose keystrokes or allow input injection. Do not
  import untrusted profiles: launch actions execute commands as your
  user. Profiles live under
  `$XDG_CONFIG_HOME/originpc-control-center/flexikey/`, or
  `~/.config/originpc-control-center/flexikey/` when XDG_CONFIG_HOME is unset.

No installer, kernel loader, input-permission policy, or automatic
privilege escalation is provided. Configure only the optional features
you understand and need.

## Development and known limitations

- `hw/`: shared GUI-independent RGB, key map, sensors, power, usage,
  and Flexikey implementation.
- `src-tauri/`: Tauri 2 backend, effects, fan control, tray, and OSD.
- `frontend/`: React/TypeScript/Vite UI.
- `lid-monitor/`, `kernel/clevo-hotkeys/`, `packaging/`: optional
  integrations described above.
- `CONTRACT.md`: current frontend/backend command and event interface.

Hardware I/O commands generally use blocking workers rather than the
webview thread. This is not a guarantee against driver hangs: a blocked
HID operation cannot be forcibly cancelled by aborting a Tokio task.
The effect-stop path has a two-second grace timeout. If a write remains
blocked, its task is retained and replacement lighting writes are refused
until it finishes; cancellation does not pretend to interrupt the kernel.
An initial/static write can also remain pending inside a blocking worker.
Graceful tray/signal exit requests cancellation and a serialized clear;
forced process termination cannot guarantee a final clear. CPU/GPU
overclocking is not implemented. Do not run two RGB writers against the
same controller, including a separately enabled lid monitor.

For compatibility reports, include the model/board, distribution, kernel,
USB ID, and exact error. Remove serial numbers, credentials, and private
profile commands before posting logs.

### Standalone verification (2026-12-21)

The frontend TypeScript/production build, locked Cargo workspace build,
all 37 Rust unit tests (25 shared hardware-library tests and 12 backend
tests), 11 frontend model tests, 34 Firefox preview assertions, and strict
all-target Clippy check passed. Browser checks cover effects, cross-page
Stop, imports, profile rename, malformed import rejection, dialog focus,
saved units/drafts, export payload and narrow layout. The discovery tests use
temporary sysfs fixtures to reject unrelated/malformed identities and
handle reordered device nodes without opening real HID devices.

Lighting orchestration tests use memory-only devices, including simulated
device failures and an intentionally stalled effect write. Profile tests
use temporary directories, not existing user profiles.

These checks did not launch the hardware-connected desktop GUI, install a udev rule, load/build the
kernel module, enable services, exercise real keyboard/fan/power controls,
or build distribution bundles. The existing installed app was not replaced.

## Provenance and licensing

Extracted with app-only history from
[`wlfogle/nexus-os`](https://github.com/wlfogle/nexus-os), path
`packages/originpc-control-center`, at source commit
`dc378d5a62256dfef76d8ccf23070280c20dab70`. History filtering changes
commit IDs; the extracted rewrite commit is
`704ca6e2a08548403adda671dbf3ec744d181864`. Earlier Python files remain
in the parent historical commit, not an `archive/legacy` branch here.
This does not establish which commit produced an already installed binary.

Application code is **MIT** (see `LICENSE`), consistent with its existing
Cargo workspace declaration. `kernel/clevo-hotkeys/` is separately
**GPL-2.0-or-later**, as declared by its SPDX header; see its `COPYING`.
Dependencies retain their respective licenses. Vendor/product names
identify compatibility and do not imply endorsement.
