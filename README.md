# OriginPC Control Center for Linux

Unofficial, community-developed Rust/Tauri control center for the **OriginPC
EON17-X (Clevo X370SNx)** with the **ITE RGB controller USB `048d:8910`**.
Not affiliated with or endorsed by Origin PC, Clevo, or ITE.

This is not a universal OriginPC driver. Other laptop models, keyboard
layouts, and controllers are unverified. RGB discovery checks the USB HID
identity in sysfs before opening a device; there is no arbitrary
`/dev/hidraw0` fallback. Unsupported devices remain disconnected.

## Features and limits

- Per-key/group RGB control, clear, and wave/breathing/rainbow effects.
- Sensor, battery, CPU, memory, disk, and uptime displays.
- Flexikey key remapping, combinations, text, and command-launch profiles.
- Optional Fn-hotkey OSD and standalone lid-close RGB monitor.
- Fan controls require separately configured **NBFC**. "Silent" requests
  a fixed **30% fan speed**, not an automatically temperature-safe curve.
  Do not use it without a verified NBFC profile and thermal monitoring.
- Power controls require separately installed **TLP** and administrator-
  reviewed authorization for exactly `sudo -n tlp ac`, `tlp bat`, and
  `tlp start`. The labels map to those TLP modes, not universal hardware
  performance presets. Missing tools/permissions produce errors.

The source includes real hardware operations, not just a web mockup.
Running the frontend in an ordinary browser deliberately uses labeled
sample data; it does **not** validate the backend or control hardware.
The RGB protocol and Fn-hotkey driver were developed on the reference
machine. That historical testing does not certify every effect, service,
kernel version, or laptop model.

## Build from source

Requirements: Linux, a current stable Rust toolchain, Node.js/npm, a C/C++
build toolchain, pkg-config, GTK 3, WebKitGTK 4.1, and Ayatana AppIndicator
development libraries. See the upstream [Tauri Linux prerequisites](https://v2.tauri.app/start/prerequisites/#linux)
for your distribution. No installation script runs automatically.

From the repository root:

```sh
npm --prefix frontend ci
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
  `~/.config/originpc-control-center/flexikey/`.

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
The effect-stop path has a two-second grace timeout, and a wedged
in-flight write remains a known limitation. CPU/GPU overclocking is not
implemented. Do not run two RGB writers against the same controller.

For compatibility reports, include the model/board, distribution, kernel,
USB ID, and exact error. Remove serial numbers, credentials, and private
profile commands before posting logs.

### Standalone verification (2026-12-21)

The frontend TypeScript/production build, locked Cargo workspace build,
all 25 Rust unit tests (18 shared hardware-library tests and 7 backend
tests), and strict all-target Clippy check passed. The discovery tests use
temporary sysfs fixtures to reject unrelated/malformed identities and
handle reordered device nodes without opening real HID devices.

These checks did not launch the GUI, install a udev rule, load/build the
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
