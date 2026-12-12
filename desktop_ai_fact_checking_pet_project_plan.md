# Project Plan: Fact-Checking Desktop AI Pet

## 1. Project Overview

* **Aim:** Combat disinformation and help users verify claims in real-time across their digital environment.
* **Solution:** An interactive, always-on-top desktop AI companion (pet) that blends into the user's OS workflow, offering on-demand screen snipping, live audio fact-checking, autonomous background screen monitoring, and deep visual/personality customization.
* **Privacy & AI First:** Runs on local **Ollama** models out-of-the-box by default, with granular task routing so users can optionally connect cloud AI API keys for heavier tasks.
* **Target Platform:** Desktop (Windows / macOS).

## 2. Core Features & Functional Requirements

### Feature 1: On-Demand Screen Fact-Check ("Check This")

1. **Trigger:** User clicks/taps the desktop pet and selects **"Check This"** from a radial or context menu.
2. **Capture:** Screen dims slightly and provides a crosshair snipping tool to select a bounding box (`x, y, width, height`).
3. **Processing:**
   * Captures the region as an image.
   * Sends image to the configured Vision/Multimodal model (local Ollama vision model like `llama3.2-vision` / `llava` or a user-routed cloud model) to extract claims, text, or visual context.
   * Queries a live Web Search provider (e.g., DuckDuckGo/SearXNG local-friendly search, Tavily, or Brave Search API) to cross-reference claims against reputable sources.
4. **Output:** The pet animates (`thinking` -> `verdict_true` / `verdict_false` / `verdict_unsure`) and displays a speech bubble styled with the user's active **Persona**, delivering one of three structured verdicts:
   * **Verified:** *"Yes! This is true! [Brief context]"*
   * **Debunked:** *"No, this is misinformation. According to [Source], [Short brief]. You can find information about this topic here: [Clickable Links]"*
   * **Unverified:** *"I am not sure, there are no reputable sources I can compare this to online."*

### Feature 2: Ambient Audio Fact-Checker ("Listen to Me")

1. **Trigger:** User selects **"Listen to Me"** from the pet's menu.
2. **Audio Capture:** Captures microphone input (real-life conversations) and/or system loopback audio (Discord, Zoom, YouTube, voice chat).
3. **Transcription:** Streams audio to a Speech-to-Text (STT) engine (local `whisper.cpp` / `faster-whisper` by default, or cloud STT if configured).
4. **Claim Triage (Intent Filter):** A fast LLM classifies transcribed chunks into **Actionable Claims** vs. **Ignored Chatter** before triggering web searches:
   * *Trigger Search (Objective / Statistical / Factual / Queries):*
     * *"I think 67 people die because of cancer everyday!"* (Statistical claim)
     * *"Nvidia stock prices are rising bro, you should buy it!"* (Financial/Market claim)
     * *"Bro I think Claude just proved the Riemann Hypothesis!"* (Breaking news/Tech claim)
     * *"Is protein shake healthy?"* (Health/Science query)
     * *"Where is the Nancy Rothwell building?"* (Geographical/Factual query)
   * *Ignore (Subjective / Personal / Banter):*
     * *"Bro did you know Ammar is good at table tennis?"* (Personal information)
     * *"Is that restaurant good?"* (Subjective opinion without a specific verifiable claim)
5. **Output:** When a claim is verified or debunked, the pet subtly pops up a speech bubble with the verdict and sources without interrupting the user's flow.

### Feature 3: Autonomous Screen Monitor ("Auto Pilot")

1. **Trigger:** User toggles **"Auto Pilot"** mode on.
2. **Background Loop:**
   * Periodically (e.g., every 3–5 seconds, or triggered on scroll/window change) captures the active window or screen.
   * Runs fast local OCR with bounding-box coordinates (`[x1, y1, x2, y2]`) for every paragraph/text block.
   * Diffs the current screen text against the previous frame so it only analyzes *new* content.
