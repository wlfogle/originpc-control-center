//! Linux Control Center backend. Blocking device/filesystem work stays off the webview thread.
use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;

use clevo_hw::flexikey::{FlexikeyEngine, Profile, ProfilesIndex};
use clevo_hw::{
    Color, PowerInfo, PowerProfile, PowerReader, RgbController, SensorReader, SensorSnapshot,
    SystemUsage, UsageReader,
};
use serde::Serialize;
use tauri::{Emitter, Manager};

mod effects;
mod fan;
mod hotkey_osd;
mod lighting;
mod tray;

pub struct AppState {
    pub rgb: Arc<RgbController>,
    pub lighting: Arc<lighting::LightingController>,
    pub sensors: Arc<SensorReader>,
    pub power: Arc<PowerReader>,
    pub usage: Arc<UsageReader>,
    pub flexikey: Arc<FlexikeyEngine>,
}

impl Default for AppState {
    fn default() -> Self {
        let rgb = Arc::new(RgbController::new());
        Self {
            lighting: Arc::new(lighting::LightingController::new(rgb.clone())),
            rgb,
            sensors: Arc::new(SensorReader::new()),
            power: Arc::new(PowerReader::new()),
            usage: Arc::new(UsageReader::new()),
            flexikey: Arc::new(FlexikeyEngine::new()),
        }
    }
}

#[derive(Serialize)]
pub struct ConnectionStatus {
    pub connected: bool,
    pub device_path: Option<String>,
    pub error: Option<String>,
}

#[tauri::command]
async fn get_connection_status(
    state: tauri::State<'_, AppState>,
) -> Result<ConnectionStatus, String> {
    let rgb = state.rgb.clone();
    tokio::task::spawn_blocking(move || match rgb.connect() {
        Ok(path) => ConnectionStatus {
            connected: true,
            device_path: Some(path),
            error: None,
        },
        Err(error) => ConnectionStatus {
            connected: false,
            device_path: None,
            error: Some(error.to_string()),
        },
    })
    .await
    .map_err(|e| e.to_string())
}

#[tauri::command]
fn get_lighting_status(state: tauri::State<'_, AppState>) -> lighting::LightingStatus {
    state.lighting.status()
}

#[tauri::command]
async fn set_lighting_scene(
    state: tauri::State<'_, AppState>,
    colors: HashMap<String, Color>,
    brightness: u8,
) -> Result<(), String> {
    state.lighting.scene(colors, brightness, true).await
}

#[tauri::command]
async fn set_key_color(
    state: tauri::State<'_, AppState>,
    key: String,
    r: u8,
    g: u8,
    b: u8,
) -> Result<(), String> {
    state
        .lighting
        .scene(
            HashMap::from([(key, Color::new(r, g, b))]),
            state.lighting.status().brightness,
            false,
        )
        .await
}

#[tauri::command]
async fn set_group_color(
    state: tauri::State<'_, AppState>,
    group: String,
    r: u8,
    g: u8,
    b: u8,
) -> Result<(), String> {
    let keys = clevo_hw::keymap::KEY_GROUPS
        .get(group.as_str())
        .ok_or_else(|| format!("Unknown key group: {group}"))?;
    state
        .lighting
        .scene(
            keys.iter()
                .map(|key| (key.to_string(), Color::new(r, g, b)))
                .collect(),
            state.lighting.status().brightness,
            false,
        )
        .await
}

#[tauri::command]
async fn clear_all_keys(state: tauri::State<'_, AppState>) -> Result<(), String> {
    state.lighting.clear().await
}

#[tauri::command]
async fn start_effect(
    state: tauri::State<'_, AppState>,
    effect: String,
    speed: f64,
    brightness: Option<u8>,
    color: Option<Color>,
) -> Result<(), String> {
    state
        .lighting
        .start(
            &effect,
            speed,
            brightness.unwrap_or(100),
            color.unwrap_or(Color::new(255, 102, 0)),
        )
        .await
}

#[tauri::command]
async fn stop_effect(state: tauri::State<'_, AppState>) -> Result<(), String> {
    state.lighting.clear().await
}

