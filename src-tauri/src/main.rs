//! Whisper — minimal Tauri 2 backend for a markdown app.
//!
//! Responsibilities:
//! - native Whisper / File / Edit / Format / View / Window / Help menus. Menu
//!   picks are forwarded as `menu-new`, `menu-new-tab`, `menu-open`,
//!   `menu-save`, `menu-save-as`, `menu-close-tab`, `menu-find`,
//!   `menu-find-next`, `menu-find-prev`, `menu-heading-1` … `menu-heading-6`,
//!   `menu-paragraph`, `menu-bold`, `menu-italic`, `menu-strike`, `menu-code`,
//!   `menu-link`, `menu-zoom-in`, `menu-zoom-out`, `menu-zoom-reset`,
//!   `menu-focus`, `menu-reload`, `menu-settings`, `menu-check-updates`,
//!   `menu-github`, `menu-markdown-help` and `menu-quit` events so the UI can
//!   drive the same actions as the keyboard shortcuts. Items with native OS
//!   roles (undo, cut/paste, minimize, fullscreen, hide, …) are handled by the
//!   webview and need no forwarding.
//! - `open_file` / `save_file` / `rename_file` / `quit_app` commands. The file
//!   commands use plain `std::fs` I/O, so they work with any user-picked path
//!   (no fs-plugin scope needed) and are cheap enough to call from an autosave
//!   loop. `open_file` returns `{ contents, mtime }`; `save_file` takes an
//!   optional expected mtime, refuses to overwrite a file that changed on
//!   disk, writes through a sibling temp file + rename, and returns the new
//!   mtime. `check_latest_release` / `homebrew_status` / `homebrew_upgrade`
//!   back the in-app update dialog: GitHub is read with the system `curl`, and
//!   a cask install upgrades itself through a detached `brew` process.
//!
//! Quitting is deliberately driven by the UI: a menu pick or a bare
//! `ExitRequested` becomes `menu-quit` / `quit-requested`, the frontend flushes
//! autosave and confirms unsaved untitled tabs, then calls `quit_app`.
//!
//! Module map:
//! - [`menu`]     native menus + menu event forwarding
//! - [`open`]     OS-opened paths (`RunEvent::Opened` + Win/Linux argv fallback)
//! - [`state`]    cold-start pending file + `take_pending_file`
//! - [`commands`] `open_file` / `save_file` / `rename_file` / `quit_app` plus
//!   the update commands in [`commands::update`]

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use tauri::{Emitter, Manager};

mod commands;
mod menu;
mod open;
mod state;

fn main() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(state::PendingFile::new())
        .invoke_handler(tauri::generate_handler![
            commands::file::open_file,
            commands::file::save_file,
            commands::file::rename_file,
            commands::app::quit_app,
            commands::update::check_latest_release,
            commands::update::homebrew_status,
            commands::update::homebrew_upgrade,
            state::take_pending_file
        ])
        .menu(menu::build)
        .on_menu_event(menu::handle_event)
        .build(tauri::generate_context!())
        .expect("error while building tauri application");

    open::handle_startup_args(&app);

    app.run(|handle, event| {
        if let tauri::RunEvent::ExitRequested { code, api, .. } = &event {
            // `Some` means something already decided to exit (our `quit_app`
            // or a restart), so it must go through. A bare request (code
            // `None`) is a user action: hand it to the judge in the UI.
            // With no window left there is nobody to ask; the close guard on
            // that window already had its say.
            //
            // macOS Dock → Quit terminates NSApp directly and arrives as
            // `RunEvent::Exit` only, so it cannot be delayed here; Cmd+Q is
            // ours via the `quit` menu item instead.
            if code.is_none()
                && !commands::app::quit_approved()
                && !handle.webview_windows().is_empty()
            {
                api.prevent_exit();
                let _ = handle.emit("quit-requested", ());
            }
        }
        open::handle_run_event(handle, event);
    });
}
