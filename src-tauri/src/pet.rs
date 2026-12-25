//! Shell: windows, pet state, bubbles, walking/wander, click-through, check/listen/autopilot flows.
//! Port of src/main/index.ts. Pet geometry is tracked in physical px; public coordinates are DIP like Electron.
use std::sync::{LazyLock, Mutex, MutexGuard, OnceLock};
use std::time::{Duration, Instant};

use serde_json::{json, Value};
use tauri::async_runtime::{spawn, spawn_blocking, JoinHandle};
use tauri::webview::{PageLoadEvent, PermissionKind, PermissionResponse};
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent, Wry};
use tokio::sync::oneshot;

use crate::types::{Bubble, Rect, Verdict};

pub const PET_W: f64 = 560.0;
pub const PET_H: f64 = 440.0;
/// Where the cat itself can be inside the pet window, in DIP (pet.css: .pet is 200x200 at right 80 / bottom 10).
/// The rest of the window only holds the bubble (left of the cat), status pill and menu, so it may go off screen.
pub const CAT_LEFT: f64 = 300.0;
pub const CAT_RIGHT: f64 = 460.0;
pub const CAT_AREA_H: f64 = 202.0;

static APP: OnceLock<AppHandle> = OnceLock::new();

/// What the AI is doing right now, shown in the pet's status pill; None hides it.
pub fn status(text: Option<&str>) {
    if let Some(app) = APP.get() {
        let _ = app.emit_to("pet", "pet:status", text);
    }
}

#[derive(Default)]
struct Shell {
    listening: bool,
    autopilot: bool,
    checking: bool,
    walking: bool,
    bubble_open: bool,
    resting: bool,
    last_user_move: Option<Instant>,
    hit_rects: Vec<Rect>,
    snip_image: String,
    snip_tx: Option<oneshot::Sender<Option<Rect>>>,
    ai_score_tx: Option<oneshot::Sender<Option<f64>>>,
    rest_timer: Option<JoinHandle<()>>,
    autopilot_handle: Option<crate::autopilot::Autopilot>,
}

static SHELL: LazyLock<Mutex<Shell>> = LazyLock::new(Default::default);
static LISTEN_QUEUE: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
/// Number of the newest speech chunk; older chunks still waiting for LISTEN_QUEUE are skipped.
static LISTEN_LATEST: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

// Never hold this guard across an .await or while calling into other modules.
fn s() -> MutexGuard<'static, Shell> {
    SHELL.lock().unwrap_or_else(|e| e.into_inner())
}

fn pet(app: &AppHandle) -> Option<WebviewWindow> {
    app.get_webview_window("pet")
}

fn page(name: &str) -> WebviewUrl {
    WebviewUrl::App(format!("{name}.html").into())
}

/// Screen px/s at which a planted paw stays still (src/shared/cat-gait.ts gaitSpeed, PIXEL_SCALE 4).
pub fn gait_speed(gait: &str) -> f64 {
    let (stride, period, stance) = if gait == "running" { (8.0, 0.4, 0.45) } else { (6.0, 0.6, 0.6) };
    stride / (stance * period) * 4.0
}

/// Random f64 in [0, 1) without a rand dependency (RandomState is freshly seeded per call).
fn rand() -> f64 {
    use std::hash::{BuildHasher, Hasher};
    let h = std::collections::hash_map::RandomState::new().build_hasher().finish();
    (h >> 11) as f64 / (1u64 << 53) as f64
}

// ---------- state & bubble ----------

pub fn set_state(app: &AppHandle, state: &str) {
    let _ = app.emit_to("pet", "pet:state", state);
}

/// A verdict bubble also schedules the 12 s return to the rest state (index.ts showVerdict/scheduleRest).
pub fn show_bubble(app: &AppHandle, b: Option<Bubble>) {
    s().bubble_open = b.is_some();
    let verdict = b.as_ref().is_some_and(|b| b.verdict.is_some());
    let _ = app.emit_to("pet", "pet:bubble", b);
    if verdict {
        schedule_rest(app, 12000);
    }
}

fn text_bubble(app: &AppHandle, text: String, subtle: bool) {
    show_bubble(app, Some(Bubble { text: Some(text), subtle: subtle.then_some(true), ..Default::default() }));
}