3. **Analysis & Spatial Action:**
   * Sends new text blocks to the Fact-Checking pipeline.
   * **If misinformation is detected:**
     1. Calculates the exact screen coordinates of the offending text block.
     2. Animates the desktop pet walking/flying across the screen to sit right next to the coordinates.
     3. Renders a transparent click-through overlay drawing a red highlight box/underline around the misinformation.
     4. Displays a speech bubble explaining what is wrong and providing correction links.

### Feature 4: Customization (Personality & Appearance)

1. **Personality & Tone Customization:**
   * **Two-Layer Prompt Architecture:** Separates the *Locked Fact-Checking Core* (strict JSON schema, anti-hallucination rules, mandatory source citations) from the *Injectable Persona Layer* (slang, tone, catchphrases, attitude) so funny personalities never compromise factual accuracy.
   * **Built-in Presets:** e.g., *Default Helpful Pet*, *Gen-Z Slang / Internet Native*, *Scholarly Owl*, *Sassy Fact-Gremlin*, *Noir Detective*.
   * **Custom Persona Editor:** Users can write custom instructions (e.g., *"Speak like a pirate, use 'matey', keep explanations under 2 sentences"*), adjust slang intensity, and preview how the pet delivers a sample verdict.
2. **Appearance Customization:**
   * **State-Driven Animation Machine:** Decouples pet logic from visuals using standardized states (`idle`, `walking`, `listening`, `scanning`, `thinking`, `verdict_true`, `verdict_false`, `verdict_unsure`).
   * **Built-in Characters & Cosmetics:** Multiple starter pets with real-time hue/color tint sliders and toggleable accessories (detective hat, cyber visor, glasses, bow tie).
   * **Custom Image / Skin Pack Import:**
     * *Quick 4-Image Mode ("PNGTuber Lite"):* Users upload 4 PNGs (`idle`, `talking`, `happy`, `alert`) and the engine automatically applies procedural bobbing, squash-and-stretch, and bounce physics.
     * *Full Sprite Pack (`.zip` / folder):* Users import a folder with a `skin.json` manifest mapping animation states to sprite sheets or GIFs/Lottie files.

### Feature 5: Settings & Per-Task AI Model Routing

1. **Ollama Default Engine:**
   * Out-of-the-box, the pet connects to local Ollama (`http://localhost:11434/v1`) with zero API keys required.
   * Auto-detects installed Ollama models via `/api/tags` and guides first-time users if Ollama isn't running or needs a vision/text model pulled.
2. **External API Key Connections (BYOK):**
   * Users can add one or more external providers (OpenAI, Anthropic, Google Gemini, OpenRouter, or any custom OpenAI-compatible base URL) with encrypted local key storage (`safeStorage`).
3. **Granular Task-to-Model Router:**
   * Users can independently assign which model handles each task:
     * **Audio Claim Triage (Fast Text):** *Default: Local Ollama (e.g., `llama3.2:3b` / `qwen2.5:3b`)* — keeps continuous voice listening 100% free and private.
     * **Screen Snip & Vision ("Check This"):** *Default: Local Ollama Vision (e.g., `llama3.2-vision`)* — or user-routed to Cloud Vision (e.g., GPT-4o / Claude Sonnet / Gemini) for complex image analysis.
     * **Deep Fact-Checking & Verdict Synthesis:** *Default: Local Ollama + Search Tool* — or user-routed to a Cloud Reasoning model.
     * **Auto Pilot Background Scanning:** *Default: Local Ollama* — or user-routed to a fast cloud mini-model to save local laptop battery/GPU.

## 3. Recommended Tech Stack

