//! Port of src/main/autopilot.ts plus index.ts' onMisinfo handler: every `autopilotSeconds`, OCR the primary
//! screen, fact-check text that is new since the last frame, and walk the pet to anything false.
use crate::{
    capture::{self, Shot},
    diff, factcheck, ocr, pet, settings,
    types::{Bubble, Rect, TextBlock, Verdict, VerdictKind},
};
use std::{
    collections::HashSet,
    time::{Duration, Instant},
};
use tauri::{async_runtime::JoinHandle, AppHandle, Manager};

const OVERLAY_SECS: u64 = 15;

pub struct Autopilot {
    task: JoinHandle<()>,
}

pub fn start(app: AppHandle) -> Autopilot {
    let every = Duration::from_secs_f64(settings::get().autopilot_seconds.max(1.0));
    let task = tauri::async_runtime::spawn(async move {
        let mut seen = HashSet::new();
        let mut overlay_until: Option<Instant> = None;
        loop {
            if let Err(e) = tick(&app, &mut seen, &mut overlay_until).await {
                eprintln!("autopilot tick failed: {e:#}");
            }
            tokio::time::sleep(every).await; // after the run so ticks never overlap
        }
    });
    Autopilot { task }
}

impl Autopilot {
    /// Cancels at the next await point, like the TS `stopped` checks. Clearing the overlay is the caller's job.
    pub fn stop(self) {
        self.task.abort();
    }
}

async fn tick(app: &AppHandle, seen: &mut HashSet<String>, overlay_until: &mut Option<Instant>) -> anyhow::Result<()> {
    // shortcut: the 15 s overlay timeout is checked once per tick, so it lasts up to one interval longer.
    if overlay_until.is_some_and(|t| Instant::now() >= t) {
        *overlay_until = None;
        let _ = pet::overlay_boxes(app, vec![]);
    }
    let shot = tokio::task::spawn_blocking(capture::capture_primary).await??;
    let pet_box = pet_px(app, &shot);
    let s = shot.scale;
    let blocks: Vec<TextBlock> = ocr::blocks(&shot.img)
        .await?
        .into_iter()
        .filter(|b| !diff::intersects(&b.rect, &pet_box)) // never fact-check the pet's own bubble
        .map(|mut b| {
            // OCR runs on physical pixels; overlay and pet work in DIP
            let r = b.rect;
            b.rect = Rect { x: r.x / s, y: r.y / s, width: r.width / s, height: r.height / s };
            b
        })
        .collect();
    // shortcut: exact-text diff, so OCR jitter between frames re-checks unchanged text; use fuzzy matching if that costs too much
    for block in diff::new_blocks(seen, &blocks, 40).into_iter().take(3) {
        let Some(claim) = factcheck::triage_task(&block.text, "autopilot").await?.into_iter().next() else { continue };
        let verdict = factcheck::check_claim(&claim).await;
        if verdict.verdict == VerdictKind::False && !pet::is_checking(app) {
            on_misinfo(app, &shot, block.rect, verdict).await;
            *overlay_until = Some(Instant::now() + Duration::from_secs(OVERLAY_SECS));
        }
    }
    Ok(())
}

/// Pet window bounds in physical px relative to the captured monitor (empty if there is no pet window).
fn pet_px(app: &AppHandle, shot: &Shot) -> Rect {
    let Some(w) = app.get_webview_window("pet") else { return Rect::default() };
    match (w.outer_position(), w.outer_size()) {
        (Ok(p), Ok(z)) => Rect {
            x: (p.x - shot.x) as f64,
            y: (p.y - shot.y) as f64,
            width: z.width as f64,
            height: z.height as f64,
        },
        _ => Rect::default(),
    }
}

/// `b` is in DIP relative to the monitor. Sit to the right of the text if there's room, else to its left.
async fn on_misinfo(app: &AppHandle, shot: &Shot, b: Rect, verdict: Verdict) {
    let s = shot.scale;
    let (dx, dy, dw) = (shot.x as f64 / s, shot.y as f64 / s, shot.img.width() as f64 / s);
    // positions are for the pet window; place the cat itself (pet::CAT_*) beside the text, centred on it vertically
    let right = dx + b.x + b.width + 8.0;
    let cat_w = pet::CAT_RIGHT - pet::CAT_LEFT;
    let x = if right + cat_w <= dx + dw { right - pet::CAT_LEFT } else { dx + b.x - 8.0 - pet::CAT_RIGHT };
    let cat_mid = pet::PET_H - pet::CAT_AREA_H / 2.0;
    let _ = pet::walk_to(app, x, dy + b.y + b.height / 2.0 - cat_mid, "running").await;
    let _ = pet::overlay_boxes(app, vec![b]);
    // = index.ts showVerdict(verdict, true)
    let _ = pet::set_state(app, "verdict_false");
    let _ = pet::show_bubble(app, Some(Bubble { verdict: Some(verdict), text: None, subtle: Some(true) }));
}
