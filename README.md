# Is this real? — Fact-Checking Desktop Pet

An always-on-top desktop pet that fact-checks what you see and hear. Local-first: it runs on [Ollama](https://ollama.com) with no API keys, and you can route any task to a cloud model instead.

Spec: [desktop_ai_fact_checking_pet_project_plan.md](desktop_ai_fact_checking_pet_project_plan.md)

## Features
- **Check This** — click the pet (or press `Alt+Shift+C`), drag a box around anything on screen, get a Verified / Misinformation / Unverified verdict. Sums are worked out in code, well-known facts are answered by the model straight away (marked "not checked online"), and only things that can change or that the model doesn't know are searched, with sources.
- **AI-made?** — drag a box around a text, picture, video or web page and get an estimate of whether AI made it, with the reason. See [Limits](#limits-of-ai-made).
- **Listen to Me** — transcribes your mic (system audio needs you to share it in a picker) with in-app Whisper, filters out chatter, and pops up verdicts for real claims.
- **Auto Pilot** — OCRs your screen every few seconds; when it finds misinformation the pet walks over to it and highlights it in red.
- **Customise** — persona presets (Gen-Z, Scholarly Owl, Noir Detective…) or your own voice; skins, hue tint, accessories; import 4 PNGs or a full `skin.json` sprite pack.
- **Per-task model routing** — choose Ollama or any OpenAI-compatible provider (OpenAI, Anthropic, Gemini, OpenRouter, custom) per task. Keys are encrypted with Windows DPAPI and never reach the UI.

## Setup
1. Install [Ollama](https://ollama.com), then:
   ```
   ollama pull gemma3:4b
   ollama pull llama3.2:3b
   ```
2. Install [Rust](https://rustup.rs) and the Microsoft C++ Build Tools (Tauri prerequisites), then:
   ```
   npm install
   npm run dev
   ```
   `npm run tauri:build` builds a standalone `src-tauri/target/release/is-this-real.exe`.

Built with [Tauri 2](https://tauri.app): a Rust backend (`src-tauri/`) and a React UI in the system WebView2.
Other scripts: `npm run build` (UI only), `npm test`, `npm run typecheck`, `cargo test` in `src-tauri/`.

## Starting the pet
- **Normal use:** build once with `npm run tauri:build`, then double-click
  `src-tauri\target\release\is-this-real.exe` (or pin it to Start / the taskbar, or put a shortcut in
  `shell:startup` to launch it with Windows). It is a single file; no terminal needs to stay open.
- **While developing:** `npm run dev` (hot-reloads the UI; Rust changes rebuild automatically).

When it starts, the cat appears at the bottom-right of your screen and the app connects to Ollama by itself
(starting it if it isn't running). If models are missing it says so in a speech bubble; download them in
Settings → Models.

- **Click the cat** for the menu: Check This, AI-made?, Listen to Me, Auto Pilot, Settings, Quit.
- **Drag the cat** to move it. **`Alt+Shift+C`** starts Check This from anywhere.
- The **tray icon** (bottom-right, by the clock) has the same menu; use it to quit.

## Limits of AI-made?
It is an estimate, not proof. Don't accuse anyone on it alone.
- **Text:** the model weighs specific, personal detail against smooth, generic wording. Formal human writing can look like AI, and AI told to write casually can pass as human.
- **Pages and apps:** measured in code: stock phrases, sample data and the purple-gradient template look. Three or more signs mean "likely AI-made"; other AI-made designs give "can't tell".
- **Pictures and video:** a small detector ([CommunityForensics ViT](https://huggingface.co/buildborderless/CommunityForensics-DeepfakeDet-ViT), MIT, 23 MB, downloaded on first use, runs on your PC) looks for traces of image generators. "Likely AI-made" needs a score of 95% or a readable generator label. In a test on 42 Wikimedia Commons pictures it flagged none of 18 real photos, but caught only 6 of 24 AI pictures, and mostly missed newer tools such as Nano Banana and Flux. So a flag means something, and a low score means nothing. 3D art can fool it. Video uses four frames over about two seconds. If the detector can't load, the vision model points out possible mistakes instead.

## Custom pets
A skin is a folder with `skin.json` plus images:
```json
{
  "name": "My Pet",
  "procedural": true,
  "states": {
    "idle": "idle.png",
    "thinking": { "sheet": "think.png", "frames": 6, "fps": 8 },
    "verdict_true": "happy.gif"
  }
}
```
States: `idle, walking, listening, scanning, thinking, verdict_true, verdict_false, verdict_unsure` (only `idle` is required; missing states fall back), or the 4-image names `idle, talking, happy, alert`. `procedural: true` adds bob/squash/bounce motion. Built-in skins live in `resources/pets/`.
