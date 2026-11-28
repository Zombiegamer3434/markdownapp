//! Bare — minimal Tauri 2 backend shell for a markdown app.
//!
//! Responsibilities:
//! - native File / Edit / View menus. Menu picks are forwarded to the
//!   frontend as `menu-open`, `menu-save`, `menu-save-as`, `menu-zoom-in`,
//!   `menu-zoom-out`, `menu-zoom-reset` and `menu-reload` events so the UI can
//!   drive open/save dialogs and zoom.
//! - `open_file` / `save_file` commands. These use plain `std::fs` I/O, so
//!   they work with any user-picked path (no fs-plugin scope needed) and
//!   are cheap enough to call from an autosave loop.
//!
//! Module map:
//! - [`menu`]     native menus + menu event forwarding
//! - [`open`]     OS-opened paths (`RunEvent::Opened` + Win/Linux argv fallback)
//! - [`state`]    cold-start pending file + `take_pending_file`
//! - [`commands`] `open_file` / `save_file`

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod commands;
mod menu;
mod open;
mod state;

fn main() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(state::PendingFile::new())
        .invoke_handler(tauri::generate_handler![
            commands::file::open_file,
            commands::file::save_file,
            state::take_pending_file
        ])
        .menu(menu::build)
        .on_menu_event(menu::handle_event)
        .build(tauri::generate_context!())
        .expect("error while building tauri application");

    open::handle_startup_args(&app);

    app.run(open::handle_run_event);
}
