//! Application lifecycle commands.

use std::sync::atomic::{AtomicBool, Ordering};

use tauri::AppHandle;

/// Set once the UI has approved a quit. A bare `ExitRequested` (code `None`)
/// then means "the guard already ran", so it must not be bounced back as a
/// second `quit-requested` event.
static QUIT_APPROVED: AtomicBool = AtomicBool::new(false);

/// Whether the frontend already flushed saves and confirmed the quit.
pub(crate) fn quit_approved() -> bool {
    QUIT_APPROVED.load(Ordering::SeqCst)
}

/// Exit the process.
///
/// The frontend flushes autosave and asks about unsaved untitled tabs before
/// invoking this, so the keyboard/menu paths share one guard. `AppHandle::exit`
/// reports a programmatic exit (`code: Some`) and falls back to
/// `std::process::exit` if the runtime refuses, so the process always ends.
#[tauri::command]
pub fn quit_app(app: AppHandle) {
    QUIT_APPROVED.store(true, Ordering::SeqCst);
    app.exit(0);
}
