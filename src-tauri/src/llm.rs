//! Port of src/main/llm.ts: OpenAI-compatible HTTP calls, routed per task (verdict::resolve_route).
use crate::{settings, types::OLLAMA_URL, verdict::resolve_route};
use anyhow::{anyhow, bail};
use serde_json::{json, Value};
use std::sync::OnceLock;
use std::time::Duration;

const OLLAMA_GUIDE: &str = "Ollama isn't running. Install it from https://ollama.com, then run `ollama pull gemma3:4b` and `ollama pull llama3.2:3b`.";

pub(crate) fn http() -> &'static reqwest::Client {
    static C: OnceLock<reqwest::Client> = OnceLock::new();
    C.get_or_init(reqwest::Client::new)
}

struct Target {
    base: String,
    key: String,
    model: String,
    is_ollama: bool,
}

fn target(task: &str) -> Target {
    let (provider, model) = resolve_route(&settings::get(), task);
    Target {
        base: provider.base_url.trim_end_matches('/').to_string(),
        key: settings::get_key(&provider.id).unwrap_or_else(|| "ollama".into()),
        model,
        is_ollama: provider.id == "ollama",
    }
}

/// Send, turning connection failures to Ollama into the install guide and HTTP errors into "<status> <message>".
// shortcut: no automatic retries (the openai SDK retried 429/5xx twice); add backoff if cloud providers flake.
async fn send(t: &Target, req: reqwest::RequestBuilder) -> anyhow::Result<Value> {
    let req = req.bearer_auth(&t.key).timeout(Duration::from_secs(600));
    let retry = if t.is_ollama { req.try_clone() } else { None };
    let res = match req.send().await {
        Ok(r) => r,
        // Ollama went away: start it again and retry once
        Err(e) if t.is_ollama && e.is_connect() => match retry {
            Some(r) if crate::ollama::ensure_running().await.is_up() => r.send().await.map_err(|_| anyhow!(OLLAMA_GUIDE))?,
            _ => bail!(OLLAMA_GUIDE),
        },
        Err(e) if t.is_ollama && e.is_timeout() => bail!(OLLAMA_GUIDE),
        Err(e) => bail!("Connection error: {e}"),
    };
    let status = res.status();
    let body: Value = res.json().await.unwrap_or(Value::Null);
    if !status.is_success() {
        let msg = body["error"]["message"].as_str().or(body["error"].as_str()).unwrap_or("request failed");
        bail!("{} {}", status.as_u16(), msg);
    }
    Ok(body)
}

/// `messages` are OpenAI chat messages ({role, content}); content may be a string or content parts.
/// `json` asks for response_format json_object (the TS always did).
pub async fn chat(task: &str, messages: Vec<Value>, json: bool) -> anyhow::Result<String> {
    let t = target(task);
    let mut body = json!({ "model": t.model, "temperature": 0.2, "messages": messages });
    if json {
        body["response_format"] = json!({ "type": "json_object" });
    }
    let res = send(&t, http().post(format!("{}/chat/completions", t.base)).json(&body)).await?;
    Ok(res["choices"][0]["message"]["content"].as_str().unwrap_or("").to_string())
}

/// Load a local model and let it read the system prompt ahead of the real request. Cloud models need neither.
pub async fn warm(task: &str, messages: Vec<Value>) {
    let t = target(task);
    if t.is_ollama {
        let body = json!({ "model": t.model, "max_tokens": 1, "messages": messages });
        let _ = send(&t, http().post(format!("{}/chat/completions", t.base)).json(&body)).await;
    }
}

/// Ollama unloads a model after 5 idle minutes and loading it again takes ~10 s. After a check, keep it for 30.
pub async fn keep_loaded(tasks: [&str; 2]) {
    for t in tasks.map(target).into_iter().filter(|t| t.is_ollama) {
        let body = json!({ "model": t.model, "keep_alive": "30m" });
        let _ = send(&t, http().post(format!("{}/api/generate", crate::ollama::api_base())).json(&body)).await;
    }
}

pub async fn ollama_status() -> (bool, Vec<String>) {
    let s = settings::get();
    let base = s.providers.iter().find(|p| p.id == "ollama").map(|p| p.base_url.as_str()).unwrap_or(OLLAMA_URL);
    let base = base.strip_suffix('/').unwrap_or(base);
    let base = base.strip_suffix("/v1").unwrap_or(base);
    let res = http().get(format!("{base}/api/tags")).timeout(Duration::from_secs(2)).send().await;
    let Ok(res) = res else { return (false, vec![]) };
    let ok = res.status().is_success();
    match res.json::<Value>().await {
        Ok(data) => {
            let models = data["models"].as_array().into_iter().flatten();
            (ok, models.filter_map(|m| m["name"].as_str().map(String::from)).collect())
        }
        Err(_) => (false, vec![]),
    }
}

/// Cloud speech-to-text: multipart POST {base}/audio/transcriptions with the routed stt model.
pub async fn transcribe(wav: Vec<u8>) -> anyhow::Result<String> {
    let t = target("stt");
    // Hand-built multipart so reqwest's "multipart" feature isn't needed.
    let boundary = format!("----isthisreal{:x}", std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)?.as_nanos());
    let mut body = format!(
        "--{boundary}\r\nContent-Disposition: form-data; name=\"model\"\r\n\r\n{}\r\n--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"audio.wav\"\r\nContent-Type: audio/wav\r\n\r\n",
        t.model
    )
    .into_bytes();
    body.extend_from_slice(&wav);
    body.extend_from_slice(format!("\r\n--{boundary}--\r\n").as_bytes());
    let req = http()
        .post(format!("{}/audio/transcriptions", t.base))
        .header("Content-Type", format!("multipart/form-data; boundary={boundary}"))
        .body(body);
    let res = send(&t, req).await?;
    res["text"].as_str().map(String::from).ok_or_else(|| anyhow!("transcription response had no text"))
}
