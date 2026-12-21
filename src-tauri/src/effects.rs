//! Pure software frame generators; no device access or additional firmware commands.
use std::collections::HashMap;
use std::sync::OnceLock;

use clevo_hw::keymap::KEYBOARD_MAP;
use clevo_hw::Color;

#[derive(Debug, Clone, Copy)]
pub enum Effect {
    Wave,
    Breathing,
    Rainbow,
    Scan,
    Blink,
    Random,
    Snake,
}

impl Effect {
    pub fn parse(name: &str) -> Result<Self, String> {
        match name {
            "wave" => Ok(Self::Wave),
            "breathing" => Ok(Self::Breathing),
            "rainbow" => Ok(Self::Rainbow),
            "scan" => Ok(Self::Scan),
            "blink" => Ok(Self::Blink),
            "random" => Ok(Self::Random),
            "snake" => Ok(Self::Snake),
            _ => Err(format!("Unknown effect: {name}")),
        }
    }
}

fn key_positions() -> &'static [(&'static str, f64, f64)] {
    static POSITIONS: OnceLock<Vec<(&'static str, f64, f64)>> = OnceLock::new();
    POSITIONS.get_or_init(|| {
        let mut keys: Vec<_> = KEYBOARD_MAP.iter().collect();
        keys.sort_by_key(|(_, index)| **index);
        keys.into_iter()
            .map(|(&key, &index)| (key, (index >> 4) as f64, (index & 15) as f64))
            .collect()
    })
}

pub fn frame_for(
    effect: Effect,
    elapsed: f64,
    speed: f64,
    base: Color,
) -> HashMap<&'static str, Color> {
    let t = elapsed.max(0.0) * speed;
    let keys = key_positions();
    keys.iter()
        .enumerate()
        .map(|(i, &(name, row, col))| {
            let color = match effect {
                Effect::Wave => {
                    let position = row + col;
                    let wave = (t * 4.0).rem_euclid(32.0);
                    let intensity = (1.0 - (position - wave).abs() / 3.0).max(0.0);
                    hsv_to_rgb((wave * 20.0 + position * 30.0).rem_euclid(360.0), intensity)
                }
                Effect::Rainbow => hsv_to_rgb((col * 18.0 + t * 60.0).rem_euclid(360.0), 1.0),
                Effect::Random => hsv_to_rgb(
                    (i as f64 * 137.0 + (t * 2.0).floor() * 97.0).rem_euclid(360.0),
                    1.0,
                ),
                Effect::Breathing => multiply(
                    base,
                    (1.0 - (t.rem_euclid(2.0) - 1.0).abs()).clamp(0.0, 1.0),
                ),
                Effect::Blink => {
                    if t.rem_euclid(2.0) < 1.0 {
                        base
                    } else {
                        Color::OFF
                    }
                }
                Effect::Scan => multiply(
                    base,
                    (1.0 - (col - (t * 4.0).rem_euclid(18.0)).abs() / 2.0).max(0.0),
                ),
                Effect::Snake => {
                    let head = (t * 12.0) as usize % keys.len();
                    let distance = (head + keys.len() - i) % keys.len();
                    multiply(base, (1.0 - distance as f64 / 10.0).max(0.0))
                }
            };
            (name, color)
        })
        .collect()
}

fn multiply(c: Color, factor: f64) -> Color {
    Color::new(
        (f64::from(c.r) * factor).round() as u8,
        (f64::from(c.g) * factor).round() as u8,
        (f64::from(c.b) * factor).round() as u8,
    )
}

fn hsv_to_rgb(hue: f64, value: f64) -> Color {
    let h = hue / 60.0;
    let x = 1.0 - (h.rem_euclid(2.0) - 1.0).abs();
    let (r, g, b) = match h as u8 % 6 {
        0 => (1.0, x, 0.0),
        1 => (x, 1.0, 0.0),
        2 => (0.0, 1.0, x),
        3 => (0.0, x, 1.0),
        4 => (x, 0.0, 1.0),
        _ => (1.0, 0.0, x),
    };
    Color::new(
        (r * value * 255.0).round() as u8,
        (g * value * 255.0).round() as u8,
        (b * value * 255.0).round() as u8,
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn all_effects_cover_exactly_the_known_keyboard() {
        for name in [
            "wave",
            "breathing",
            "rainbow",
            "scan",
            "blink",
            "random",
            "snake",
        ] {
            for time in [0.0, 0.5, 123.5] {
                let frame = frame_for(
                    Effect::parse(name).unwrap(),
                    time,
                    3.0,
                    Color::new(50, 100, 200),
                );
                assert_eq!(frame.len(), KEYBOARD_MAP.len());
                assert!(frame.keys().all(|key| KEYBOARD_MAP.contains_key(key)));
            }
        }
        assert!(Effect::parse("unsupported").is_err());
    }
    #[test]
    fn breathing_blink_and_snake_use_the_requested_color() {
        let color = Color::new(50, 100, 200);
        assert_eq!(
            frame_for(Effect::Breathing, 0.0, 1.0, color)["a"],
            Color::OFF
        );
        assert_eq!(frame_for(Effect::Breathing, 1.0, 1.0, color)["a"], color);
        assert_eq!(frame_for(Effect::Blink, 0.0, 1.0, color)["a"], color);
        assert_eq!(frame_for(Effect::Blink, 1.1, 1.0, color)["a"], Color::OFF);
        assert_eq!(frame_for(Effect::Snake, 0.0, 1.0, color)["esc"], color);
    }
    #[test]
    fn frames_are_repeatable_and_change_over_time() {
        for effect in [
            Effect::Wave,
            Effect::Rainbow,
            Effect::Random,
            Effect::Scan,
            Effect::Snake,
        ] {
            assert_eq!(
                frame_for(effect, 1.0, 2.0, Color::new(255, 0, 0)),
                frame_for(effect, 1.0, 2.0, Color::new(255, 0, 0))
            );
            assert_ne!(
                frame_for(effect, 0.0, 2.0, Color::new(255, 0, 0)),
                frame_for(effect, 0.5, 2.0, Color::new(255, 0, 0))
            );
        }
    }
}
