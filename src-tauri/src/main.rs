// No console window in release builds on Windows.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod aicheck;
mod autopilot;
mod calc;
mod capture;
mod diff;
mod factcheck;
mod ipc;
mod llm;
mod ocr;
mod ollama;
mod pet;
mod prompts;
mod search;
mod settings;
mod skins;
mod types;
mod verdict;

use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::Manager;
use tauri_plugin_global_shortcut::ShortcutState;

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_shortcuts(["alt+shift+c"])
                .expect("valid shortcut")
                .with_handler(|app, _shortcut, event| {
                    if event.state == ShortcutState::Pressed {
                        pet::action(app, "check");
                    }
                })
                .build(),
        )
        .invoke_handler(tauri::generate_handler![ipc::ipc_invoke, ipc::ipc_send])
        .setup(|app| {
            let handle = app.handle();
            settings::init(handle.path().app_data_dir()?);
            skins::init(handle);

            let item = |id: &str, label: &str| MenuItem::with_id(app, id, label, true, None::<&str>);
            let menu = Menu::with_items(
                app,
                &[
                    &item("check", "Check This  (Alt+Shift+C)")?,
                    &item("aicheck", "AI-made?")?,
                    &item("listen", "Listen on/off")?,
                    &item("autopilot", "Auto Pilot on/off")?,
                    &PredefinedMenuItem::separator(app)?,
                    &item("settings", "Settings")?,
                    &item("quit", "Quit")?,
                ],
            )?;
            let mut tray = TrayIconBuilder::with_id("main").tooltip("Is This Real").menu(&menu);
            if let Some(icon) = app.default_window_icon() {
                tray = tray.icon(icon.clone());
            }
            tray.on_menu_event(|app, e| pet::action(app, e.id().as_ref())).build(app)?;

            pet::create_pet(handle)?;
            // connect to (and if needed start) Ollama once the pet is on screen to report problems
            tauri::async_runtime::spawn(ollama::connect_on_startup(handle.clone()));
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running Is This Real");
}
