//! Native File / Edit / View menus, and forwarding of menu picks to the UI.

use tauri::{
    menu::{Menu, MenuEvent, MenuItem, PredefinedMenuItem, Submenu},
    AppHandle, Emitter, Runtime,
};

/// Build the app menu. Runs once during builder setup.
pub fn build<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Menu<R>> {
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
                        "new",
                        "New",
                        true,
                        Some("CmdOrCtrl+N"),
                    )?,
                    &MenuItem::with_id(
                        app,
                        "new-tab",
                        "New Tab",
                        true,
                        Some("CmdOrCtrl+T"),
                    )?,
                    &PredefinedMenuItem::separator(app)?,
                    &MenuItem::with_id(
                        app,
                        "open",
                        "Open\u{2026}",
                        true,
                        Some("CmdOrCtrl+O"),
                    )?,
                    &PredefinedMenuItem::separator(app)?,
                    &MenuItem::with_id(app, "save", "Save", true, Some("CmdOrCtrl+S"))?,
                    &MenuItem::with_id(
                        app,
                        "save-as",
                        "Save As\u{2026}",
                        true,
                        Some("CmdOrCtrl+Shift+S"),
                    )?,
                    &PredefinedMenuItem::separator(app)?,
                    &MenuItem::with_id(
                        app,
                        "close-tab",
                        "Close Tab",
                        true,
                        Some("CmdOrCtrl+W"),
                    )?,
                    &PredefinedMenuItem::separator(app)?,
                    // A custom item, not `PredefinedMenuItem::quit`: quitting
                    // must go through the frontend's save guard first.
                    &MenuItem::with_id(
                        app,
                        "quit",
                        "Quit Whisper",
                        true,
                        Some("CmdOrCtrl+Q"),
                    )?,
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
                    &PredefinedMenuItem::separator(app)?,
                    &MenuItem::with_id(
                        app,
                        "find",
                        "Find\u{2026}",
                        true,
                        Some("CmdOrCtrl+F"),
                    )?,
                    &MenuItem::with_id(
                        app,
                        "find-next",
                        "Find Next",
                        true,
                        Some("CmdOrCtrl+G"),
                    )?,
                    &MenuItem::with_id(
                        app,
                        "find-prev",
                        "Find Previous",
                        true,
                        Some("CmdOrCtrl+Shift+G"),
                    )?,
                ],
            )?,
            &Submenu::with_items(
                app,
                "View",
                true,
                &[
                    // muda parses accelerators as physical key codes, so the
                    // logical "Plus" name is unsupported; "=" is the key macOS
                    // reports for the zoom-in gesture (⌘= / ⌘+).
                    &MenuItem::with_id(
                        app,
                        "zoom-in",
                        "Zoom In",
                        true,
                        Some("CmdOrCtrl+="),
                    )?,
                    &MenuItem::with_id(
                        app,
                        "zoom-out",
                        "Zoom Out",
                        true,
                        Some("CmdOrCtrl+-"),
                    )?,
                    &MenuItem::with_id(
                        app,
                        "zoom-reset",
                        "Actual Size",
                        true,
                        Some("CmdOrCtrl+0"),
                    )?,
                    &MenuItem::with_id(
                        app,
                        "reload",
                        "Reload",
                        true,
                        Some("CmdOrCtrl+R"),
                    )?,
                    &PredefinedMenuItem::separator(app)?,
                    // muda parses "," as a character key, so the standard
                    // Cmd+, accelerator is accepted on every platform.
                    &MenuItem::with_id(
                        app,
                        "settings",
                        "Settings\u{2026}",
                        true,
                        Some("CmdOrCtrl+,"),
                    )?,
                    &PredefinedMenuItem::separator(app)?,
                    &PredefinedMenuItem::fullscreen(app, None)?,
                    &PredefinedMenuItem::minimize(app, None)?,
                ],
            )?,
        ],
    )
}

/// Forward menu picks to the frontend as `menu-*` events.
pub fn handle_event<R: Runtime>(app: &AppHandle<R>, event: MenuEvent) {
    let forwarded = match event.id().as_ref() {
        "new" => Some("menu-new"),
        "new-tab" => Some("menu-new-tab"),
        "open" => Some("menu-open"),
        "save" => Some("menu-save"),
        "save-as" => Some("menu-save-as"),
        "close-tab" => Some("menu-close-tab"),
        "find" => Some("menu-find"),
        "find-next" => Some("menu-find-next"),
        "find-prev" => Some("menu-find-prev"),
        "zoom-in" => Some("menu-zoom-in"),
        "zoom-out" => Some("menu-zoom-out"),
        "zoom-reset" => Some("menu-zoom-reset"),
        "reload" => Some("menu-reload"),
        "settings" => Some("menu-settings"),
        "quit" => Some("menu-quit"),
        _ => None,
    };
    if let Some(name) = forwarded {
        let _ = app.emit(name, ());
    }
}
