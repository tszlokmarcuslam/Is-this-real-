//! Screen OCR via Windows.Media.Ocr (replaces tesseract.js). Boxes are in the image's physical pixels.
use crate::types::{Rect, TextBlock};
use anyhow::Result;
use image::RgbaImage;

pub async fn blocks(img: &RgbaImage) -> Result<Vec<TextBlock>> {
    let (w, h) = img.dimensions();
    let mut bgra = img.as_raw().clone();
    for p in bgra.chunks_exact_mut(4) {
        p.swap(0, 2);
    }
    let lines = tokio::task::spawn_blocking(move || recognize(bgra, w, h)).await??;
    Ok(group(lines))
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

    /// Needs a Windows OCR language pack; run with `cargo test -- --ignored`.
    #[tokio::test]
    #[ignore]
    async fn recognizes_the_live_screen() {
        let shot = crate::capture::capture_primary().unwrap();
        let b = blocks(&shot.img).await.unwrap();
        assert!(!b.is_empty());
    }
}
