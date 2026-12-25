//! "AI-made?": was this text, picture, video or page made by generative AI?
//! Everything here is an estimate. A verdict of False means "likely AI", True "likely human", Unsure "can't tell".
use crate::{
    capture,
    factcheck::{msgs, StatusGuard},
    llm::chat,
    ocr, pet,
    prompts::{AI_PICTURE_PROMPT, AI_TEXT_PROMPT},
    types::{TextBlock, Verdict, VerdictKind},
    verdict::extract_json,
};
use image::{imageops, RgbaImage};
use serde_json::json;

#[derive(Debug, PartialEq)]
enum Kind {
    Text,
    Page,
    Picture,
}

fn words(s: &str) -> usize {
    s.split_whitespace().count()
}

/// Paragraphs are text, scattered labels or a whole site around the paragraphs are a page or app, hardly any words is a picture.
fn kind(blocks: &[TextBlock]) -> Kind {
    let total: usize = blocks.iter().map(|b| words(&b.text)).sum();
    let in_paragraphs: usize = blocks.iter().map(|b| words(&b.text)).filter(|n| *n >= 12).sum();
    if total < 8 {
        Kind::Picture
    } else if blocks.len() <= 12 && (blocks.len() == 1 || in_paragraphs * 10 >= total * 6) {
        Kind::Text
    } else {
        Kind::Page
    }
}

fn result(what: &str, verdict: VerdictKind, summary: String) -> Verdict {
    Verdict { verdict, claim: what.into(), summary, sources: vec![], basis: Some("ai-check".into()) }
}

/// `more_frames` captures the same region again if it is moving (empty for a still); only awaited for pictures.
pub async fn check(img: RgbaImage, more_frames: impl std::future::Future<Output = anyhow::Result<Vec<RgbaImage>>>) -> anyhow::Result<Verdict> {
    pet::status(Some("Looking closely…"));
    let _done = StatusGuard;
    let blocks = ocr::blocks(&img).await.unwrap_or_default();
    let text = blocks.iter().map(|b| b.text.as_str()).collect::<Vec<_>>().join("\n");
    match kind(&blocks) {
        Kind::Page => return Ok(page(&img, &text)),
        Kind::Text => {
            pet::status(Some("Reading the writing style…"));
            let text: String = text.chars().take(2000).collect();
            return Ok(text_verdict(&chat("vision", msgs(AI_TEXT_PROMPT, json!(text)), true).await?));
        }
        Kind::Picture => {}
    }
    let mut frames = vec![img];
    frames.extend(more_frames.await?);
    let what = if frames.len() > 1 { "Video" } else { "Picture" };
    if let Some(mark) = ai_mark(&text) {
        return Ok(result(what, VerdictKind::False, format!("It carries the label \"{mark}\".")));
    }
    pet::status(Some("Checking for AI traces… (first time downloads 23 MB)"));
    match detect(&frames).await {
        Ok(p) => return Ok(detector_verdict(what, p)),
        Err(e) => eprintln!("AI detector unavailable, asking the vision model: {e:#}"),
    }
    pet::status(Some(if frames.len() > 1 { "Comparing video frames…" } else { "Looking for AI mistakes…" }));
    let user = json!([
        { "type": "text", "text": "Inspect this." },
        { "type": "image_url", "image_url": { "url": capture::model_url(&grid(&frames)) } }
    ]);
    Ok(picture_verdict(what, &chat("vision", msgs(AI_PICTURE_PROMPT, user), true).await?))
}

fn text_verdict(reply: &str) -> Verdict {
    let v = extract_json(reply).unwrap_or_default();
    let quote = |k: &str| v[k].as_str().unwrap_or("").trim().to_string();
    let (specific, generic) = (quote("specific"), quote("generic"));
    match v["ai_score"].as_f64() {
        Some(s) if s >= 7.0 && !generic.is_empty() => {
            result("Text", VerdictKind::False, format!("It is smooth and generic, with nothing personal or specific: \"{generic}\"."))
        }
        Some(s) if s <= 3.0 && !specific.is_empty() => {
            result("Text", VerdictKind::True, format!("It has the kind of specific detail people write: \"{specific}\"."))
        }
        _ => result("Text", VerdictKind::Unsure, "The signs are mixed, or there is too little text.".into()),
    }
}

/// Mean detector score over the frames.
async fn detect(frames: &[RgbaImage]) -> anyhow::Result<f64> {
    let mut sum = 0.0;
    for f in frames {
        sum += pet::ai_score(&detector_input(f)).await?;
    }
    Ok(sum / frames.len() as f64)
}

/// What the detector was trained on: shortest side 440, then the middle 384x384.
fn detector_input(img: &RgbaImage) -> RgbaImage {
    let scale = 440.0 / img.width().min(img.height()) as f64;
    let side = |v: u32| ((v as f64 * scale).round() as u32).max(440);
    let (w, h) = (side(img.width()), side(img.height()));
    let big = imageops::resize(img, w, h, imageops::FilterType::CatmullRom);
    imageops::crop_imm(&big, (w - 384) / 2, (h - 384) / 2, 384, 384).to_image()
}

