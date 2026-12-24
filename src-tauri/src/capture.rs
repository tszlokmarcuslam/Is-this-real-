//! Primary-monitor screenshot (replaces src/main/capture.ts' desktopCapturer).
use crate::types::Rect;
use anyhow::{anyhow, Result};
use base64::Engine;
use image::{imageops, ImageFormat, RgbaImage};
use std::io::Cursor;

/// Physical pixels; `x`/`y` = monitor origin in physical px, `scale` = monitor scale factor (DIP -> px).
pub struct Shot {
    pub img: RgbaImage,
    pub scale: f64,
    pub x: i32,
    pub y: i32,
}

/// Blocking (tens of ms): call from spawn_blocking in async code.
pub fn capture_primary() -> Result<Shot> {
    let monitors = xcap::Monitor::all()?;
    let m = monitors
        .iter()
        .find(|m| m.is_primary().unwrap_or(false))
        .or(monitors.first())
        .ok_or_else(|| anyhow!("Could not capture the screen."))?;
    Ok(Shot { img: m.capture_image()?, scale: m.scale_factor()? as f64, x: m.x()?, y: m.y()? })
}

/// `dip` is relative to the monitor's top-left, in DIP; clamped to the image.
pub fn crop(shot: &Shot, dip: Rect) -> RgbaImage {
    let (w, h) = shot.img.dimensions();
    let px = |v: f64, max: u32| (v * shot.scale).round().clamp(0.0, max as f64) as u32;
    let (x, y) = (px(dip.x, w), px(dip.y, h));
    let cw = px(dip.width, w - x);
    let ch = px(dip.height, h - y);
    imageops::crop_imm(&shot.img, x, y, cw, ch).to_image()
}

pub fn png(img: &RgbaImage) -> Vec<u8> {
    let mut out = Vec::new();
    img.write_to(&mut Cursor::new(&mut out), ImageFormat::Png).expect("PNG encode to memory cannot fail");
    out
}

pub fn data_url(png: &[u8]) -> String {
    format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(png))
}

/// Data URL for a vision model, at most 1280 px a side: they shrink pictures anyway, and big ones only cost time.
pub fn model_url(img: &RgbaImage) -> String {
    let scale = 1280.0 / img.width().max(img.height()) as f64;
    if scale >= 1.0 {
        return data_url(&png(img));
    }
    let side = |v: u32| ((v as f64 * scale).round() as u32).max(1);
    data_url(&png(&imageops::resize(img, side(img.width()), side(img.height()), imageops::FilterType::Triangle)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn crop_converts_dip_to_px_and_clamps() {
        let shot = Shot { img: RgbaImage::new(200, 100), scale: 2.0, x: 0, y: 0 };
        let c = crop(&shot, Rect { x: 10.0, y: 10.0, width: 20.0, height: 10.0 });
        assert_eq!(c.dimensions(), (40, 20));
        let c = crop(&shot, Rect { x: 90.0, y: -5.0, width: 50.0, height: 500.0 });
        assert_eq!(c.dimensions(), (20, 100));
        assert!(data_url(&png(&c)).starts_with("data:image/png;base64,iVBOR"));
    }
}