fn rest_state() -> &'static str {
    let st = s();
    if st.listening {
        "listening"
    } else if st.autopilot {
        "scanning"
    } else {
        "idle"
    }
}

fn clear_rest() {
    let t = s().rest_timer.take();
    if let Some(t) = t {
        t.abort();
    }
}

fn schedule_rest(app: &AppHandle, ms: u64) {
    clear_rest();
    let app = app.clone();
    let t = spawn(async move {
        tokio::time::sleep(Duration::from_millis(ms)).await;
        set_state(&app, rest_state());
    });
    s().rest_timer = Some(t);
}

pub fn show_verdict(app: &AppHandle, v: &Verdict, subtle: bool) {
    let kind = serde_json::to_value(&v.verdict).ok().and_then(|k| k.as_str().map(String::from)).unwrap_or_default();
    set_state(app, &format!("verdict_{kind}"));
    show_bubble(app, Some(Bubble { verdict: Some(v.clone()), subtle: subtle.then_some(true), ..Default::default() }));
}

fn fail(app: &AppHandle, e: impl std::fmt::Display, subtle: bool) {
    clear_rest();
    set_state(app, rest_state());
    text_bubble(app, e.to_string(), subtle);
}

pub fn is_checking(_app: &AppHandle) -> bool {
    s().checking
}

// ---------- geometry & walking ----------

/// Keep the cat inside the work area of the monitor it is heading to (physical px). The window's empty parts may stick
/// out past the screen edges so the cat itself can reach every edge.
fn clamp(app: &AppHandle, win: &WebviewWindow, x: f64, y: f64) -> (f64, f64) {
    let size = win.outer_size().map(|s| (s.width as f64, s.height as f64)).unwrap_or((PET_W, PET_H));
    let m = app.monitor_from_point(x, y).ok().flatten().or_else(|| app.primary_monitor().ok().flatten());
    let Some(m) = m else { return (x.round(), y.round()) };
    let wa = m.work_area();
    let (ax, ay) = (wa.position.x as f64, wa.position.y as f64);
    let (aw, ah) = (wa.size.width as f64, wa.size.height as f64);
    let sf = m.scale_factor();
    let top_slack = (size.1 - CAT_AREA_H * sf).max(0.0);
    (x.min(ax + aw - CAT_RIGHT * sf).max(ax - CAT_LEFT * sf).round(), y.min(ay + ah - size.1).max(ay - top_slack).round())
}

/// Walk the pet window to (x, y) in DIP screen coordinates at gait speed (constant, so planted paws don't slide).
/// Sends 'pet:facing' and sets the gait state; the caller sets the state afterwards (like Electron's walkPetTo).
pub async fn walk_to(app: &AppHandle, x: f64, y: f64, gait: &str) {
    let Some(win) = pet(app) else { return };
    let sf = win.scale_factor().unwrap_or(1.0);
    let Ok(from) = win.outer_position() else { return };
    let (fx, fy) = (from.x as f64, from.y as f64);
    let (tx, ty) = clamp(app, &win, x * sf, y * sf);
    let ms = ((tx - fx).hypot(ty - fy) / (gait_speed(gait) * sf) * 1000.0).max(300.0);
    if tx != fx {
        let _ = app.emit_to("pet", "pet:facing", if tx < fx { "left" } else { "right" });
    }
    s().walking = true;
    set_state(app, gait);
    let start = Instant::now();
    let mut tick = tokio::time::interval(Duration::from_millis(16));
    loop {
        tick.tick().await;
        let t = (start.elapsed().as_secs_f64() * 1000.0 / ms).min(1.0);
        let _ = win.set_position(PhysicalPosition::new((fx + (tx - fx) * t).round() as i32, (fy + (ty - fy) * t).round() as i32));
        if t >= 1.0 {
            break;
        }
    }
    s().walking = false;
}