/// Measured on 42 Wikimedia Commons pictures: at 95% it flags 0 of 18 real photos but catches only 6 of 24 AI pictures,
/// and 11 of those 24 score under 10%. Abstract 3D renders made by people reach 90-99%.
/// So only a very high score is a verdict, and a low one says nothing.
fn detector_verdict(what: &str, p: f64) -> Verdict {
    let pct = (p * 100.0).round();
    if p >= 0.95 {
        return result(what, VerdictKind::False, format!("The detector is {pct}% sure it sees traces of an AI image generator. 3D art can fool it."));
    }
    let summary = if p <= 0.1 {
        format!("The detector found no AI traces ({pct}%), but it misses many pictures from newer AI tools, so this doesn't mean it is real.")
    } else {
        format!("The detector isn't sure ({pct}% AI).")
    };
    result(what, VerdictKind::Unsure, summary)
}

/// A small model's word is not enough to call a picture AI-made, so a mistake it spots is only reported as a clue.
fn picture_verdict(what: &str, reply: &str) -> Verdict {
    let v = extract_json(reply).unwrap_or_default();
    let summary = match v["mistake"].as_str().map(str::trim) {
        Some("") => "I see no obvious AI mistakes, but good AI pictures have none, so this doesn't prove it is real.".into(),
        Some(m) => format!("Possible AI mistake, look for yourself: {m}"),
        None => "I couldn't make sense of it. Try a closer snip.".into(),
    };
    result(what, VerdictKind::Unsure, summary)
}

/// A generator's own label or watermark, readable in a picture with next to no other text.
fn ai_mark(text: &str) -> Option<&'static str> {
    let t = format!(" {} ", text.to_lowercase().split(|c: char| !c.is_alphanumeric()).filter(|w| !w.is_empty()).collect::<Vec<_>>().join(" "));
    ["made with ai", "ai generated", "generated by ai", "generated with ai", "midjourney", "sora", "dall e", "stable diffusion"]
        .into_iter()
        .find(|m| t.contains(&format!(" {m} ")))
}

/// Stock phrases and sample data that AI page builders reuse.
const CLICHES: [&str; 24] = [
    "supercharge your", "unlock the power", "unlock your", "elevate your", "transform your", "streamline your",
    "take your business to the next level", "all-in-one platform", "seamlessly", "effortlessly", "lightning fast", "blazing fast",
    "enterprise-grade", "secure by design", "powerful analytics", "ai-powered", "get started free", "watch demo",
    "trusted by thousands", "loved by", "welcome back", "here's what's happening", "from last month", "45,231.89",
];

/// Pages are measured, not judged by the model: small vision models "see" whichever signs the prompt lists.
// shortcut: knows only the common purple-gradient template look, add signs as styles change
fn page(img: &RgbaImage, text: &str) -> Verdict {
    let t = text.to_lowercase().replace('’', "'").split_whitespace().collect::<Vec<_>>().join(" ");
    let mut signs: Vec<String> = CLICHES.iter().filter(|c| t.contains(**c)).map(|c| format!("\"{c}\"")).collect();
    if mostly_purple(img) {
        signs.insert(0, "a purple-violet colour scheme".into());
    }
    let list = signs.iter().take(4).cloned().collect::<Vec<_>>().join(", ");
    match signs.len() {
        0 => result("Page", VerdictKind::Unsure, "It has none of the usual AI-template signs, but that doesn't prove people made it.".into()),
        1 | 2 => result("Page", VerdictKind::Unsure, format!("Only a weak hint of an AI template: {list}.")),
        _ => result("Page", VerdictKind::False, format!("It matches the usual AI-template look: {list}.")),
    }
}

fn mostly_purple(img: &RgbaImage) -> bool {
    let (mut seen, mut coloured, mut purple) = (0u32, 0u32, 0u32);
    for p in img.pixels().step_by(37) {
        let [r, g, b, _] = p.0.map(f32::from);
        seen += 1;
        let (max, min) = (r.max(g).max(b), r.min(g).min(b));
        if max < 90.0 || (max - min) / max < 0.35 {
            continue; // grey, near-white or near-black
        }
        coloured += 1;
        let d = max - min;
        let hue = if max == r {
            60.0 * ((g - b) / d).rem_euclid(6.0)
        } else if max == g {
            60.0 * ((b - r) / d + 2.0)
        } else {
            60.0 * ((r - g) / d + 4.0)
        };
        purple += (228.0..=325.0).contains(&hue) as u32;
    }
    coloured * 200 >= seen && purple * 2 >= coloured
}

/// Whether more than 5% of the region changed: a blinking caret or clock is not a video.
pub fn moved(a: &RgbaImage, b: &RgbaImage) -> bool {
    let diff = |(p, q): (&image::Rgba<u8>, &image::Rgba<u8>)| (0..3).map(|i| p[i].abs_diff(q[i]) as u32).sum::<u32>() > 45;
    let changed = a.pixels().zip(b.pixels()).filter(|x| diff(*x)).count();
    changed * 20 > a.pixels().len()
}

