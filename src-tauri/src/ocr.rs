//! Screen OCR via Windows.Media.Ocr (replaces tesseract.js). Boxes are in the image's physical pixels.
use crate::types::{Rect, TextBlock};
use anyhow::Result;
use image::{imageops, RgbaImage};

pub async fn blocks(img: &RgbaImage) -> Result<Vec<TextBlock>> {
    let (w, h) = img.dimensions();
    let mut bgra = img.as_raw().clone();
    for p in bgra.chunks_exact_mut(4) {
        p.swap(0, 2);
    }
    let lines = tokio::task::spawn_blocking(move || recognize(bgra, w, h)).await??;
    Ok(group(lines))
}

const LEAD_IN: &str = "The answer to this sum is";

/// Windows OCR ignores a lone "1+1", but reads it on the same line as ordinary words: put the snip's ink after
/// a picture of LEAD_IN. The result is a guess, so only use it if it parses as a sum.
pub async fn lone_line(img: &RgbaImage) -> Option<String> {
    let line = after_lead_in(img)?;
    let text = blocks(&line).await.ok()?.into_iter().map(|b| b.text).collect::<Vec<_>>().join(" ");
    Some(text.strip_prefix(LEAD_IN)?.trim().to_string())
}

fn after_lead_in(img: &RgbaImage) -> Option<RgbaImage> {
    let grey = imageops::grayscale(img);
    let paper = grey.get_pixel_checked(0, 0)?[0];
    let (mut x0, mut y0, mut x1, mut y1) = (u32::MAX, u32::MAX, 0, 0);
    for (x, y, _) in grey.enumerate_pixels().filter(|(_, _, p)| p[0].abs_diff(paper) > 60) {
        (x0, y0, x1, y1) = (x0.min(x), y0.min(y), x1.max(x), y1.max(y));
    }
    if x0 > x1 {
        return None; // blank
    }
    let (w, h) = (x1 - x0 + 1, y1 - y0 + 1);
    if h > 300 || w < h {
        return None; // a picture, not a line of text
    }
    let mut ink = imageops::crop_imm(&grey, x0, y0, w, h).to_image();
    if paper < 128 {
        imageops::invert(&mut ink);
    }
    let ink = imageops::resize(&ink, (w * 28 / h).max(1), 28, imageops::FilterType::CatmullRom);
    let lead = image::load_from_memory(include_bytes!("ocr_lead_in.png")).ok()?.to_luma8();
    let mut out = image::GrayImage::from_pixel(lead.width() + ink.width() + 40, lead.height(), image::Luma([255]));
    imageops::replace(&mut out, &lead, 0, 0);
    imageops::replace(&mut out, &ink, lead.width() as i64, 42);
    Some(image::DynamicImage::ImageLuma8(out).to_rgba8())
}

#[cfg(windows)]
fn recognize(bgra: Vec<u8>, w: u32, h: u32) -> Result<Vec<(String, Rect)>> {
    use windows::{
        Graphics::Imaging::{BitmapAlphaMode, BitmapPixelFormat, SoftwareBitmap},
        Media::Ocr::OcrEngine,
        Storage::Streams::DataWriter,
    };
    let writer = DataWriter::new()?;
    writer.WriteBytes(&bgra)?;
    let bitmap = SoftwareBitmap::CreateCopyWithAlphaFromBuffer(
        &writer.DetachBuffer()?,
        BitmapPixelFormat::Bgra8,
        w as i32,
        h as i32,
        BitmapAlphaMode::Premultiplied,
    )?;
    let engine = OcrEngine::TryCreateFromUserProfileLanguages().map_err(|_| {
        anyhow::anyhow!("Windows OCR is unavailable: add a language with OCR support in Settings > Time & language.")
    })?;
    let result = engine.RecognizeAsync(&bitmap)?.get()?;
    let mut out = Vec::new();
    for line in result.Lines()? {
        let mut r: Option<Rect> = None;
        for word in line.Words()? {
            let b = word.BoundingRect()?;
            let wr = Rect { x: b.X as f64, y: b.Y as f64, width: b.Width as f64, height: b.Height as f64 };
            r = Some(r.map_or(wr, |r| union(r, wr)));
        }
        if let Some(r) = r {
            out.push((line.Text()?.to_string(), r));
        }
    }
    Ok(out)
}