/// Primary monitor bounds in DIP: (x, y, width, height).
fn primary_bounds(app: &AppHandle) -> (f64, f64, f64, f64) {
    match app.primary_monitor().ok().flatten() {
        Some(m) => {
            let sf = m.scale_factor();
            let (p, sz) = (m.position(), m.size());
            (p.x as f64 / sf, p.y as f64 / sf, sz.width as f64 / sf, sz.height as f64 / sf)
        }
        None => (0.0, 0.0, 1920.0, 1080.0),
    }
}

/// Idle roaming: every 20-45 s maybe stroll 150-450 px along the current "floor" height.
fn wander(app: AppHandle) {
    spawn(async move {
        loop {
            tokio::time::sleep(Duration::from_millis(20000 + (rand() * 25000.0) as u64)).await;
            let Some(win) = pet(&app) else { continue };
            let go = {
                let st = s();
                let idle = !st.walking && !st.checking && !st.bubble_open && !st.listening && !st.autopilot;
                let calm = st.last_user_move.is_none_or(|t| t.elapsed() > Duration::from_secs(30));
                // a sleeping cat mostly stays asleep
                idle && calm && rand() < if st.resting { 0.15 } else { 0.6 }
            };
            if !go {
                continue;
            }
            let (Ok(p), Ok(sf)) = (win.outer_position(), win.scale_factor()) else { continue };
            let dist = (150.0 + rand() * 300.0) * if rand() < 0.5 { -1.0 } else { 1.0 };
            walk_to(&app, p.x as f64 / sf + dist, p.y as f64 / sf, "walking").await;
            set_state(&app, rest_state());
        }
    });
}

pub fn move_by(app: &AppHandle, dx: f64, dy: f64) {
    let Some(win) = pet(app) else { return };
    if !dx.is_finite() || !dy.is_finite() {
        return;
    }
    let (Ok(p), Ok(sf)) = (win.outer_position(), win.scale_factor()) else { return };
    let (x, y) = clamp(app, &win, p.x as f64 + dx * sf, p.y as f64 + dy * sf);
    let _ = win.set_position(PhysicalPosition::new(x as i32, y as i32));
    s().last_user_move = Some(Instant::now());
}

pub fn set_resting(r: bool) {
    s().resting = r;
}

pub fn bubble_closed(app: &AppHandle) {
    s().bubble_open = false;
    clear_rest();
    set_state(app, rest_state());
}

pub fn listen_status(app: &AppHandle, msg: &str) {
    if msg.starts_with("Error") {
        text_bubble(app, msg.to_string(), true);
    }
}

// ---------- click-through (replaces Electron's setIgnoreMouseEvents forward mode) ----------

pub fn set_hit_rects(rects: Vec<Rect>) {
    s().hit_rects = rects;
}

/// Poll the global cursor; the pet window only takes mouse input while the cursor is over a renderer-reported rect.
fn poll_hit_rects(app: AppHandle) {
    spawn(async move {
        let mut last: Option<bool> = None;
        let mut tick = tokio::time::interval(Duration::from_millis(30));
        loop {
            tick.tick().await;
            let Some(win) = pet(&app) else { continue };
            let (Ok(c), Ok(p), Ok(sf)) = (app.cursor_position(), win.outer_position(), win.scale_factor()) else { continue };
            let (lx, ly) = ((c.x - p.x as f64) / sf, (c.y - p.y as f64) / sf);
            let inside = s().hit_rects.iter().any(|r| lx >= r.x && ly >= r.y && lx < r.x + r.width && ly < r.y + r.height);
            if last != Some(inside) && win.set_ignore_cursor_events(!inside).is_ok() {
                last = Some(inside);
            }
        }
    });
}

// ---------- windows ----------

/// Build a window and get a receiver that fires when its page has finished loading.
fn build_loaded(b: WebviewWindowBuilder<'_, Wry, AppHandle>) -> tauri::Result<(WebviewWindow, oneshot::Receiver<()>)> {
    let (tx, rx) = oneshot::channel();
    let tx = Mutex::new(Some(tx));
    let w = b
        .on_page_load(move |_, p| {
            if p.event() == PageLoadEvent::Finished {
                if let Some(tx) = tx.lock().ok().and_then(|mut t| t.take()) {
                    let _ = tx.send(());
                }
            }
        })
        .build()?;
    Ok((w, rx))
}

