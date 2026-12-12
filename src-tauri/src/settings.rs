//! Port of src/main/settings.ts. Stored at <dir>/settings.json in the same shape as the Electron version:
//! the Settings fields plus `keys: { id: base64 ciphertext }`. Keys are encrypted with Windows DPAPI
//! (Electron's safeStorage ciphertexts can't be read here, so keys saved by the Electron build must be re-entered).
use crate::types::{ollama_provider, Settings};
use anyhow::Context;
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{BTreeMap, HashMap};
use std::path::PathBuf;
use std::sync::{Mutex, OnceLock};

#[derive(Serialize, Deserialize, Clone, Default)]
struct Stored {
    #[serde(flatten)]
    settings: Settings,
    #[serde(default)]
    keys: BTreeMap<String, String>,
}

static DIR: OnceLock<PathBuf> = OnceLock::new();
static CACHE: Mutex<Option<Stored>> = Mutex::new(None);

fn file() -> Option<PathBuf> {
    DIR.get().map(|d| d.join("settings.json"))
}

/// hasKey is never stored, and Ollama is built in: a save can never remove it.
fn normalize(mut s: Stored) -> Stored {
    for p in &mut s.settings.providers {
        p.has_key = None;
    }
    if !s.settings.providers.iter().any(|p| p.id == "ollama") {
        s.settings.providers.insert(0, ollama_provider());
    }
    s
}

fn read_file() -> Stored {
    let parsed = file()
        .and_then(|f| std::fs::read_to_string(f).ok())
        // corrupt file: start from defaults rather than crash
        .and_then(|t| serde_json::from_str::<Stored>(&t).ok())
        .unwrap_or_default();
    normalize(parsed)
}

fn load() -> Stored {
    let mut c = CACHE.lock().unwrap();
    c.get_or_insert_with(read_file).clone()
}

fn write(s: Stored) -> anyhow::Result<()> {
    let text = serde_json::to_string_pretty(&s)?;
    *CACHE.lock().unwrap() = Some(s);
    let f = file().context("settings::init was not called")?;
    if let Some(d) = f.parent() {
        std::fs::create_dir_all(d)?;
    }
    std::fs::write(&f, text).with_context(|| format!("could not write {}", f.display()))
}

pub fn init(dir: PathBuf) {
    let _ = DIR.set(dir);
    *CACHE.lock().unwrap() = None;
}

pub fn get() -> Settings {
    let Stored { mut settings, keys } = load();
    for p in &mut settings.providers {
        p.has_key = Some(keys.contains_key(&p.id));
    }
    settings
}

/// Top-level fields of `patch` replace the stored ones; nested objects are then completed from the defaults
/// (same as `merge({...load(), ...patch, keys})` in settings.ts). An invalid patch is ignored.
pub fn save(patch: Value) -> Settings {
    let cur = load();
    let mut v = serde_json::to_value(&cur.settings).unwrap_or(Value::Null);
    if let (Some(o), Some(p)) = (v.as_object_mut(), patch.as_object()) {
        for (k, val) in p {
            if k != "keys" {
                o.insert(k.clone(), val.clone());
            }
        }
    }
    match serde_json::from_value::<Settings>(v) {
        Ok(settings) => {
            if let Err(e) = write(normalize(Stored { settings, keys: cur.keys })) {
                eprintln!("settings: {e:#}");
            }
        }
        Err(e) => eprintln!("settings: ignored invalid patch: {e}"),
    }
    get()
}

/// `key` empty deletes. Deviation from PORT.md: returns Result because encryption/writing can fail (TS threw).
pub fn set_key(id: &str, key: &str) -> anyhow::Result<Settings> {
    let mut s = load();
    if key.is_empty() {
        s.keys.remove(id);
    } else {
        let enc = dpapi::protect(key.as_bytes())
            .context("Secure key storage is not available on this system, so the API key was not saved.")?;
        s.keys.insert(id.to_string(), B64.encode(enc));
    }
    write(s)?;
    Ok(get())
}

pub fn get_key(id: &str) -> Option<String> {
    let enc = load().keys.get(id)?.clone();
    let bytes = dpapi::unprotect(&B64.decode(enc).ok()?).ok()?;
    String::from_utf8(bytes).ok()
}

pub fn has_keys() -> HashMap<String, bool> {
    load().keys.into_keys().map(|k| (k, true)).collect()
}

#[cfg(windows)]
mod dpapi {
    use windows::core::PCWSTR;
    use windows::Win32::Foundation::{LocalFree, HLOCAL};
    use windows::Win32::Security::Cryptography::{
        CryptProtectData, CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
    };

    fn blob(data: &[u8]) -> CRYPT_INTEGER_BLOB {
        CRYPT_INTEGER_BLOB { cbData: data.len() as u32, pbData: data.as_ptr() as *mut u8 }
    }

    unsafe fn take(out: CRYPT_INTEGER_BLOB) -> Vec<u8> {
        let v = std::slice::from_raw_parts(out.pbData, out.cbData as usize).to_vec();
        LocalFree(Some(HLOCAL(out.pbData as _)));
        v
    }

    pub fn protect(data: &[u8]) -> anyhow::Result<Vec<u8>> {
        let mut out = CRYPT_INTEGER_BLOB::default();
        unsafe {
            CryptProtectData(&blob(data), PCWSTR::null(), None, None, None, CRYPTPROTECT_UI_FORBIDDEN, &mut out)?;
            Ok(take(out))
        }
    }

    pub fn unprotect(data: &[u8]) -> anyhow::Result<Vec<u8>> {
        let mut out = CRYPT_INTEGER_BLOB::default();
        unsafe {
            CryptUnprotectData(&blob(data), None, None, None, None, CRYPTPROTECT_UI_FORBIDDEN, &mut out)?;
            Ok(take(out))
        }
    }
}

#[cfg(not(windows))]
mod dpapi {
    pub fn protect(_: &[u8]) -> anyhow::Result<Vec<u8>> {
        anyhow::bail!("no secure key storage on this platform")
    }
    pub fn unprotect(_: &[u8]) -> anyhow::Result<Vec<u8>> {
        anyhow::bail!("no secure key storage on this platform")
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn stored_merge_fills_defaults_and_keeps_ollama() {
        let s: Stored = serde_json::from_value(json!({
            "providers": [{"id": "openai", "name": "OpenAI", "baseURL": "https://api.openai.com/v1", "hasKey": true}],
            "persona": {"slang": 7},
            "keys": {"openai": "abc"}
        }))
        .unwrap();
        let s = normalize(s);
        assert_eq!(s.settings.providers[0].id, "ollama");
        assert_eq!(s.settings.providers[1].has_key, None);
        assert_eq!((s.settings.persona.preset.as_str(), s.settings.persona.slang), ("default", 7.0));
        assert_eq!(s.settings.autopilot_seconds, 4.0);
        assert_eq!(s.keys["openai"], "abc");
    }

    #[cfg(windows)]
    #[test]
    fn dpapi_roundtrip() {
        let enc = dpapi::protect(b"sk-test").unwrap();
        assert_eq!(dpapi::unprotect(&enc).unwrap(), b"sk-test");
    }
}