#[cfg(not(windows))]
fn recognize(_: Vec<u8>, _: u32, _: u32) -> Result<Vec<(String, Rect)>> {
    anyhow::bail!("Screen OCR needs Windows.")
}

fn union(a: Rect, b: Rect) -> Rect {
    let (x, y) = (a.x.min(b.x), a.y.min(b.y));
    Rect { x, y, width: (a.x + a.width).max(b.x + b.width) - x, height: (a.y + a.height).max(b.y + b.height) - y }
}

/// Lines -> paragraph blocks (what tesseract's `paragraphs` gave): a line joins the most recent block whose
/// last line sits just above it, overlaps it horizontally and has a similar height.
fn group(lines: Vec<(String, Rect)>) -> Vec<TextBlock> {
    let mut blocks: Vec<(TextBlock, Rect)> = Vec::new(); // (block, its last line)
    for (text, r) in lines {
        let hit = blocks.iter_mut().rev().find(|(_, last)| {
            let gap = r.y - (last.y + last.height);
            let ratio = r.height / last.height.max(1.0);
            gap > -0.5 * last.height
                && gap < 0.8 * last.height.max(r.height)
                && r.x < last.x + last.width
                && last.x < r.x + r.width
                && (0.66..1.5).contains(&ratio)
        });
        match hit {
            Some((b, last)) => {
                b.text.push('\n');
                b.text.push_str(&text);
                b.rect = union(b.rect, r);
                *last = r;
            }
            None => blocks.push((TextBlock { text, rect: r }, r)),
        }
    }
    blocks.into_iter().map(|(b, _)| b).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn l(text: &str, x: f64, y: f64, w: f64) -> (String, Rect) {
        (text.into(), Rect { x, y, width: w, height: 20.0 })
    }

    #[test]
    fn groups_close_overlapping_lines_into_paragraphs() {
        let b = group(vec![
            l("first line", 100.0, 100.0, 400.0),
            l("second line", 100.0, 126.0, 300.0),
            l("side column", 600.0, 100.0, 200.0), // same row, no horizontal overlap
            l("far below", 100.0, 300.0, 400.0),   // big vertical gap
        ]);
        let texts: Vec<_> = b.iter().map(|b| b.text.as_str()).collect();
        assert_eq!(texts, ["first line\nsecond line", "side column", "far below"]);
        assert_eq!(b[0].rect, Rect { x: 100.0, y: 100.0, width: 400.0, height: 46.0 });
    }

    #[test]
    fn heading_with_much_taller_text_stays_separate() {
        let mut h = l("Heading", 100.0, 60.0, 400.0);
        h.1.height = 40.0;
        assert_eq!(group(vec![h, l("body", 100.0, 105.0, 400.0)]).len(), 2);
    }

    #[test]
    fn lead_in_takes_a_line_but_not_a_picture_or_blank() {
        let mut img = RgbaImage::from_pixel(300, 200, image::Rgba([20, 20, 20, 255]));
        assert!(after_lead_in(&img).is_none());
        imageops::replace(&mut img, &RgbaImage::from_pixel(80, 20, image::Rgba([250, 250, 250, 255])), 50, 60);
        let out = after_lead_in(&img).unwrap();
        assert!(out.get_pixel(out.width() - 60, 50)[0] < 20); // light on dark comes out dark on white
        let picture = RgbaImage::from_fn(300, 400, |x, _| image::Rgba([(x % 256) as u8; 4]));
        assert!(after_lead_in(&picture).is_none());
    }

    /// Needs a Windows OCR language pack; run with `cargo test -- --ignored`.
    #[tokio::test]
    #[ignore]
    async fn recognizes_the_live_screen() {
        let shot = crate::capture::capture_primary().unwrap();
        let b = blocks(&shot.img).await.unwrap();
        assert!(!b.is_empty());
    }
}
