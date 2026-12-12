//! Port of src/main/skins.ts. Bundled skins: `resources/pets/*` in the Tauri resource dir; user skins: <app data>/skins.
//! The file dialogs live in the caller (ipc.rs); import_* get the chosen paths.
use crate::types::SkinManifest;
use anyhow::{bail, Context};
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::path::{Component, Path, PathBuf};
use std::sync::OnceLock;
use tauri::{AppHandle, Manager};

const PNGTUBER: [&str; 4] = ["idle", "talking", "happy", "alert"];

pub struct Dirs {
    builtin: PathBuf,
    user: PathBuf,
}
static DIRS: OnceLock<Dirs> = OnceLock::new();

/// Resolves the skin folders once. Call early (e.g. in setup) so `list()` works before any `load`.
pub fn init(app: &AppHandle) -> &'static Dirs {
    DIRS.get_or_init(|| {
        let res = app.path().resource_dir().unwrap_or_default();
        let candidates = [
            res.join("resources").join("pets"),
            res.join("pets"),
            // dev: running from src-tauri/target
            PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..").join("resources").join("pets"),
        ];
        let builtin = candidates.iter().find(|p| p.is_dir()).cloned().unwrap_or_else(|| candidates[0].clone());
        let user = app.path().app_data_dir().unwrap_or_default().join("skins");
        Dirs { builtin, user }
    })
}

fn mime(p: &Path) -> Option<&'static str> {
    Some(match p.extension()?.to_str()?.to_ascii_lowercase().as_str() {
        "png" => "image/png",
        "gif" => "image/gif",
        "svg" => "image/svg+xml",
        "webp" => "image/webp",
        "jpg" | "jpeg" => "image/jpeg",
        _ => return None,
    })
}

fn skin_dir(d: &Dirs, id: &str) -> anyhow::Result<PathBuf> {
    let (root, name) = match id.strip_prefix("user:") {
        Some(n) => (&d.user, n),
        None => (&d.builtin, id),
    };
    let plain = Path::new(name).file_name().and_then(|f| f.to_str()) == Some(name);
    if name.is_empty() || !plain || name.starts_with('.') {
        bail!("Invalid skin id: {id}");
    }
    Ok(root.join(name))
}

/// A manifest path must stay inside the skin folder: relative, no `..`, not the folder itself.
fn inside(p: &str) -> bool {
    let comps: Vec<_> = Path::new(p).components().collect();
    comps.iter().all(|c| matches!(c, Component::Normal(_) | Component::CurDir)) && comps.iter().any(|c| matches!(c, Component::Normal(_)))
}

/// Validates skin.json and every file it references.
fn read_skin(dir: &Path) -> anyhow::Result<(SkinManifest, BTreeMap<String, String>)> {
    let text = std::fs::read_to_string(dir.join("skin.json")).context("skin.json not found")?;
    let manifest = SkinManifest::parse(serde_json::from_str(&text).context("skin.json is not valid JSON")?)?;
    let mut images = BTreeMap::new();
    for p in manifest.files() {
        if !inside(p) {
            bail!("Skin file escapes its folder: {p}");
        }
        let full = dir.join(p);
        let Some(m) = mime(&full) else { bail!("Unsupported skin file type: {p}") };
        let bytes = std::fs::read(&full).with_context(|| format!("Missing skin file: {p}"))?;
        images.insert(p.to_string(), format!("data:{m};base64,{}", B64.encode(bytes)));
    }
    Ok((manifest, images))
}

fn list_in(root: &Path, prefix: &str) -> Vec<Value> {
    let Ok(rd) = std::fs::read_dir(root) else { return vec![] };
    let mut names: Vec<String> = rd.flatten().filter_map(|e| e.file_name().into_string().ok()).collect();
    names.sort();
    names
        .into_iter()
        .filter_map(|n| {
            let m: Value = serde_json::from_str(&std::fs::read_to_string(root.join(&n).join("skin.json")).ok()?).ok()?;
            let name = match &m["name"] {
                Value::Null => n.clone(),
                Value::String(s) => s.clone(),
                v => v.to_string(),
            };
            Some(json!({ "id": format!("{prefix}{n}"), "name": name }))
        })
        .collect()
}

/// `[{id, name}]`; empty until `init`/`load` has run.
pub fn list() -> Vec<Value> {
    let Some(d) = DIRS.get() else { return vec![] };
    let mut out = list_in(&d.builtin, "");
    out.extend(list_in(&d.user, "user:"));
    out
}