/// One frame as is, four as a 2x2 grid, so a video costs the model a single image.
fn grid(frames: &[RgbaImage]) -> RgbaImage {
    if frames.len() == 1 {
        return frames[0].clone();
    }
    let (w, h) = frames[0].dimensions();
    let mut out = RgbaImage::new(w * 2, h * 2);
    for (i, f) in frames.iter().enumerate() {
        imageops::replace(&mut out, f, (i as u32 % 2 * w) as i64, (i as u32 / 2 * h) as i64);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::types::Rect;
    use image::Rgba;

    fn blocks(texts: &[&str]) -> Vec<TextBlock> {
        texts.iter().map(|t| TextBlock { text: t.to_string(), rect: Rect::default() }).collect()
    }

    #[test]
    fn tells_text_pages_and_pictures_apart() {
        let para = "one two three four five six seven eight nine ten eleven twelve thirteen";
        assert_eq!(kind(&blocks(&["Sunset"])), Kind::Picture);
        assert_eq!(kind(&blocks(&[para])), Kind::Text);
        assert_eq!(kind(&blocks(&["A title", para, para])), Kind::Text);
        assert_eq!(kind(&blocks(&["Home", "Pricing", "Get Started", "Watch Demo", "Fast", "Secure", "Log in"])), Kind::Page);
        assert_eq!(kind(&blocks(&[para; 13])), Kind::Page);
    }

    #[test]
    fn page_needs_several_signs() {
        let purple = RgbaImage::from_pixel(100, 100, Rgba([118, 75, 162, 255]));
        let orange = RgbaImage::from_pixel(100, 100, Rgba([255, 102, 0, 255]));
        assert_eq!(page(&purple, "Supercharge Your Workflow\nWatch Demo").verdict, VerdictKind::False);
        assert_eq!(page(&purple, "Stream now").verdict, VerdictKind::Unsure);
        assert_eq!(page(&orange, "Hacker News new past comments").verdict, VerdictKind::Unsure);
    }

    #[test]
    fn text_needs_a_score_and_a_quote() {
        let v = |s: &str| text_verdict(s).verdict;
        assert_eq!(v(r#"{"specific":"","generic":"a journey","ai_score":8}"#), VerdictKind::False);
        assert_eq!(v(r#"{"specific":"Dave, 70 mins","generic":"","ai_score":2}"#), VerdictKind::True);
        assert_eq!(v(r#"{"specific":"","generic":"","ai_score":9}"#), VerdictKind::Unsure);
        assert_eq!(v("nonsense"), VerdictKind::Unsure);
    }

    #[test]
    fn only_a_label_makes_a_picture_ai() {
        assert_eq!(ai_mark("Made with AI"), Some("made with ai"));
        assert_eq!(ai_mark("Soravia Hotel"), None);
        assert_eq!(picture_verdict("Picture", r#"{"mistake":"six fingers"}"#).verdict, VerdictKind::Unsure);
    }

    #[test]
    fn detector_gets_a_square_and_only_high_scores_decide() {
        for (w, h) in [(1920, 1080), (30, 700), (440, 440)] {
            assert_eq!(detector_input(&RgbaImage::new(w, h)).dimensions(), (384, 384));
        }
        assert_eq!(detector_verdict("Picture", 0.97).verdict, VerdictKind::False);
        assert_eq!(detector_verdict("Picture", 0.9).verdict, VerdictKind::Unsure);
        assert_eq!(detector_verdict("Picture", 0.01).verdict, VerdictKind::Unsure);
    }

    #[test]
    fn video_is_seen_by_movement_and_tiled() {
        let a = RgbaImage::from_pixel(20, 10, Rgba([0, 0, 0, 255]));
        let mut caret = a.clone();
        caret.put_pixel(3, 3, Rgba([255; 4]));
        let b = RgbaImage::from_pixel(20, 10, Rgba([200, 0, 0, 255]));
        assert!(!moved(&a, &caret));
        assert!(moved(&a, &b));
        let g = grid(&[a.clone(), b.clone(), a, b]);
        assert_eq!((g.dimensions(), g.get_pixel(20, 0)[0], g.get_pixel(0, 10)[0]), ((40, 20), 200, 0));
    }

    /// Real OCR and model on image files: SAMPLES="a.png;b.jpg" cargo test real_samples -- --ignored --nocapture
    #[tokio::test]
    #[ignore]
    async fn real_samples() {
        for path in std::env::var("SAMPLES").unwrap().split(';') {
            let img = image::open(path).unwrap().to_rgba8();
            let t = std::time::Instant::now();
            let v = check(img.clone(), async { Ok(vec![]) }).await.unwrap();
            println!("AI    {path} {:.1}s {} {:?}: {}", t.elapsed().as_secs_f32(), v.claim, v.verdict, v.summary);
        }
    }
}
