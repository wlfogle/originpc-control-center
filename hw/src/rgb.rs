//! RGB keyboard protocol for the ITE 8910 controller (USB `048d:8910`).
//!
//! Protocol (validated on real hardware, unchanged from the Python/CLI
//! implementations): a 16-byte feature report
//! `[0xCC, 0x01, key_index, r, g, b, 0x00 * 10]` written to `/dev/hidrawN`.
//!
//! Unlike the ported Python app - which opened and closed the device for
//! *every single key write* - this holds one persistent handle behind a
//! mutex, reconnecting on write failure. This is a deliberate reliability
//! and performance fix, not just a language port.

use std::collections::HashMap;
use std::fs::{File, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use thiserror::Error;

use crate::keymap::{KEYBOARD_MAP, KEY_GROUPS};

/// Fail closed: never probe an unrelated writable HID device with RGB packets.
fn supported_identity(uevent: &str) -> bool {
    let Some(id) = uevent.lines().find_map(|line| line.strip_prefix("HID_ID=")) else {
        return false;
    };
    let values: Vec<_> = id.split(':').map(|v| u32::from_str_radix(v, 16)).collect();
    matches!(values.as_slice(), [Ok(0x0003), Ok(0x048d), Ok(0x8910)])
}

fn candidate_devices(sysfs: &Path, dev: &Path) -> Vec<PathBuf> {
    let Ok(entries) = std::fs::read_dir(sysfs) else {
        return Vec::new();
    };
    let mut paths = Vec::new();
    for entry in entries.flatten() {
        let name = entry.file_name();
        let name = name.to_string_lossy();
        let Some(number) = name.strip_prefix("hidraw") else {
            continue;
        };
        if number.is_empty() || !number.bytes().all(|b| b.is_ascii_digit()) {
            continue;
        }
        let Ok(uevent) = std::fs::read_to_string(entry.path().join("device/uevent")) else {
            continue;
        };
        if supported_identity(&uevent) {
            paths.push(dev.join(name.as_ref()));
        }
    }
    paths.sort();
    paths
}

#[derive(Debug, Error)]
pub enum RgbError {
    #[error("No supported USB keyboard (048d:8910) detected. Check the model and lsusb; other HID devices are not opened.")]
    DeviceNotFound,
    #[error("Supported keyboard found but access was denied at {0:?}. Install packaging/70-originpc-rgb.rules and log out/in; do not run the GUI as root.")]
    AccessDenied(Vec<PathBuf>),
    #[error("unknown key name: {0}")]
    UnknownKey(String),
    #[error("unknown key group: {0}")]
    UnknownGroup(String),
    #[error(transparent)]
    Io(#[from] std::io::Error),
}

type Result<T> = std::result::Result<T, RgbError>;

/// A single RGB color.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, serde::Serialize, serde::Deserialize)]
pub struct Color {
    pub r: u8,
    pub g: u8,
    pub b: u8,
}

impl Color {
    pub const fn new(r: u8, g: u8, b: u8) -> Self {
        Self { r, g, b }
    }

    pub const OFF: Color = Color::new(0, 0, 0);
}

/// Holds the open device handle plus the last-written color per key, so
/// effects and repeated calls can skip writes that would be no-ops (the
/// "diff-based effects" optimization).
struct DeviceState {
    file: File,
    path: String,
    last_written: HashMap<u8, Color>,
}

/// Thread-safe RGB controller. Cheap to clone (wrap in `Arc`) since the
/// actual state lives behind the mutex.
pub struct RgbController {
    state: Mutex<Option<DeviceState>>,
}

impl Default for RgbController {
    fn default() -> Self {
        Self::new()
    }
}

impl RgbController {
    pub fn new() -> Self {
        Self {
            state: Mutex::new(None),
        }
    }

    /// True if a writable RGB device is currently reachable (opening it if
    /// not already open). Used by the UI's connection-status indicator.
    pub fn is_connected(&self) -> bool {
        self.connect().is_ok()
    }

    /// Open only a supported controller, returning an actionable error on failure.
    pub fn connect(&self) -> Result<String> {
        self.with_device(|state| Ok(state.path.clone()))
    }

    /// Runs `f` with a valid, open device handle, opening/reopening it as
    /// needed. On write errors elsewhere, callers should call
    /// `reset_connection()` so the next call reopens from scratch.
    fn with_device<T>(&self, f: impl FnOnce(&mut DeviceState) -> Result<T>) -> Result<T> {
        let mut guard = self.state.lock().unwrap();
        if guard.is_none() {
            *guard = Some(Self::open_device()?);
        }
        let state = guard.as_mut().unwrap();
        match f(state) {
            Ok(v) => Ok(v),
            Err(e) => {
                // Drop the handle so the next call retries discovery -
                // covers the device disappearing/reappearing (unplug,
                // suspend/resume) instead of wedging forever.
                *guard = None;
                Err(e)
            }
        }
    }

    fn open_device() -> Result<DeviceState> {
        let candidates = candidate_devices(Path::new("/sys/class/hidraw"), Path::new("/dev"));
        let mut denied = Vec::new();
        let mut other_error = None;
        for path in candidates {
            match OpenOptions::new().write(true).open(&path) {
                Ok(file) => {
                    return Ok(DeviceState {
                        file,
                        path: path.to_string_lossy().into_owned(),
                        last_written: HashMap::new(),
                    });
                }
                Err(error) if error.kind() == std::io::ErrorKind::PermissionDenied => denied.push(path),
                Err(error) => other_error = Some(error),
            }
        }
        if !denied.is_empty() {
            Err(RgbError::AccessDenied(denied))
        } else if let Some(error) = other_error {
            Err(RgbError::Io(error))
        } else {
            Err(RgbError::DeviceNotFound)
        }
    }

    /// Path of the currently-open device, if any (for diagnostics/UI).
    pub fn current_device_path(&self) -> Option<String> {
        self.state.lock().unwrap().as_ref().map(|s| s.path.clone())
    }

    fn send_raw(state: &mut DeviceState, key_index: u8, color: Color, force: bool) -> Result<()> {
        if !force && state.last_written.get(&key_index) == Some(&color) {
            return Ok(()); // diff-based skip: already this color
        }
        let mut packet = [0u8; 16];
        packet[0] = 0xCC;
        packet[1] = 0x01;
        packet[2] = key_index;
        packet[3] = color.r;
        packet[4] = color.g;
        packet[5] = color.b;
        state.file.write_all(&packet)?;
        state.last_written.insert(key_index, color);
        Ok(())
    }

    /// Set a single named key's color.
    pub fn set_key_color(&self, key_name: &str, color: Color) -> Result<()> {
        let key_index = *KEYBOARD_MAP
            .get(key_name.to_lowercase().as_str())
            .ok_or_else(|| RgbError::UnknownKey(key_name.to_string()))?;
        self.with_device(|state| Self::send_raw(state, key_index, color, false))
    }

    /// Set every key in a named group to the same color.
    pub fn set_group_color(&self, group: &str, color: Color) -> Result<()> {
        let keys = KEY_GROUPS
            .get(group)
            .ok_or_else(|| RgbError::UnknownGroup(group.to_string()))?;
        self.with_device(|state| {
            for &key in keys {
                if let Some(&idx) = KEYBOARD_MAP.get(key) {
                    Self::send_raw(state, idx, color, false)?;
                }
            }
            Ok(())
        })
    }

    /// Clear (turn off) every mapped key. Always forces a write even if a
    /// key is already believed to be off, since this is also used as a
    /// recovery path after firmware-side state gets out of sync (e.g. the
    /// `kp_plus` cyan-residue issue seen on this hardware after lid close).
    pub fn clear_all_keys(&self) -> Result<()> {
        self.with_device(|state| {
            let indices: Vec<u8> = KEYBOARD_MAP.values().copied().collect();
            for idx in indices {
                Self::send_raw(state, idx, Color::OFF, true)?;
            }
            Ok(())
        })
    }

    /// Apply a full-keyboard frame in one call, writing only keys whose
    /// color actually changed since the last frame (the "diff-based
    /// effects" optimization) - used by wave/breathing/rainbow effects
    /// running at animation frame rates.
    pub fn apply_frame(&self, frame: &HashMap<&'static str, Color>) -> Result<()> {
        self.with_device(|state| {
            for (&key, &color) in frame {
                if let Some(&idx) = KEYBOARD_MAP.get(key) {
                    Self::send_raw(state, idx, color, false)?;
                }
            }
            Ok(())
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU64, Ordering};

    static NEXT_FIXTURE: AtomicU64 = AtomicU64::new(0);

    struct Fixture(PathBuf);

    impl Fixture {
        fn new() -> Self {
            let id = NEXT_FIXTURE.fetch_add(1, Ordering::Relaxed);
            let root = std::env::temp_dir().join(format!(
                "occ-hid-test-{}-{}-{id}",
                std::process::id(),
                std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()
            ));
            std::fs::create_dir(&root).unwrap();
            Self(root)
        }

        fn device(&self, name: &str, metadata: &str) {
            let directory = self.0.join(name).join("device");
            std::fs::create_dir_all(&directory).unwrap();
            std::fs::write(directory.join("uevent"), metadata).unwrap();
        }
    }

    impl Drop for Fixture {
        fn drop(&mut self) {
            std::fs::remove_dir_all(&self.0).unwrap();
        }
    }

    #[test]
    fn identity_requires_the_exact_usb_controller() {
        assert!(supported_identity("HID_NAME=Keyboard\nHID_ID=0003:0000048D:00008910\n"));
        for invalid in [
            "",
            "HID_ID=0003:0000048D:00008911",
            "HID_ID=0003:00001234:00008910",
            "HID_ID=0005:0000048D:00008910",
            "HID_ID=not:hex:values",
            "HID_ID=0003:048d:8910:extra",
        ] {
            assert!(!supported_identity(invalid), "{invalid}");
        }
    }

    #[test]
    fn discovery_handles_reordering_and_skips_unrelated_devices() {
        let fixture = Fixture::new();
        fixture.device("hidraw0", "HID_ID=0003:00001234:00005678");
        fixture.device("hidraw17", "HID_ID=0003:0000048D:00008910");
        fixture.device("hidraw2", "HID_ID=0003:0000048D:00008910");
        fixture.device("hidraw3", "missing identity");
        fixture.device("hidrawbad", "HID_ID=0003:0000048D:00008910");
        std::fs::create_dir(fixture.0.join("hidraw4")).unwrap();
        assert_eq!(
            candidate_devices(&fixture.0, Path::new("/fixture-dev")),
            vec![PathBuf::from("/fixture-dev/hidraw17"), PathBuf::from("/fixture-dev/hidraw2")]
        );
    }

    #[test]
    fn discovery_without_sysfs_has_no_unsafe_fallback() {
        let fixture = Fixture::new();
        assert!(candidate_devices(&fixture.0.join("missing"), Path::new("/dev")).is_empty());
        assert!(candidate_devices(&fixture.0, Path::new("/dev")).is_empty());
    }

    #[test]
    fn color_off_is_all_zero() {
        assert_eq!(Color::OFF, Color::new(0, 0, 0));
    }

    #[test]
    fn set_key_color_rejects_unknown_key() {
        let controller = RgbController::new();
        let err = controller.set_key_color("not_a_real_key", Color::new(1, 2, 3));
        assert!(matches!(err, Err(RgbError::UnknownKey(_))));
    }

    #[test]
    fn set_group_color_rejects_unknown_group() {
        let controller = RgbController::new();
        let err = controller.set_group_color("not_a_real_group", Color::new(1, 2, 3));
        assert!(matches!(err, Err(RgbError::UnknownGroup(_))));
    }
}
