//! macOS menu bar (File / Edit / Format / View / Window / Help) and forwarding
//! of custom menu picks to the UI.
//!
//! Items whose behaviour the OS already owns (undo, cut/paste, minimize,
//! fullscreen, hide, services, …) use `PredefinedMenuItem` so they get the
//! native role and shortcut. Everything else is a custom item with a stable
//! id, forwarded as a `menu-*` event to the shell.

use tauri::{
    menu::{Menu, MenuEvent, MenuItem, PredefinedMenuItem, Submenu},
    AppHandle, Emitter, Runtime,
};

/// Build the app menu. Runs once during builder setup.
///
/// On macOS the first submenu is the application menu, so it must stay
/// "Whisper". Quit is a custom item (not `PredefinedMenuItem::quit`) because
/// the shell's save guard has to run before the process exits.
pub fn build<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Menu<R>> {
    Menu::with_items(
        app,
        &[
            // ---- Whisper (application menu) --------------------------------
            &Submenu::with_items(
                app,
                "Whisper",
                true,
                &[
                    &PredefinedMenuItem::about(app, Some("About Whisper"), None)?,
                    // Cmd+U is free (the editor and menu bar do not use it).
                    &MenuItem::with_id(
                        app,
                        "check-updates",
                        "Check for Updates\u{2026}",
                        true,
                        Some("CmdOrCtrl+U"),
                    )?,
                    &PredefinedMenuItem::separator(app)?,
                    &MenuItem::with_id(
                        app,
                        "settings",
                        "Settings\u{2026}",
                        true,
                        Some("CmdOrCtrl+,"),
                    )?,
                    &PredefinedMenuItem::separator(app)?,
                    &PredefinedMenuItem::services(app, Some("Services"))?,
                    &PredefinedMenuItem::separator(app)?,
                    &PredefinedMenuItem::hide(app, Some("Hide Whisper"))?,
                    &PredefinedMenuItem::hide_others(app, Some("Hide Others"))?,
                    &PredefinedMenuItem::show_all(app, Some("Show All"))?,
                    &PredefinedMenuItem::separator(app)?,
                    // Custom quit: the close guard needs `menu-quit` first.
                    &MenuItem::with_id(
                        app,
                        "quit",
                        "Quit Whisper",
                        true,
                        Some("CmdOrCtrl+Q"),
                    )?,
                ],
            )?,

            // ---- File ------------------------------------------------------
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
                    &MenuItem::with_id(
                        app,
                        "open",
                        "Open\u{2026}",
                        true,
                        Some("CmdOrCtrl+O"),
                    )?,
                    &PredefinedMenuItem::separator(app)?,
                    &MenuItem::with_id(
                        app,
                        "close-tab",
                        "Close Tab",
                        true,
                        Some("CmdOrCtrl+W"),
                    )?,
                    &MenuItem::with_id(app, "save", "Save", true, Some("CmdOrCtrl+S"))?,
                    &MenuItem::with_id(
                        app,
                        "save-as",
                        "Save As\u{2026}",
                        true,
                        Some("CmdOrCtrl+Shift+S"),
                    )?,
                ],
            )?,

            // ---- Edit ------------------------------------------------------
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

            // ---- Format ----------------------------------------------------
            // Paragraph deliberately uses Cmd+Opt+0: Cmd+0 already means
            // "Actual Size" in View, and macOS users expect that to stay put.
            &Submenu::with_items(
                app,
                "Format",
                true,
                &[
                    &MenuItem::with_id(
                        app,
                        "heading-1",
                        "Heading 1",
                        true,
                        Some("CmdOrCtrl+1"),
                    )?,
                    &MenuItem::with_id(
                        app,
                        "heading-2",
                        "Heading 2",
                        true,
                        Some("CmdOrCtrl+2"),
                    )?,
                    &MenuItem::with_id(
                        app,
                        "heading-3",
                        "Heading 3",
                        true,
                        Some("CmdOrCtrl+3"),
                    )?,
                    &MenuItem::with_id(
                        app,
                        "heading-4",
                        "Heading 4",
                        true,
                        Some("CmdOrCtrl+4"),
                    )?,
                    &MenuItem::with_id(
                        app,
                        "heading-5",
                        "Heading 5",
                        true,
                        Some("CmdOrCtrl+5"),
                    )?,
                    &MenuItem::with_id(
                        app,
                        "heading-6",
                        "Heading 6",
                        true,
                        Some("CmdOrCtrl+6"),
                    )?,
                    &MenuItem::with_id(
                        app,
                        "paragraph",
                        "Paragraph",
                        true,
                        Some("CmdOrCtrl+Alt+0"),
                    )?,
                    &PredefinedMenuItem::separator(app)?,
                    &MenuItem::with_id(
                        app,
                        "bold",
                        "Bold",
                        true,
                        Some("CmdOrCtrl+B"),
                    )?,
                    &MenuItem::with_id(
                        app,
                        "italic",
                        "Italic",
                        true,
                        Some("CmdOrCtrl+I"),
                    )?,
                    &MenuItem::with_id(
                        app,
                        "strike",
                        "Strikethrough",
                        true,
                        Some("CmdOrCtrl+Shift+X"),
                    )?,
                    &MenuItem::with_id(
                        app,
                        "code",
                        "Code",
                        true,
                        Some("CmdOrCtrl+E"),
                    )?,
                    &MenuItem::with_id(
                        app,
                        "link",
                        "Link",
                        true,
                        Some("CmdOrCtrl+K"),
                    )?,
                ],
            )?,

            // ---- View ------------------------------------------------------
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
                    &PredefinedMenuItem::separator(app)?,
                    &MenuItem::with_id(
                        app,
                        "focus",
                        "Focus Mode",
                        true,
                        None::<&str>,
                    )?,
                    &PredefinedMenuItem::separator(app)?,
                    // Dev aid; the only Reload in the bar.
                    &MenuItem::with_id(
                        app,
                        "reload",
                        "Reload",
                        true,
                        Some("CmdOrCtrl+R"),
                    )?,
                    &PredefinedMenuItem::separator(app)?,
                    &PredefinedMenuItem::fullscreen(app, None)?,
                ],
            )?,

            // ---- Window ----------------------------------------------------
            &Submenu::with_items(
                app,
                "Window",
                true,
                &[
                    &PredefinedMenuItem::minimize(app, None)?,
                    // macOS calls this "Zoom"; the role is performZoom:.
                    &PredefinedMenuItem::maximize(app, Some("Zoom"))?,
                    &PredefinedMenuItem::separator(app)?,
                    &PredefinedMenuItem::bring_all_to_front(app, None)?,
                ],
            )?,

            // ---- Help ------------------------------------------------------
            &Submenu::with_items(
                app,
                "Help",
                true,
                &[
                    &MenuItem::with_id(
                        app,
                        "github",
                        "Whisper on GitHub",
                        true,
                        None::<&str>,
                    )?,
                    &MenuItem::with_id(
                        app,
                        "markdown-help",
                        "Markdown Reference",
                        true,
                        None::<&str>,
                    )?,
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
        "heading-1" => Some("menu-heading-1"),
        "heading-2" => Some("menu-heading-2"),
        "heading-3" => Some("menu-heading-3"),
        "heading-4" => Some("menu-heading-4"),
        "heading-5" => Some("menu-heading-5"),
        "heading-6" => Some("menu-heading-6"),
        "paragraph" => Some("menu-paragraph"),
        "bold" => Some("menu-bold"),
        "italic" => Some("menu-italic"),
        "strike" => Some("menu-strike"),
        "code" => Some("menu-code"),
        "link" => Some("menu-link"),
        "zoom-in" => Some("menu-zoom-in"),
        "zoom-out" => Some("menu-zoom-out"),
        "zoom-reset" => Some("menu-zoom-reset"),
        "focus" => Some("menu-focus"),
        "reload" => Some("menu-reload"),
        "settings" => Some("menu-settings"),
        "check-updates" => Some("menu-check-updates"),
        "github" => Some("menu-github"),
        "markdown-help" => Some("menu-markdown-help"),
        "quit" => Some("menu-quit"),
        _ => None,
    };
    if let Some(name) = forwarded {
        let _ = app.emit(name, ());
    }
}