async fn loaded(rx: oneshot::Receiver<()>) {
    let _ = tokio::time::timeout(Duration::from_secs(10), rx).await;
    // shortcut: React registers its event listeners just after load; a renderer "ready" ping would be exact.
    tokio::time::sleep(Duration::from_millis(300)).await;
}

pub fn create_pet(app: &AppHandle) -> tauri::Result<()> {
    let _ = APP.set(app.clone());
    let (mut x, mut y) = (0.0, 0.0);
    if let Some(m) = app.primary_monitor()? {
        let (wa, sf) = (m.work_area(), m.scale_factor());
        x = (wa.position.x as f64 + wa.size.width as f64) / sf - PET_W;
        y = (wa.position.y as f64 + wa.size.height as f64) / sf - PET_H;
    }
    let win = WebviewWindowBuilder::new(app, "pet", page("pet"))
        .title("Is This Real")
        .inner_size(PET_W, PET_H)
        .position(x, y)
        .transparent(true)
        .decorations(false)
        .resizable(false)
        .skip_taskbar(true)
        .shadow(false)
        .always_on_top(true)
        .focused(false)
        .build()?;
    let _ = win.set_ignore_cursor_events(true);
    poll_hit_rects(app.clone());
    wander(app.clone());
    Ok(())
}

pub fn open_settings(app: &AppHandle) -> tauri::Result<()> {
    if let Some(w) = app.get_webview_window("settings") {
        let _ = w.unminimize();
        return w.set_focus();
    }
    WebviewWindowBuilder::new(app, "settings", page("settings")).title("Settings").inner_size(900.0, 680.0).build()?;
    Ok(())
}

/// Send boxes (DIP, relative to the primary display) to the click-through overlay; creates it on first use.
async fn show_boxes(app: &AppHandle, boxes: Vec<Rect>) {
    if app.get_webview_window("overlay").is_none() {
        let (x, y, w, h) = primary_bounds(app);
        let built = build_loaded(
            WebviewWindowBuilder::new(app, "overlay", page("overlay"))
                .position(x, y)
                .inner_size(w, h)
                .transparent(true)
                .decorations(false)
                .resizable(false)
                .focusable(false)
                .focused(false)
                .skip_taskbar(true)
                .shadow(false)
                .always_on_top(true)
                .visible(false),
        );
        let Ok((win, rx)) = built else { return };
        let _ = win.set_ignore_cursor_events(true);
        loaded(rx).await;
        let _ = win.show();
        if let Some(p) = pet(app) {
            // keep the pet above the highlight (Electron moveTop)
            let _ = p.set_always_on_top(false);
            let _ = p.set_always_on_top(true);
        }
    }
    let _ = app.emit_to("overlay", "overlay:boxes", boxes);
}

/// Sync wrapper for other modules: highlight boxes (empty clears).
pub fn overlay_boxes(app: &AppHandle, boxes: Vec<Rect>) {
    let app = app.clone();
    spawn(async move { show_boxes(&app, boxes).await });
}

// ---------- Check This (snip) ----------

pub fn snip_image() -> String {
    s().snip_image.clone()
}

/// 'snip:done': rect is DIP relative to the snip window (= primary display), or null to cancel.
pub fn snip_done(app: &AppHandle, rect: &Value) {
    let tx = s().snip_tx.take();
    if let Some(tx) = tx {
        let _ = tx.send(valid_rect(rect));
    }
    if let Some(w) = app.get_webview_window("snip") {
        let _ = w.close();
    }
}

fn valid_rect(v: &Value) -> Option<Rect> {
    let r: Rect = serde_json::from_value(v.clone()).ok()?;
    let ok = [r.x, r.y, r.width, r.height].iter().all(|n| n.is_finite()) && r.width >= 4.0 && r.height >= 4.0;
    ok.then_some(r)
}

