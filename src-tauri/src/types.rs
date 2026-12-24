//! Serde mirrors of src/shared/types.ts. JSON is camelCase; `#[serde(default)]` plays the role of the zod defaults
//! and of the `{...DEFAULT_SETTINGS, ...saved}` merge in settings.ts.
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

pub const OLLAMA_URL: &str = "http://localhost:11434/v1";
pub const TASKS: [&str; 5] = ["triage", "vision", "factcheck", "autopilot", "stt"];

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum VerdictKind {
    True,
    False,
    Unsure,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Source {
    pub title: String,
    pub url: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Verdict {
    pub verdict: VerdictKind,
    #[serde(default)]
    pub claim: String,
    #[serde(default)]
    pub summary: String,
    #[serde(default)]
    pub sources: Vec<Source>,
    /// What the verdict rests on when it isn't web sources: "math" (computed) "model" (the AI's own knowledge)
    /// or "ai-check" (aicheck.rs: false = likely AI-made, true = likely human-made, claim = what was checked).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub basis: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Claims {
    pub claims: Vec<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Provider {
    pub id: String,
    pub name: String,
    #[serde(rename = "baseURL")]
    pub base_url: String,
    /// Set on the way out by settings::get(); never stored.
    #[serde(rename = "hasKey", default, skip_serializing_if = "Option::is_none")]
    pub has_key: Option<bool>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Route {
    pub provider: String,
    pub model: String,
}

fn route(provider: &str, model: &str) -> Route {
    Route { provider: provider.into(), model: model.into() }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(default)]
pub struct Routes {
    pub triage: Route,
    pub vision: Route,
    pub factcheck: Route,
    pub autopilot: Route,
    pub stt: Route,
}

impl Default for Routes {
    fn default() -> Self {
        Routes {
            triage: route("ollama", "llama3.2:3b"),
            vision: route("ollama", "gemma3:4b"),
            factcheck: route("ollama", "llama3.2:3b"),
            autopilot: route("ollama", "llama3.2:3b"),
            stt: route("local", "Xenova/whisper-base.en"),
        }
    }
}

impl Routes {
    pub fn get(&self, task: &str) -> Option<&Route> {
        match task {
            "triage" => Some(&self.triage),
            "vision" => Some(&self.vision),
            "factcheck" => Some(&self.factcheck),
            "autopilot" => Some(&self.autopilot),
            "stt" => Some(&self.stt),
            _ => None,
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(default)]
pub struct SearchSettings {
    /// 'duckduckgo' | 'tavily' | 'brave'
    pub provider: String,
}
impl Default for SearchSettings {
    fn default() -> Self {
        SearchSettings { provider: "duckduckgo".into() }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(default)]
pub struct Persona {
    pub preset: String,
    pub custom: String,
    pub slang: f64,
}
impl Default for Persona {
    fn default() -> Self {
        Persona { preset: "default".into(), custom: String::new(), slang: 3.0 }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(default)]
pub struct Appearance {
    pub skin: String,
    pub hue: f64,
}
impl Default for Appearance {
    fn default() -> Self {
        Appearance { skin: "default".into(), hue: 0.0 }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(default)]
pub struct Listen {
    pub mic: bool,
    pub system: bool,
}
impl Default for Listen {
    fn default() -> Self {
        Listen { mic: true, system: true }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(default, rename_all = "camelCase")]
pub struct Settings {
    pub providers: Vec<Provider>,
    pub routes: Routes,
    pub search: SearchSettings,
    pub persona: Persona,
    pub appearance: Appearance,
    pub listen: Listen,
    pub autopilot_seconds: f64,
}

pub fn ollama_provider() -> Provider {
    Provider { id: "ollama".into(), name: "Ollama (local)".into(), base_url: OLLAMA_URL.into(), has_key: None }
}

impl Default for Settings {
    fn default() -> Self {
        Settings {
            providers: vec![ollama_provider()],
            routes: Routes::default(),
            search: SearchSettings::default(),
            persona: Persona::default(),
            appearance: Appearance::default(),
            listen: Listen::default(),
            autopilot_seconds: 4.0,
        }
    }
}

/// TS `Box`: screen rectangle in DIP relative to the primary display's top-left.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Default)]
pub struct Rect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
pub struct Bubble {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub verdict: Option<Verdict>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub subtle: Option<bool>,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Default)]
pub struct Modes {
    pub listening: bool,
    pub autopilot: bool,
}

/// src/shared/diff.ts TextBlock.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct TextBlock {
    pub text: String,
    #[serde(rename = "box")]
    pub rect: Rect,
}

// ---- skin.json (SkinManifestSchema) ----

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(untagged)]
pub enum SkinState {
    File(String),
    Sequence(Vec<String>),
    Sheet {
        sheet: String,
        frames: u32,
        #[serde(default = "default_fps")]
        fps: f64,
    },
}
fn default_fps() -> f64 {
    8.0
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Default)]
#[serde(rename_all = "lowercase")]
pub enum Facing {
    Left,
    #[default]
    Right,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SkinManifest {
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub renderer: Option<String>,
    #[serde(default)]
    pub procedural: bool,
    #[serde(default)]
    pub facing: Facing,
    #[serde(default = "default_sequence_seconds")]
    pub sequence_seconds: f64,
    pub states: BTreeMap<String, SkinState>,
}
fn default_sequence_seconds() -> f64 {
    9.0
}

impl SkinManifest {
    /// serde for the shape, then the checks zod adds on top (literal, positive, nonempty, refine).
    pub fn parse(v: serde_json::Value) -> anyhow::Result<SkinManifest> {
        let m: SkinManifest = serde_json::from_value(v)?;
        if let Some(r) = &m.renderer {
            anyhow::ensure!(r == "pixel-cat", "skin.json: unknown renderer \"{r}\"");
        }
        anyhow::ensure!(m.sequence_seconds > 0.0, "skin.json: sequenceSeconds must be positive");
        for (k, s) in &m.states {
            match s {
                SkinState::Sequence(v) => anyhow::ensure!(!v.is_empty(), "skin.json: state \"{k}\" has an empty sequence"),
                SkinState::Sheet { frames, fps, .. } => {
                    anyhow::ensure!(*frames > 0 && *fps > 0.0, "skin.json: state \"{k}\" needs positive frames and fps")
                }
                SkinState::File(_) => {}
            }
        }
        anyhow::ensure!(m.renderer.is_some() || m.states.contains_key("idle"), "skin.json must define an \"idle\" state");
        Ok(m)
    }

    /// Every image file the manifest references.
    pub fn files(&self) -> Vec<&str> {
        self.states
            .values()
            .flat_map(|s| match s {
                SkinState::File(f) => vec![f.as_str()],
                SkinState::Sequence(v) => v.iter().map(String::as_str).collect(),
                SkinState::Sheet { sheet, .. } => vec![sheet.as_str()],
            })
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn cat() -> serde_json::Value {
        json!({
            "name": "Monocle Cat", "procedural": false, "facing": "left", "sequenceSeconds": 9,
            "states": {
                "idle": ["idle_standing.webp", "idle_stepping.webp", "idle_laying_down.webp", "idle_sleep.webp"],
                "walking": "walking.webp", "listening": "listening.webp",
                "scanning": "reading.webp", "thinking": "reading.webp"
            }
        })
    }

    #[test]
    fn accepts_cat_manifest_with_idle_sequence() {
        let m = SkinManifest::parse(cat()).unwrap();
        assert!(matches!(&m.states["idle"], SkinState::Sequence(v) if v.len() == 4));
        assert_eq!(m.facing, Facing::Left);
    }

    #[test]
    fn defaults_facing_and_sequence_seconds() {
        let m = SkinManifest::parse(json!({"name": "x", "states": {"idle": "a.png"}})).unwrap();
        assert_eq!((m.facing, m.sequence_seconds), (Facing::Right, 9.0));
    }

    #[test]
    fn rejects_empty_sequence_and_missing_idle() {
        let mut c = cat();
        c["states"]["idle"] = json!([]);
        assert!(SkinManifest::parse(c).is_err());
        assert!(SkinManifest::parse(json!({"name": "x", "states": {"walking": "a.png"}})).is_err());
    }

    #[test]
    fn pixel_cat_renderer_needs_no_states() {
        let m = SkinManifest::parse(json!({"name": "P", "renderer": "pixel-cat", "facing": "right", "states": {}})).unwrap();
        let out = serde_json::to_value(&m).unwrap();
        assert_eq!(out, json!({"name": "P", "renderer": "pixel-cat", "procedural": false, "facing": "right", "sequenceSeconds": 9.0, "states": {}}));
    }

    #[test]
    fn settings_default_json_shape() {
        let v = serde_json::to_value(Settings::default()).unwrap();
        assert_eq!(v["providers"][0], json!({"id": "ollama", "name": "Ollama (local)", "baseURL": OLLAMA_URL}));
        assert_eq!(v["routes"]["stt"], json!({"provider": "local", "model": "Xenova/whisper-base.en"}));
        assert_eq!(v["autopilotSeconds"], json!(4.0));
    }
}
