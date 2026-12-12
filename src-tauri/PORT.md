# Electron -> Tauri port: contract for parallel work

Goal: same app, Rust backend (Tauri 2), same React renderer (plain Vite multi-page). Behaviour = the Electron
code in `src/main/*.ts` + `src/shared/*.ts` (read them: they are the spec). Channel list: `src/shared/ipc.ts`.

## IPC bridge (keeps renderer code unchanged)
- Rust commands (in `ipc.rs`, owner D):
  - `ipc_invoke(window: tauri::WebviewWindow, channel: String, args: Vec<serde_json::Value>) -> Result<Value, String>`
  - `ipc_send(window, channel: String, args: Vec<Value>) -> Result<(), String>`
- JS shim `src/renderer/src/api.ts` (owner C) defines `window.api.invoke/send/on` on top of
  `@tauri-apps/api` `invoke('ipc_invoke', {channel, args})`, `invoke('ipc_send', ...)`, and
  `getCurrentWebviewWindow().listen(channel, e => cb(e.payload))`.
- Main -> renderer events: Rust `app.emit_to(label, channel, payload)` (or `app.emit` for all windows) with ONE
  JSON payload (use `null` for none). Event names are the channel names as-is (e.g. `pet:state`).
- Binary args: the shim sends an `ArrayBuffer` as `{"__b64": "<base64>"}`; Rust decodes with `ipc::bytes_arg`.
- Window labels: `pet`, `snip`, `overlay`, `settings`, `listen`. HTML entries keep their names: `pet.html`, etc.
- NEW channel (Tauri has no click-through "forward" mode): renderer sends `'pet:hitRects'` (rects: Box[] in DIP,
  relative to the pet window) whenever the cat/menu/bubble area changes; Rust polls the cursor (~30 ms) and calls
  `set_ignore_cursor_events(!inside)`. `'pet:ignoreMouse'` is dropped.

## Rust module ownership (src-tauri/src) and public API other modules may call
A (backend logic):
- `types.rs`: serde types mirroring `src/shared/types.ts` (camelCase JSON, `#[serde(default)]` = zod defaults):
  `Settings`, `Verdict`, `Bubble`, `Rect` (= TS Box {x,y,width,height}), `Modes`, `Persona`, `TextBlock`.
- `prompts.rs`: port of `src/shared/prompts.ts`. `verdict.rs`: port of `src/shared/verdict.ts` + `route.ts`.
- `settings.rs`: `init(dir: PathBuf)`, `get() -> Settings`, `save(patch: Value) -> Settings`,
  `set_key(id: &str, key: &str) -> Settings`, `has_keys() -> HashMap<String,bool>`, `get_key(id) -> Option<String>`.
  Keys encrypted with Windows DPAPI (CryptProtectData), stored base64 in settings.json, never returned to JS.
- `llm.rs`: `async chat(task: &str, messages: Vec<Value>, json: bool) -> anyhow::Result<String>` (OpenAI-compatible
  /chat/completions via reqwest, routed per `resolveRoute`), `async ollama_status() -> (bool, Vec<String>)`,
  `async transcribe(wav: Vec<u8>) -> anyhow::Result<String>`.
- `search.rs`: `async search(q: &str) -> anyhow::Result<Vec<SearchResult>>`, `parse_ddg(html) -> Vec<SearchResult>`.
- `factcheck.rs`: `async triage(text: &str) -> anyhow::Result<Vec<String>>` (claims worth checking),
  `async check_claim(claim: &str) -> Verdict`, `async claims_from_image(png: &[u8]) -> anyhow::Result<Vec<String>>`,
  `async preview_persona(p: Persona) -> Verdict`.
- `skins.rs`: `list() -> Vec<Value>`, `load(app: &AppHandle, id: Option<String>) -> anyhow::Result<Value>` (LoadedSkin
  JSON; images as data: URLs), `import_folder(app, path) -> anyhow::Result<String>`, `import_pngs(app, paths) -> ...`.
  Bundled skins: `resources/pets/*` (tauri resource dir), user skins in app data dir `skins/`.
B (screen):
- `capture.rs`: `capture_primary() -> anyhow::Result<Shot>` where `Shot { img: image::RgbaImage, scale: f64, x: i32, y: i32 }`
  (physical pixels, monitor origin), `png(&RgbaImage) -> Vec<u8>`, `crop(&Shot, dip: Rect) -> RgbaImage`, `data_url(png) -> String`.
- `ocr.rs`: `async blocks(img: &RgbaImage) -> anyhow::Result<Vec<TextBlock>>` via Windows.Media.Ocr (lines grouped
  into paragraph blocks like the tesseract version; boxes in physical px).
- `diff.rs`: port of `src/shared/diff.ts` (+ its tests). `autopilot.rs`: `start(app: AppHandle) -> Autopilot`,
  `Autopilot::stop(self)`; same loop as `src/main/autopilot.ts`, calls `crate::pet::*` below.
D (shell; also owns Cargo.toml, build.rs, tauri.conf.json, capabilities/, icons/):
- `main.rs` (mod declarations: types prompts verdict settings llm search factcheck skins capture ocr diff autopilot pet ipc),
  `ipc.rs` (dispatch every channel of src/shared/ipc.ts), `pet.rs` with
  `set_state(app, state: &str)`, `show_bubble(app, b: Option<Bubble>)`, `async walk_to(app, x: f64, y: f64, gait: &str)`,
  `overlay_boxes(app, Vec<Rect>)`; windows, tray, Ctrl+Shift+F, check/snip/listen/autopilot flows, wander, hit-rect polling.
  Port everything from `src/main/index.ts`.
C (frontend): `package.json`, `vite.config.ts` (replaces electron.vite.config.ts), `src/renderer/**`, `tsconfig.json`.

Rules: only edit files you own; if you need an API not listed, write it against the signature above and note it in
your report. Rust toolchain may not be installed yet: if `cargo` is missing, write the code carefully without
compiling; the integrator compiles everything at the end.