async fn pick_region(app: &AppHandle) -> anyhow::Result<Option<Rect>> {
    let (tx, rx) = oneshot::channel();
    s().snip_tx = Some(tx);
    let (x, y, w, h) = primary_bounds(app);
    let win = WebviewWindowBuilder::new(app, "snip", page("snip"))
        .position(x, y)
        .inner_size(w, h)
        .transparent(true)
        .decorations(false)
        .resizable(false)
        .skip_taskbar(true)
        .shadow(false)
        .always_on_top(true)
        .focused(true)
        .build()?;
    win.on_window_event(|e| {
        if let WindowEvent::Destroyed = e {
            let tx = s().snip_tx.take();
            if let Some(tx) = tx {
                let _ = tx.send(None);
            }
        }
    });
    Ok(rx.await.ok().flatten())
}

/// `ai`: ask whether the snip was made by AI instead of whether it is true.
pub async fn check(app: AppHandle, ai: bool) {
    {
        let mut st = s();
        if st.checking {
            return;
        }
        st.checking = true;
    }
    if let Err(e) = check_inner(&app, ai).await {
        fail(&app, e, false);
    }
    spawn(crate::llm::keep_loaded(["vision", "factcheck"]));
    s().checking = false;
}

/// Three later frames of the region if it is moving, else none.
async fn more_frames(win: &WebviewWindow, first: image::RgbaImage, rect: Rect) -> anyhow::Result<Vec<image::RgbaImage>> {
    let _ = win.hide(); // the cat moves too: keep it out of the frames
    let mut frames = vec![];
    let done = async {
        for _ in 0..3 {
            tokio::time::sleep(Duration::from_millis(600)).await;
            let f = spawn_blocking(move || anyhow::Ok(crate::capture::crop(&crate::capture::capture_primary()?, rect))).await??;
            if frames.is_empty() && !crate::aicheck::moved(&first, &f) {
                break;
            }
            frames.push(f);
        }
        anyhow::Ok(())
    }
    .await;
    let _ = win.show();
    done.map(|_| frames)
}

async fn check_inner(app: &AppHandle, ai: bool) -> anyhow::Result<()> {
    let Some(win) = pet(app) else { return Ok(()) };
    if !ai {
        spawn(crate::factcheck::warm_up());
    }
    let _ = win.hide();
    tokio::time::sleep(Duration::from_millis(150)).await; // let the compositor drop the pet before capturing
    let shot = spawn_blocking(|| {
        let shot = crate::capture::capture_primary()?;
        let url = crate::capture::data_url(&crate::capture::png(&shot.img));
        anyhow::Ok((shot, url))
    })
    .await;
    let _ = win.show();
    let (shot, url) = shot??;
    s().snip_image = url;
    let rect = pick_region(app).await;
    s().snip_image.clear();
    let Some(rect) = rect? else { return Ok(()) };
    set_state(app, "scanning");
    if ai {
        let img = crate::capture::crop(&shot, rect);
        let v = crate::aicheck::check(img.clone(), more_frames(&win, img, rect)).await?;
        show_verdict(app, &v, false);
        return Ok(());
    }
    let content = crate::factcheck::read_snip(&crate::capture::crop(&shot, rect)).await;
    set_state(app, "thinking");
    let Some(v) = crate::factcheck::check_snip(content).await? else {
        set_state(app, "verdict_unsure");
        text_bubble(app, "I couldn't find anything checkable there.".into(), false);
        schedule_rest(app, 12000);
        return Ok(());
    };
    show_verdict(app, &v, false);
    Ok(())
}

// ---------- modes ----------

pub fn modes() -> Value {
    let st = s();
    json!({ "listening": st.listening, "autopilot": st.autopilot })
}

fn modes_changed(app: &AppHandle) {
    let _ = app.emit("modes:changed", modes());
    if !is_checking(app) {
        set_state(app, rest_state());
    }
}

/// The hidden window that runs in-app models: Whisper and the AI-image detector.
async fn ensure_listen(app: &AppHandle) -> anyhow::Result<()> {
    if app.get_webview_window("listen").is_none() {
        let (_, rx) = build_loaded(
            WebviewWindowBuilder::new(app, "listen", page("listen")).visible(false).on_permission_request(|_, kind| match kind {
                PermissionKind::Microphone => PermissionResponse::Allow,
                _ => PermissionResponse::Default,
            }),
        )?;
        loaded(rx).await;
    }
    Ok(())
}

