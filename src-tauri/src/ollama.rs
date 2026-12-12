//! Finds and starts the local Ollama server so the pet works without the user launching Ollama first,
//! and reports which of the models the settings route to are not downloaded yet.
use crate::{llm::http, pet, settings, types::{Bubble, OLLAMA_URL}};
use serde_json::{json, Value};
use std::path::PathBuf;
use std::time::Duration;
use tauri::{AppHandle, Emitter};

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Status {
    Running,     // was already up
    Started,     // we launched `ollama serve`
    NotInstalled,
    Failed,      // installed, but it didn't come up in time
}

impl Status {
    pub fn is_up(self) -> bool {
        matches!(self, Status::Running | Status::Started)
    }
}

/// Ollama's native API root (the provider base URL minus the OpenAI-compatible `/v1`).
pub fn api_base() -> String {
    let s = settings::get();
    let base = s.providers.iter().find(|p| p.id == "ollama").map(|p| p.base_url.clone()).unwrap_or(OLLAMA_URL.into());
    let base = base.trim_end_matches('/');
    base.strip_suffix("/v1").unwrap_or(base).to_string()
}

async fn reachable() -> bool {
    let res = http().get(format!("{}/api/tags", api_base())).timeout(Duration::from_millis(1500)).send().await;
    res.is_ok_and(|r| r.status().is_success())
}

/// ollama.exe on PATH, or the per-user install location the Windows installer uses.
fn find_exe() -> Option<PathBuf> {
    let name = if cfg!(windows) { "ollama.exe" } else { "ollama" };
    let on_path = std::env::var_os("PATH").into_iter().flat_map(|p| std::env::split_paths(&p).collect::<Vec<_>>());
    let installed = std::env::var_os("LOCALAPPDATA").map(|d| PathBuf::from(d).join("Programs").join("Ollama"));
    on_path.chain(installed).map(|d| d.join(name)).find(|p| p.is_file())
}

fn spawn_serve(exe: &PathBuf) -> std::io::Result<()> {
    let mut cmd = std::process::Command::new(exe);
    cmd.arg("serve").stdin(std::process::Stdio::null()).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        const DETACHED_PROCESS: u32 = 0x0000_0008;
        cmd.creation_flags(CREATE_NO_WINDOW | DETACHED_PROCESS); // keeps running after the pet quits, like the Ollama app
    }
    cmd.spawn().map(|_| ())
}

/// Make sure the server is up, starting it if needed. Concurrent callers share one attempt.
pub async fn ensure_running() -> Status {
    static LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    let _guard = LOCK.lock().await;
    if reachable().await {
        return Status::Running;
    }
    if !api_base().contains("localhost") && !api_base().contains("127.0.0.1") {
        return Status::Failed; // a remote Ollama: nothing we can start
    }
    let Some(exe) = find_exe() else { return Status::NotInstalled };
    if spawn_serve(&exe).is_err() {
        return Status::Failed;
    }
    for _ in 0..40 {
        tokio::time::sleep(Duration::from_millis(500)).await;
        if reachable().await {
            return Status::Started;
        }
    }
    Status::Failed
}

/// Installed model names, e.g. "llama3.2:3b".
pub async fn installed() -> Vec<String> {
    let res = http().get(format!("{}/api/tags", api_base())).timeout(Duration::from_secs(3)).send().await;
    let Ok(res) = res else { return vec![] };
    let data: Value = res.json().await.unwrap_or(Value::Null);
    data["models"].as_array().into_iter().flatten().filter_map(|m| m["name"].as_str().map(String::from)).collect()
}

/// "llama3.2" and "llama3.2:latest" are the same model.
fn same_model(a: &str, b: &str) -> bool {
    let norm = |s: &str| if s.contains(':') { s.to_string() } else { format!("{s}:latest") };
    norm(a) == norm(b)
}

/// Models that the task routes send to Ollama but which aren't downloaded.
pub fn missing(routed: &[String], have: &[String]) -> Vec<String> {
    let mut out: Vec<String> = routed.iter().filter(|m| !m.is_empty() && !have.iter().any(|h| same_model(m, h))).cloned().collect();
    out.sort();
    out.dedup();
    out
}

pub fn routed_models() -> Vec<String> {
    let s = settings::get();
    let routes = serde_json::to_value(&s.routes).unwrap_or(Value::Null);
    routes.as_object().into_iter().flatten()
        .filter(|(_, r)| r["provider"] == "ollama")
        .filter_map(|(_, r)| r["model"].as_str().map(String::from))
        .collect()
}

/// Download models one by one, emitting 'ollama:pullProgress' {model, status, completed, total} to all windows.
pub async fn pull(app: &AppHandle, models: Vec<String>) -> anyhow::Result<()> {
    if !ensure_running().await.is_up() {
        anyhow::bail!("Ollama isn't running and couldn't be started.");
    }
    for model in models {
        let mut res = http()
            .post(format!("{}/api/pull", api_base()))
            .json(&json!({ "model": model, "stream": true }))
            .send()
            .await?;
        if !res.status().is_success() {
            anyhow::bail!("Couldn't download {model}: HTTP {}", res.status().as_u16());
        }
        let mut buf = Vec::new();
        while let Some(chunk) = res.chunk().await? {
            buf.extend_from_slice(&chunk);
            while let Some(nl) = buf.iter().position(|&b| b == b'\n') {
                let line: Vec<u8> = buf.drain(..=nl).collect();
                let Ok(v) = serde_json::from_slice::<Value>(&line) else { continue };
                if let Some(err) = v["error"].as_str() {
                    anyhow::bail!("Couldn't download {model}: {err}");
                }
                let _ = app.emit("ollama:pullProgress", json!({
                    "model": model, "status": v["status"], "completed": v["completed"], "total": v["total"]
                }));
            }
        }
    }
    Ok(())
}

/// Startup: connect (starting Ollama if needed) and tell the user, through the pet, what is missing.
pub async fn connect_on_startup(app: AppHandle) {
    let routed = routed_models();
    if routed.is_empty() {
        return; // every task routed to a cloud provider
    }
    let say = |text: String, subtle: bool| pet::show_bubble(&app, Some(Bubble { text: Some(text), subtle: Some(subtle), ..Default::default() }));
    match ensure_running().await {
        Status::NotInstalled => say("I can't find Ollama on this PC. Install it from https://ollama.com and restart me (or route tasks to a cloud model in Settings).".into(), false),
        Status::Failed => say("Ollama is installed but didn't start. Try opening the Ollama app, then ask me again.".into(), false),
        up => {
            let missing = missing(&routed, &installed().await);
            if !missing.is_empty() {
                say(format!("Connected to Ollama, but these models aren't downloaded yet: {}. Open Settings → Models to download them.", missing.join(", ")), false);
            } else if up == Status::Started {
                say("Started Ollama — ready to fact-check.".into(), true);
            }
        }
    }
    let _ = app.emit("ollama:connected", Value::Null); // lets an open Settings window refresh its status
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn latest_tag_is_implicit() {
        let have = vec!["llama3.2:3b".to_string(), "qwen2:latest".to_string()];
        let routed = vec!["llama3.2:3b".into(), "qwen2".into(), "llama3.2-vision".into(), "llama3.2-vision".into()];
        assert_eq!(missing(&routed, &have), vec!["llama3.2-vision".to_string()]);
    }
}

#[cfg(test)]
mod local_check {
    #[test]
    #[ignore] // machine-specific: run with --ignored to see where Ollama is found
    fn finds_installed_ollama() {
        let exe = super::find_exe();
        println!("found: {exe:?}");
        assert!(exe.is_some());
    }
}
