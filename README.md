# Is this real? — Fact-Checking Desktop Pet

An always-on-top desktop pet that fact-checks what you see and hear. Local-first: it runs on [Ollama](https://ollama.com) with no API keys, and you can route any task to a cloud model instead.

Spec: [desktop_ai_fact_checking_pet_project_plan.md](desktop_ai_fact_checking_pet_project_plan.md)

## Features
- **Check This** — click the pet (or press `Alt+Shift+C`), drag a box around anything on screen, get a Verified / Debunked / Unverified verdict with sources.
- **Listen to Me** — transcribes your mic and system audio (Discord, Zoom, YouTube) with in-app Whisper, filters out chatter, and pops up verdicts for real claims.
- **Auto Pilot** — OCRs your screen every few seconds; when it finds misinformation the pet walks over to it and highlights it in red.
- **Customise** — persona presets (Gen-Z, Scholarly Owl, Noir Detective…) or your own voice; skins, hue tint, accessories; import 4 PNGs or a full `skin.json` sprite pack.
- **Per-task model routing** — choose Ollama or any OpenAI-compatible provider (OpenAI, Anthropic, Gemini, OpenRouter, custom) per task. Keys are encrypted with the OS keychain (`safeStorage`).

## Setup
1. Install [Ollama](https://ollama.com), then:
   ```
   ollama pull llama3.2-vision
   ollama pull llama3.2:3b
   ```
2. Install and run:
   ```
   npm install
   npm run dev
   ```

Other scripts: `npm run build`, `npm test`, `npm run typecheck`.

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