/// Chance (0-1) that a 384x384 picture was AI-generated. The first call downloads the detector (23 MB).
pub async fn ai_score(img: &image::RgbaImage) -> anyhow::Result<f64> {
    let app = APP.get().ok_or_else(|| anyhow::anyhow!("no app"))?;
    ensure_listen(app).await?;
    let (tx, rx) = oneshot::channel();
    s().ai_score_tx = Some(tx);
    app.emit_to("listen", "detect:run", crate::capture::data_url(&crate::capture::png(img)))?;
    tokio::time::timeout(Duration::from_secs(120), rx).await??.ok_or_else(|| anyhow::anyhow!("the AI-image detector failed"))
}

pub fn ai_score_done(score: Option<f64>) {
    let tx = s().ai_score_tx.take();
    if let Some(tx) = tx {
        let _ = tx.send(score);
    }
}

async fn toggle_listen(app: &AppHandle) -> anyhow::Result<()> {
    let on = {
        let mut st = s();
        st.listening = !st.listening;
        st.listening
    };
    modes_changed(app);
    if !on {
        let _ = app.emit_to("listen", "listen:stop", Value::Null);
        return Ok(());
    }
    ensure_listen(app).await?;
    let st = serde_json::to_value(crate::settings::get())?;
    let stt = &st["routes"]["stt"];
    let _ = app.emit_to(
        "listen",
        "listen:start",
        json!({
            "mic": st["listen"]["mic"].as_bool().unwrap_or(true),
            "system": st["listen"]["system"].as_bool().unwrap_or(true),
            "local": stt["provider"] == "local",
            "model": stt["model"],
        }),
    );
    Ok(())
}

pub fn listen_text(app: &AppHandle, text: String) {
    if text.trim().is_empty() {
        return;
    }
    let app = app.clone();
    let me = LISTEN_LATEST.fetch_add(1, std::sync::atomic::Ordering::SeqCst) + 1;
    spawn(async move {
        let _turn = LISTEN_QUEUE.lock().await;
        // keep up with the conversation: if newer speech arrived while this chunk waited, it is stale
        if LISTEN_LATEST.load(std::sync::atomic::Ordering::SeqCst) != me {
            return;
        }
        match crate::factcheck::triage(&text).await {
            Ok(claims) => {
                for claim in claims.iter().take(2) {
                    let v = crate::factcheck::check_claim(claim).await;
                    let show = {
                        let st = s();
                        st.listening && !st.checking
                    };
                    if show && serde_json::to_value(&v.verdict).ok().and_then(|k| k.as_str().map(|k| k != "unsure")).unwrap_or(false) {
                        show_verdict(&app, &v, true);
                    }
                }
            }
            Err(e) => fail(&app, e, true),
        }
    });
}

fn toggle_autopilot(app: &AppHandle) {
    let on = {
        let mut st = s();
        st.autopilot = !st.autopilot;
        st.autopilot
    };
    modes_changed(app);
    if !on {
        let a = s().autopilot_handle.take();
        if let Some(a) = a {
            a.stop();
        }
        if app.get_webview_window("overlay").is_some() {
            overlay_boxes(app, vec![]);
        }
        return;
    }
    let a = crate::autopilot::start(app.clone());
    s().autopilot_handle = Some(a);
}

/// 'pet:action', tray menu and the global shortcut.
pub fn action(app: &AppHandle, name: &str) {
    let app = app.clone();
    match name {
        "check" => {
            spawn(check(app, false));
        }
        "aicheck" => {
            spawn(check(app, true));
        }
        "listen" => {
            spawn(async move {
                if let Err(e) = toggle_listen(&app).await {
                    fail(&app, e, false);
                }
            });
        }
        "autopilot" => toggle_autopilot(&app),
        "settings" => {
            spawn(async move {
                if let Err(e) = open_settings(&app) {
                    fail(&app, e, false);
                }
            });
        }
        "quit" => app.exit(0),
        _ => {}
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn gait_speed_matches_ts() {
        assert!((super::gait_speed("walking") - 6.0 / 0.36 * 4.0).abs() < 1e-9);
        assert!((super::gait_speed("running") - 8.0 / 0.18 * 4.0).abs() < 1e-9);
        let r = super::rand();
        assert!((0.0..1.0).contains(&r));
    }
}
