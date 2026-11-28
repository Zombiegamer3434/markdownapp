//! Bare — minimal Tauri 2 backend shell for a markdown app.
//!
//! Responsibilities:
//! - native File / Edit / View menus. Menu picks are forwarded to the
//!   frontend as `menu-open`, `menu-save`, `menu-save-as`, `menu-reload`
//!   events so the UI can drive open/save dialogs.
//! - `open_file` / `save_file` commands. These use plain `std::fs` I/O, so
//!   they work with any user-picked path (no fs-plugin scope needed) and
//!   are cheap enough to call from an autosave loop.

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem, Submenu},
    Emitter,
};

/// Read a markdown (text) file into memory.
#[tauri::command]
fn open_file(path: String) -> Result<String, String> {
    std::fs::read_to_string(&path).map_err(|e| format!("failed to open file '{path}': {e}"))
}

/// Write markdown (text) contents to disk, creating parent dirs as needed.
///
/// Single-shot overwrite: safe to call on every keystroke-debounce tick
/// from an autosave loop.
#[tauri::command]
fn save_file(path: String, contents: String) -> Result<(), String> {
    let target = std::path::Path::new(&path);
    if let Some(parent) = target.parent() {
        if !parent.as_os_str().is_empty() {
            std::fs::create_dir_all(parent)
                .map_err(|e| format!("failed to create directory '{}': {e}", parent.display()))?;
        }
    }
    std::fs::write(&path, contents).map_err(|e| format!("failed to save file '{path}': {e}"))
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![open_file, save_file])
        .menu(|app| {
            Menu::with_items(
                app,
                &[
                    &Submenu::with_items(
                        app,
                        "File",
                        true,
                        &[
                            &MenuItem::with_id(
                                app,
                                "open",
                                "Open\u{2026}",
                                true,
                                Some("CmdOrCtrl+O"),
                            )?,
                            &MenuItem::with_id(app, "save", "Save", true, Some("CmdOrCtrl+S"))?,
                            &MenuItem::with_id(
                                app,
                                "save-as",
                                "Save As\u{2026}",
                                true,
                                Some("CmdOrCtrl+Shift+S"),
                            )?,
                            &PredefinedMenuItem::separator(app)?,
                            &PredefinedMenuItem::quit(app, Some("Quit Bare"))?,
                        ],
                    )?,
                    &Submenu::with_items(
                        app,
                        "Edit",
                        true,
                        &[
                            &PredefinedMenuItem::undo(app, None)?,
                            &PredefinedMenuItem::redo(app, None)?,
                            &PredefinedMenuItem::separator(app)?,
                            &PredefinedMenuItem::cut(app, None)?,
                            &PredefinedMenuItem::copy(app, None)?,
                            &PredefinedMenuItem::paste(app, None)?,
                            &PredefinedMenuItem::select_all(app, None)?,
                        ],
                    )?,
                    &Submenu::with_items(
                        app,
                        "View",
                        true,
                        &[
                            &MenuItem::with_id(
                                app,
                                "reload",
                                "Reload",
                                true,
                                Some("CmdOrCtrl+R"),
                            )?,
                            &PredefinedMenuItem::separator(app)?,
                            &PredefinedMenuItem::fullscreen(app, None)?,
                            &PredefinedMenuItem::minimize(app, None)?,
                        ],
                    )?,
                ],
            )
        })
        .on_menu_event(|app, event| {
            let forwarded = match event.id().as_ref() {
                "open" => Some("menu-open"),
                "save" => Some("menu-save"),
                "save-as" => Some("menu-save-as"),
                "reload" => Some("menu-reload"),
                _ => None,
            };
            if let Some(name) = forwarded {
                let _ = app.emit(name, ());
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
