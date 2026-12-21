//! One serialized owner for GUI/tray lighting operations. Tests use memory-only devices.
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use clevo_hw::keymap::KEYBOARD_MAP;
use clevo_hw::{Color, RgbController};
use serde::Serialize;
use tokio::sync::Mutex as AsyncMutex;

use crate::effects::{self, Effect};

pub trait RgbDevice: Send + Sync {
    fn frame(&self, frame: &HashMap<&'static str, Color>) -> Result<(), String>;
    fn clear(&self) -> Result<(), String>;
}

impl RgbDevice for RgbController {
    fn frame(&self, frame: &HashMap<&'static str, Color>) -> Result<(), String> {
        self.apply_frame(frame).map_err(|e| e.to_string())
    }
    fn clear(&self) -> Result<(), String> {
        self.clear_all_keys().map_err(|e| e.to_string())
    }
}

#[derive(Clone, Serialize)]
pub struct LightingStatus {
    pub running: bool,
    pub stopping: bool,
    pub effect: Option<String>,
    pub speed: f64,
    pub brightness: u8,
    pub error: Option<String>,
}

struct Session {
    task: Option<tokio::task::JoinHandle<Result<(), String>>>,
    colors: HashMap<&'static str, Color>,
}

pub struct LightingController {
    device: Arc<dyn RgbDevice>,
    session: AsyncMutex<Session>,
    status: Arc<Mutex<LightingStatus>>,
    cancel: Arc<AtomicBool>,
    grace: Duration,
}

fn scaled(frame: &HashMap<&'static str, Color>, brightness: u8) -> HashMap<&'static str, Color> {
    frame
        .iter()
        .map(|(&key, c)| {
            let scale = |v: u8| ((u16::from(v) * u16::from(brightness) + 50) / 100) as u8;
            (key, Color::new(scale(c.r), scale(c.g), scale(c.b)))
        })
        .collect()
}

impl LightingController {
    pub fn new(device: Arc<dyn RgbDevice>) -> Self {
        Self {
            device,
            session: AsyncMutex::new(Session {
                task: None,
                colors: HashMap::new(),
            }),
            status: Arc::new(Mutex::new(LightingStatus {
                running: false,
                stopping: false,
                effect: None,
                speed: 5.0,
                brightness: 100,
                error: None,
            })),
            cancel: Arc::new(AtomicBool::new(false)),
            grace: Duration::from_secs(2),
        }
    }

    pub fn status(&self) -> LightingStatus {
        self.status.lock().unwrap().clone()
    }

    pub fn request_stop(&self) {
        self.cancel.store(true, Ordering::SeqCst);
    }

    async fn stop_task(&self, session: &mut Session) -> Result<(), String> {
        self.request_stop();
        if let Some(mut task) = session.task.take() {
            match tokio::time::timeout(self.grace, &mut task).await {
                Ok(result) => {
                    // A failed effect may still be stopped/replaced; its error remains
                    // visible until the next successful explicit operation.
                    if let Err(error) = result {
                        self.status.lock().unwrap().error = Some(error.to_string());
                    }
                }
                Err(_) => {
                    // Never abort and forget a spawn_blocking HID write. Keep its
                    // handle and refuse further writes until it actually completes.
                    session.task = Some(task);
                    let error = "A keyboard write is still finishing. No new lighting writes were issued; retry after the device responds.".to_string();
                    let mut status = self.status.lock().unwrap();
                    status.stopping = true;
                    status.error = Some(error.clone());
                    return Err(error);
                }
            }
        }
        Ok(())
    }

    async fn write(&self, frame: HashMap<&'static str, Color>) -> Result<(), String> {
        let device = self.device.clone();
        let result = tokio::task::spawn_blocking(move || device.frame(&frame))
            .await
            .map_err(|e| e.to_string())
            .and_then(|r| r);
        if let Err(error) = &result {
            self.status.lock().unwrap().error = Some(error.clone());
        }
        result
    }

    pub async fn scene(
        &self,
        colors: HashMap<String, Color>,
        brightness: u8,
        replace: bool,
    ) -> Result<(), String> {
        if brightness > 100 {
            return Err("Brightness must be between 0 and 100".into());
        }
        // Validate the entire request before cancelling or writing anything.
        let updates = colors
            .into_iter()
            .map(|(key, color)| {
                KEYBOARD_MAP
                    .get_key_value(key.to_lowercase().as_str())
                    .map(|(&name, _)| (name, color))
                    .ok_or_else(|| format!("Unknown key: {key}"))
            })
            .collect::<Result<HashMap<_, _>, _>>()?;
        let mut session = self.session.lock().await;
        self.stop_task(&mut session).await?;
        let mut colors = if replace {
            HashMap::new()
        } else {
            session.colors.clone()
        };
        colors.extend(updates);
        let frame = KEYBOARD_MAP
            .keys()
            .map(|&name| (name, colors.get(name).copied().unwrap_or(Color::OFF)))
            .collect();
        self.write(scaled(&frame, brightness)).await?;
        session.colors = colors;
        let mut status = self.status.lock().unwrap();
        status.running = false;
        status.stopping = false;
        status.effect = None;
        status.brightness = brightness;
        status.error = None;
        Ok(())
    }

    pub async fn clear(&self) -> Result<(), String> {
        let mut session = self.session.lock().await;
        self.stop_task(&mut session).await?;
        let device = self.device.clone();
        let result = tokio::task::spawn_blocking(move || device.clear())
            .await
            .map_err(|e| e.to_string())
            .and_then(|r| r);
        let mut status = self.status.lock().unwrap();
        status.running = false;
        status.stopping = false;
        status.effect = None;
        status.error = result.as_ref().err().cloned();
        if result.is_ok() {
            session.colors.clear();
        }
        result
    }

    pub async fn start(
        &self,
        name: &str,
        speed: f64,
        brightness: u8,
        color: Color,
    ) -> Result<(), String> {
        let effect = Effect::parse(name)?;
        if !speed.is_finite() || !(0.1..=10.0).contains(&speed) || brightness > 100 {
            return Err("Speed must be 0.1–10 and brightness 0–100".into());
        }
        let mut session = self.session.lock().await;
        self.stop_task(&mut session).await?;
        // Acknowledge Start only after the first real frame succeeds.
        self.write(scaled(
            &effects::frame_for(effect, 0.0, speed, color),
            brightness,
        ))
        .await?;
        self.cancel.store(false, Ordering::SeqCst);
        {
            let mut status = self.status.lock().unwrap();
            status.running = true;
            status.stopping = false;
            status.effect = Some(name.into());
            status.speed = speed;
            status.brightness = brightness;
            status.error = None;
        }
        let device = self.device.clone();
        let cancel = self.cancel.clone();
        let status = self.status.clone();
        session.task = Some(tokio::spawn(async move {
            let start = Instant::now();
            let mut ticker = tokio::time::interval(Duration::from_millis(33));
            ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
            let result = async {
                loop {
                    ticker.tick().await;
                    if cancel.load(Ordering::SeqCst) {
                        return Ok(());
                    }
                    let frame = scaled(
                        &effects::frame_for(effect, start.elapsed().as_secs_f64(), speed, color),
                        brightness,
                    );
                    let device = device.clone();
                    tokio::task::spawn_blocking(move || device.frame(&frame))
                        .await
                        .map_err(|e| e.to_string())??;
                }
            }
            .await;
            let mut state = status.lock().unwrap();
            state.running = false;
            state.stopping = false;
            state.error = result.as_ref().err().cloned();
            result
        }));
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::AtomicUsize;

    #[derive(Default)]
    struct MemoryDevice {
        writes: AtomicUsize,
        clears: AtomicUsize,
        fail: AtomicBool,
    }
    impl RgbDevice for MemoryDevice {
        fn frame(&self, _: &HashMap<&'static str, Color>) -> Result<(), String> {
            self.writes.fetch_add(1, Ordering::SeqCst);
            if self.fail.load(Ordering::SeqCst) {
                Err("fixture disconnected".into())
            } else {
                Ok(())
            }
        }
        fn clear(&self) -> Result<(), String> {
            self.clears.fetch_add(1, Ordering::SeqCst);
            Ok(())
        }
    }
    #[test]
    fn brightness_preserves_channels_and_rounds() {
        let frame = HashMap::from([("a", Color::new(255, 100, 1))]);
        assert_eq!(scaled(&frame, 50)["a"], Color::new(128, 50, 1));
        assert_eq!(scaled(&frame, 0)["a"], Color::OFF);
        assert_eq!(scaled(&frame, 100), frame);
    }
    #[tokio::test]
    async fn invalid_parameters_never_access_the_device() {
        let device = Arc::new(MemoryDevice::default());
        let controller = LightingController::new(device.clone());
        for speed in [f64::NAN, f64::INFINITY, 0.0, -1.0, 11.0] {
            assert!(controller
                .start("wave", speed, 100, Color::OFF)
                .await
                .is_err());
        }
        assert!(controller
            .start("unknown", 5.0, 100, Color::OFF)
            .await
            .is_err());
        assert!(controller
            .start("wave", 5.0, 101, Color::OFF)
            .await
            .is_err());
        assert!(controller.scene(HashMap::new(), 101, true).await.is_err());
        assert_eq!(device.writes.load(Ordering::SeqCst), 0);
        assert!(!controller.status().running);
    }
    #[tokio::test]
    async fn invalid_scene_never_writes_or_stops_a_running_effect() {
        let device = Arc::new(MemoryDevice::default());
        let controller = LightingController::new(device.clone());
        controller.start("wave", 5.0, 80, Color::OFF).await.unwrap();
        assert!(controller
            .scene(HashMap::from([("unknown".into(), Color::OFF)]), 50, true)
            .await
            .is_err());
        assert!(controller.status().running);
        controller.clear().await.unwrap();
    }
    #[tokio::test]
    async fn manual_scene_and_clear_really_stop_the_previous_effect() {
        let device = Arc::new(MemoryDevice::default());
        let controller = LightingController::new(device.clone());
        controller.start("wave", 5.0, 80, Color::OFF).await.unwrap();
        controller
            .scene(HashMap::from([("a".into(), Color::new(1, 2, 3))]), 50, true)
            .await
            .unwrap();
        let count = device.writes.load(Ordering::SeqCst);
        tokio::time::sleep(Duration::from_millis(80)).await;
        assert_eq!(device.writes.load(Ordering::SeqCst), count);
        assert!(!controller.status().running);
        controller.clear().await.unwrap();
        assert_eq!(device.clears.load(Ordering::SeqCst), 1);
    }
    #[tokio::test]
    async fn failing_first_frame_does_not_report_running() {
        let device = Arc::new(MemoryDevice::default());
        device.fail.store(true, Ordering::SeqCst);
        let controller = LightingController::new(device);
        assert!(controller
            .start("wave", 5.0, 100, Color::OFF)
            .await
            .is_err());
        assert!(!controller.status().running);
        assert!(controller.status().error.unwrap().contains("disconnected"));
    }
    #[tokio::test]
    async fn effect_device_failure_becomes_authoritative_status() {
        let device = Arc::new(MemoryDevice::default());
        let controller = LightingController::new(device.clone());
        controller
            .start("wave", 5.0, 100, Color::OFF)
            .await
            .unwrap();
        device.fail.store(true, Ordering::SeqCst);
        tokio::time::timeout(Duration::from_secs(1), async {
            while controller.status().running {
                tokio::time::sleep(Duration::from_millis(5)).await;
            }
        })
        .await
        .unwrap();
        assert!(controller.status().error.unwrap().contains("disconnected"));
    }
    #[tokio::test]
    async fn stalled_effect_is_retained_and_new_writes_are_refused() {
        struct Stalled {
            count: AtomicUsize,
            entered: AtomicBool,
            release: (Mutex<bool>, std::sync::Condvar),
            clears: AtomicUsize,
        }
        impl RgbDevice for Stalled {
            fn frame(&self, _: &HashMap<&'static str, Color>) -> Result<(), String> {
                if self.count.fetch_add(1, Ordering::SeqCst) > 0 {
                    self.entered.store(true, Ordering::SeqCst);
                    let (lock, wake) = &self.release;
                    let mut released = lock.lock().unwrap();
                    while !*released {
                        released = wake.wait(released).unwrap();
                    }
                }
                Ok(())
            }
            fn clear(&self) -> Result<(), String> {
                self.clears.fetch_add(1, Ordering::SeqCst);
                Ok(())
            }
        }
        let device = Arc::new(Stalled {
            count: AtomicUsize::new(0),
            entered: AtomicBool::new(false),
            release: (Mutex::new(false), std::sync::Condvar::new()),
            clears: AtomicUsize::new(0),
        });
        let mut controller = LightingController::new(device.clone());
        controller.grace = Duration::from_millis(5);
        controller
            .start("wave", 5.0, 100, Color::OFF)
            .await
            .unwrap();
        tokio::time::timeout(Duration::from_secs(1), async {
            while !device.entered.load(Ordering::SeqCst) {
                tokio::time::sleep(Duration::from_millis(1)).await;
            }
        })
        .await
        .unwrap();
        let stopped = controller.clear().await;
        let replacement = controller.scene(HashMap::new(), 100, true).await;
        let clears_before_release = device.clears.load(Ordering::SeqCst);
        *device.release.0.lock().unwrap() = true;
        device.release.1.notify_all();
        tokio::time::timeout(Duration::from_secs(1), async {
            while controller.status().running {
                tokio::time::sleep(Duration::from_millis(1)).await;
            }
        })
        .await
        .unwrap();
        controller.clear().await.unwrap();
        assert!(stopped.is_err() && replacement.is_err());
        assert_eq!(clears_before_release, 0);
        assert_eq!(device.count.load(Ordering::SeqCst), 2);
    }
}
