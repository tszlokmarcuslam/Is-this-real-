//! IPC bridge: every channel of src/shared/ipc.ts. The renderer shim calls `ipc_invoke` / `ipc_send`.
use base64::Engine;
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, WebviewWindow};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;
use tokio::sync::oneshot;

use crate::{factcheck, llm, ollama, pet, settings, skins};

/// Binary arg from the JS shim: `{"__b64": "<base64>"}`.
pub fn bytes_arg(v: &Value) -> Result<Vec<u8>, String> {
    let b64 = v.get("__b64").and_then(Value::as_str).ok_or("expected binary argument")?;
    base64::engine::general_purpose::STANDARD.decode(b64).map_err(|e| e.to_string())
}

fn arg(args: &[Value], i: usize) -> Value {
    args.get(i).cloned().unwrap_or(Value::Null)
}

fn str_arg(args: &[Value], i: usize) -> String {
    args.get(i).and_then(Value::as_str).unwrap_or_default().to_string()
}

fn to_json(v: impl serde::Serialize) -> Result<Value, String> {
    serde_json::to_value(v).map_err(|e| e.to_string())
}

fn settings_changed(app: &AppHandle, s: crate::types::Settings) -> Result<Value, String> {
    let v = to_json(s)?;
    let _ = app.emit("settings:changed", &v);
    Ok(v)
}

#[tauri::command]
pub async fn ipc_invoke(app: AppHandle, _window: WebviewWindow, channel: String, args: Vec<Value>) -> Result<Value, String> {
    let e = |e: anyhow::Error| e.to_string();
    match channel.as_str() {
        "settings:get" => to_json(settings::get()),
        "settings:save" => settings_changed(&app, settings::save(arg(&args, 0))),
        "settings:setKey" => settings_changed(&app, settings::set_key(&str_arg(&args, 0), &str_arg(&args, 1)).map_err(e)?),
        "settings:hasKeys" => to_json(settings::has_keys()),
        "ollama:status" => {
            let (running, models) = llm::ollama_status().await;
            Ok(json!({ "running": running, "models": models }))
        }
        "skin:list" => to_json(skins::list()),
        "skin:get" => {
            let id = Some(str_arg(&args, 0)).filter(|s| !s.is_empty()).unwrap_or_else(|| settings::get().appearance.skin);
            skins::load(&app, Some(id)).map_err(e)
        }
        "skin:importFolder" => {
            let (tx, rx) = oneshot::channel();
            app.dialog().file().set_title("Choose a skin folder (with skin.json)").pick_folder(move |p| {
                let _ = tx.send(p);
            });
            match rx.await.ok().flatten().and_then(|p| p.into_path().ok()) {
                None => Ok(Value::Null),
                Some(path) => Ok(json!({ "id": skins::import_folder(&app, path).map_err(e)? })),
            }
        }
        "skin:importPngs" => {
            let (tx, rx) = oneshot::channel();
            app.dialog()
                .file()
                .set_title("Choose idle / talking / happy / alert PNGs")
                .add_filter("PNG images", &["png"])
                .pick_files(move |p| {
                    let _ = tx.send(p);
                });
            let paths: Vec<_> = rx.await.ok().flatten().unwrap_or_default().into_iter().filter_map(|p| p.into_path().ok()).collect();
            if paths.is_empty() {
                return Ok(Value::Null);
            }
            Ok(json!({ "id": skins::import_pngs(&app, paths).map_err(e)? }))
        }
        "ollama:pull" => {
            let models: Vec<String> = serde_json::from_value(arg(&args, 0)).map_err(|e| e.to_string())?;
            ollama::pull(&app, models).await.map_err(|e| e.to_string())?;
            Ok(Value::Null)
        }
        "ollama:missing" => {
            ollama::ensure_running().await;
            to_json(ollama::missing(&ollama::routed_models(), &ollama::installed().await))
        }
        "persona:preview" => {
            let p = serde_json::from_value(arg(&args, 0)).map_err(|e| e.to_string())?;
            to_json(factcheck::preview_persona(p).await)
        }
        "listen:audio" => {
            let wav = bytes_arg(&arg(&args, 0))?;
            Ok(Value::String(llm::transcribe(wav).await.map_err(e)?))
        }
        "snip:image" => Ok(Value::String(pet::snip_image())),
        "modes:get" => Ok(pet::modes()),
        _ => Err(format!("unknown channel: {channel}")),
    }
}

#[tauri::command]
pub async fn ipc_send(app: AppHandle, _window: WebviewWindow, channel: String, args: Vec<Value>) -> Result<(), String> {
    let num = |i: usize| args.get(i).and_then(Value::as_f64).unwrap_or(f64::NAN);
    match channel.as_str() {
        "pet:action" => pet::action(&app, &str_arg(&args, 0)),
        "pet:ignoreMouse" => {} // replaced by 'pet:hitRects' + cursor polling
        "pet:hitRects" => pet::set_hit_rects(serde_json::from_value(arg(&args, 0)).unwrap_or_default()),
        "pet:moveBy" => pet::move_by(&app, num(0), num(1)),
        "pet:bubbleClosed" => pet::bubble_closed(&app),
        "pet:resting" => pet::set_resting(args.first().and_then(Value::as_bool).unwrap_or(false)),
        "openExternal" => {
            let url = str_arg(&args, 0);
            if tauri::Url::parse(&url).is_ok_and(|u| matches!(u.scheme(), "http" | "https")) {
                app.opener().open_url(url, None::<&str>).map_err(|e| e.to_string())?;
            }
        }
        "snip:done" => pet::snip_done(&app, &arg(&args, 0)),
        "detect:done" => pet::ai_score_done(arg(&args, 0).as_f64()),
        "listen:text" => pet::listen_text(&app, str_arg(&args, 0)),
        "listen:status" => pet::listen_status(&app, &str_arg(&args, 0)),
        _ => return Err(format!("unknown channel: {channel}")),
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    #[test]
    fn bytes_arg_decodes_b64() {
        assert_eq!(super::bytes_arg(&serde_json::json!({ "__b64": "AQID" })).unwrap(), vec![1, 2, 3]);
        assert!(super::bytes_arg(&serde_json::json!("x")).is_err());
    }
}