* **Desktop Framework:** **Electron** + **React** + **TypeScript** (best support for transparent click-through multi-window overlays, global shortcuts, and `safeStorage` API key encryption).
* **Unified LLM Client:** **OpenAI JS/TS SDK** configured dynamically per task (`baseURL: 'http://localhost:11434/v1'` for Ollama vs. external provider endpoints) with **Zod** structured outputs so all models return identical JSON verdicts.
* **Pet Rendering & Physics:** HTML5 Canvas / CSS Sprite Animator with procedural bounce/float physics for custom 4-PNG pets and `skin.json` sprite packs.
* **Screen Capture & Local OCR:**
  * Screen Capture: Electron `desktopCapturer`.
  * Coordinate-Aware Local OCR: `tesseract.js` or OS-native OCR (`node-mac-vision` / Windows Media OCR) for fast bounding-box extraction in Auto Pilot.
* **Audio & Local STT:**
  * Audio Routing: Web Audio API (Mic) + `BlackHole` (macOS) / `WASAPI Loopback` (Windows).
  * STT: Local `whisper.cpp` / `Transformers.js` Whisper by default, with optional cloud Whisper API support.
* **Web Search Grounding:** Modular search provider supporting keyless web search fallback (for zero-config local Ollama users) plus optional Tavily / Brave Search API keys.

## 4. System Architecture & Data Flow

```
[User Settings & Model Router]
   ├── Default: Local Ollama (http://localhost:11434/v1)
   └── Optional Cloud API Keys -> Mapped per Task (Triage | Vision | Fact-Check | Auto-Pilot)

[Input Streams]
   ├── 1. "Check This" Snip (Image) ──────────────────────────┐
   ├── 2. "Listen to Me" Audio ─> [STT] ─> [Triage Router] ───┤
   └── 3. "Auto Pilot" Loop ────> [Local OCR + Coords] ───────┴──> [Fact-Check Orchestrator]
                                                                          │
                                                            ┌─────────────┴─────────────┐
                                                            ▼                           ▼
                                                    [Web Search Tool]         [Routed LLM + Persona]
                                                                          │
                                                            ┌─────────────┴─────────────┐
                                                            ▼                           ▼
                                                  [Structured Verdict]        [Pet State & Skin UI]
                                                  (True/False/Unsure)         (Move, Highlight, Speak)
```

## 5. Phased Development Roadmap (For Claude)

### Phase 1: Desktop Pet Shell, Ollama Connection & "Check This" (MVP)

* Scaffold an Electron + React + TypeScript app with a transparent, frameless, always-on-top pet window and radial menu.
* Build the **Unified LLM Adapter** defaulting to local Ollama (`http://localhost:11434/v1`) with auto-model detection and a keyless web search tool.
* Implement the **"Check This"** crosshair screen-snipping overlay and structured 3-verdict speech bubble UI.

### Phase 2: Settings UI, Per-Task Model Router & Customization

* Build the Settings & Customization drawer with encrypted API key storage (`electron.safeStorage`).
* Implement the **Task-to-Model Router** dropdowns so users can mix-and-match local Ollama and external API models per feature.
* Build the **Personality Customizer** (two-layer prompt system + presets + custom slang/tone box) and **Appearance Customizer** (built-in skins, color tinting, and 4-PNG / `skin.json` custom pet importer).

### Phase 3: "Listen to Me" (Ambient Audio Fact-Checking)

* Add microphone and system loopback audio capture paired with local Whisper transcription.
* Implement the **Claim Triage** filter using the user's selected Triage model to ignore subjective banter (*"Ammar is good at table tennis"*) and search factual/statistical claims (*"Claude proved the Riemann Hypothesis"*).

### Phase 4: "Auto Pilot" (Spatial Screen Monitoring)

* Add background screen polling with frame-diffing and coordinate-aware local OCR.
* Implement pet pathfinding/tweening to detected misinformation coordinates and a click-through transparent highlight overlay window.

## 6. Instructions for Claude (System Prompt Context)

> **When using this document with Claude, start with the following prompt:**
> *"Read `CLAUDE_PROJECT_PLAN.md`. Let's build this step-by-step starting with Phase 1. Scaffold the Electron + React + TypeScript project with a transparent, always-on-top desktop pet window, an OpenAI-compatible model adapter connected to local Ollama by default, a basic state-driven pet renderer, and the 'Check This' screen snipping overlay."*