/// LoadedSkin JSON `{id, manifest, images}`; `None`/"" = settings.appearance.skin; falls back to "default".
pub fn load(app: &AppHandle, id: Option<String>) -> anyhow::Result<Value> {
    let d = init(app);
    let id = id.filter(|s| !s.is_empty()).unwrap_or_else(|| crate::settings::get().appearance.skin);
    let read = |id: &str| -> anyhow::Result<Value> {
        let (manifest, images) = read_skin(&skin_dir(d, id)?)?;
        Ok(json!({ "id": id, "manifest": manifest, "images": images }))
    };
    match read(&id) {
        Err(_) if id != "default" => read("default"),
        r => r,
    }
}

fn base36(mut n: u128) -> String {
    let digits = b"0123456789abcdefghijklmnopqrstuvwxyz";
    let mut s = vec![];
    loop {
        s.push(digits[(n % 36) as usize]);
        n /= 36;
        if n == 0 {
            break;
        }
    }
    s.reverse();
    String::from_utf8(s).unwrap()
}

fn new_user_folder(d: &Dirs, name: &str) -> (String, PathBuf) {
    static NON_WORD: OnceLock<regex::Regex> = OnceLock::new();
    let re = NON_WORD.get_or_init(|| regex::Regex::new(r"[^A-Za-z0-9_-]+").unwrap());
    let clean: String = re.replace_all(name, "_").chars().take(40).collect();
    let clean = if clean.is_empty() { "skin".to_string() } else { clean };
    let ms = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|t| t.as_millis()).unwrap_or(0);
    let folder = format!("{clean}-{}", base36(ms));
    (format!("user:{folder}"), d.user.join(folder))
}

fn copy_dir(from: &Path, to: &Path) -> std::io::Result<()> {
    std::fs::create_dir_all(to)?;
    for e in std::fs::read_dir(from)? {
        let e = e?;
        if e.file_type()?.is_dir() {
            copy_dir(&e.path(), &to.join(e.file_name()))?;
        } else {
            std::fs::copy(e.path(), to.join(e.file_name()))?;
        }
    }
    Ok(())
}

/// Validates the folder's skin.json, copies it into the user skins dir and returns the new skin id.
pub fn import_folder(app: &AppHandle, path: PathBuf) -> anyhow::Result<String> {
    let d = init(app);
    read_skin(&path)?; // readable error if invalid
    let base = path.file_name().and_then(|f| f.to_str()).unwrap_or("skin");
    let (id, dir) = new_user_folder(d, base);
    copy_dir(&path, &dir)?;
    Ok(id)
}

/// Builds a PNGTuber skin from PNGs named *idle* / *talking* / *happy* / *alert*; returns the new skin id.
pub fn import_pngs(app: &AppHandle, paths: Vec<PathBuf>) -> anyhow::Result<String> {
    let d = init(app);
    let mut states = serde_json::Map::new();
    let mut files = vec![];
    for key in PNGTUBER {
        let found = paths.iter().find(|p| {
            p.file_name().and_then(|f| f.to_str()).is_some_and(|f| f.to_lowercase().contains(key))
        });
        if let Some(f) = found {
            states.insert(key.into(), json!(format!("{key}.png")));
            files.push((f, format!("{key}.png")));
        }
    }
    if !states.contains_key("idle") {
        bail!("One of the PNGs must have \"idle\" in its file name.");
    }
    let (id, dir) = new_user_folder(d, "pngtuber");
    std::fs::create_dir_all(&dir)?;
    for (from, to) in files {
        std::fs::copy(from, dir.join(to))?;
    }
    let manifest = json!({ "name": "My PNG pet", "procedural": true, "states": states });
    std::fs::write(dir.join("skin.json"), serde_json::to_string_pretty(&manifest)?)?;
    Ok(id)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn manifest_paths_must_stay_inside() {
        assert!(inside("a.png") && inside("sub/a.png") && inside("./a.png"));
        assert!(!inside("../a.png") && !inside("C:/x.png") && !inside("/x.png") && !inside(".") && !inside("sub/../../a.png"));
    }

    #[test]
    fn skin_ids_are_plain_names() {
        let d = Dirs { builtin: "b".into(), user: "u".into() };
        assert_eq!(skin_dir(&d, "pup").unwrap(), Path::new("b").join("pup"));
        assert_eq!(skin_dir(&d, "user:x").unwrap(), Path::new("u").join("x"));
        for bad in ["", "user:", "../x", "a/b", ".hidden", "user:..\\x"] {
            assert!(skin_dir(&d, bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn base36_matches_js() {
        assert_eq!(base36(0), "0");
        assert_eq!(base36(1_700_000_000_000), "loyw3v28");
    }
}