#[tauri::command]
async fn get_sensor_snapshot(state: tauri::State<'_, AppState>) -> Result<SensorSnapshot, String> {
    let reader = state.sensors.clone();
    tokio::task::spawn_blocking(move || reader.snapshot())
        .await
        .map_err(|e| e.to_string())
}
#[tauri::command]
async fn get_power_info(state: tauri::State<'_, AppState>) -> Result<PowerInfo, String> {
    let reader = state.power.clone();
    tokio::task::spawn_blocking(move || reader.snapshot())
        .await
        .map_err(|e| e.to_string())
}
#[tauri::command]
async fn get_system_usage(state: tauri::State<'_, AppState>) -> Result<SystemUsage, String> {
    let reader = state.usage.clone();
    tokio::task::spawn_blocking(move || reader.snapshot())
        .await
        .map_err(|e| e.to_string())
}
#[tauri::command]
async fn get_tlp_stats() -> Result<String, String> {
    tokio::task::spawn_blocking(PowerReader::tlp_stats)
        .await
        .map_err(|e| e.to_string())?
}
#[tauri::command]
async fn set_power_profile(profile: String) -> Result<(), String> {
    let profile = match profile.as_str() {
        "performance" => PowerProfile::Performance,
        "balanced" => PowerProfile::Balanced,
        "power_save" => PowerProfile::PowerSave,
        _ => return Err(format!("Unknown power profile: {profile}")),
    };
    tokio::task::spawn_blocking(move || PowerReader::set_profile(profile))
        .await
        .map_err(|e| e.to_string())?
}
#[tauri::command]
async fn set_fan_mode(mode: String) -> Result<(), String> {
    tokio::task::spawn_blocking(move || fan::set_fan_mode(&mode))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn list_flexikey_profiles() -> Result<ProfilesIndex, String> {
    tokio::task::spawn_blocking(clevo_hw::flexikey::load_profiles_index)
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())
}
#[tauri::command]
async fn get_flexikey_profile(name: String) -> Result<Profile, String> {
    tokio::task::spawn_blocking(move || clevo_hw::flexikey::load_profile(&name))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())
}
#[tauri::command]
async fn save_flexikey_profile(profile: Profile) -> Result<(), String> {
    tokio::task::spawn_blocking(move || clevo_hw::flexikey::save_profile(&profile))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())
}
#[tauri::command]
async fn rename_flexikey_profile(name: String, new_name: String) -> Result<(), String> {
    tokio::task::spawn_blocking(move || clevo_hw::flexikey::rename_profile(&name, &new_name))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())
}
#[tauri::command]
async fn delete_flexikey_profile(name: String) -> Result<(), String> {
    tokio::task::spawn_blocking(move || clevo_hw::flexikey::delete_profile(&name))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())
}
#[tauri::command]
async fn set_active_flexikey_profile(name: String) -> Result<(), String> {
    tokio::task::spawn_blocking(move || clevo_hw::flexikey::set_active_profile(&name))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())
}
#[tauri::command]
async fn capture_next_key() -> Result<String, String> {
    tokio::task::spawn_blocking(clevo_hw::flexikey::capture_next_key)
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())
}
#[tauri::command]
async fn start_flexikey_engine(state: tauri::State<'_, AppState>) -> Result<(), String> {
    let engine = state.flexikey.clone();
    tokio::task::spawn_blocking(move || engine.start())
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())
}
#[tauri::command]
async fn stop_flexikey_engine(state: tauri::State<'_, AppState>) -> Result<(), String> {
    let engine = state.flexikey.clone();
    tokio::task::spawn_blocking(move || engine.stop())
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())
}
#[tauri::command]
fn get_flexikey_status(state: tauri::State<'_, AppState>) -> bool {
    state.flexikey.is_running()
}

#[derive(Serialize, Clone)]
struct SystemStatsPayload {
    sensors: SensorSnapshot,
    power: PowerInfo,
    usage: SystemUsage,
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .manage(AppState::default())
        .setup(|app| {
            let handle = app.handle().clone();
            let state = app.state::<AppState>();
            let sensors = state.sensors.clone();
            let power = state.power.clone();
            let usage = state.usage.clone();
            tauri::async_runtime::spawn(async move {
                let mut ticker = tokio::time::interval(Duration::from_secs(2));
                loop {
                    ticker.tick().await;
                    let (sensors, power, usage) = (sensors.clone(), power.clone(), usage.clone());
                    if let Ok((sensors, power, usage)) = tokio::task::spawn_blocking(move || {
                        (sensors.snapshot(), power.snapshot(), usage.snapshot())
                    })
                    .await
                    {
                        let _ = handle.emit(
                            "system-stats",
                            SystemStatsPayload {
                                sensors,
                                power,
                                usage,
                            },
                        );
                    }
                }
            });
            hotkey_osd::spawn(app.handle().clone());
            tray::setup(app)?;
            let handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                use tokio::signal::unix::{signal, SignalKind};
                let (Ok(mut term), Ok(mut interrupt)) = (
                    signal(SignalKind::terminate()),
                    signal(SignalKind::interrupt()),
                ) else {
                    return;
                };
                tokio::select! { _ = term.recv() => {}, _ = interrupt.recv() => {} }
                let lighting = handle.state::<AppState>().lighting.clone();
                // A known-disconnected keyboard must not prevent logout/exit.
                // Cancellation remains requested even if clearing reports an error.
                let _ = lighting.clear().await;
                handle.exit(0);
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_connection_status,
            get_lighting_status,
            set_lighting_scene,
            set_key_color,
            set_group_color,
            clear_all_keys,
            start_effect,
            stop_effect,
            get_sensor_snapshot,
            get_power_info,
            get_system_usage,
            get_tlp_stats,
            set_power_profile,
            set_fan_mode,
            list_flexikey_profiles,
            get_flexikey_profile,
            save_flexikey_profile,
            rename_flexikey_profile,
            delete_flexikey_profile,
            set_active_flexikey_profile,
            capture_next_key,
            start_flexikey_engine,
            stop_flexikey_engine,
            get_flexikey_status,
        ])
        .build(tauri::generate_context!())
        .expect("error while building the OriginPC Control Center application")
        .run(|handle, event| {
            if let tauri::RunEvent::Exit = event {
                handle.state::<AppState>().lighting.request_stop();
            }
        });
}
