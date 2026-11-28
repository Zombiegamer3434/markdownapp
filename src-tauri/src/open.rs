//! OS-opened file paths: `RunEvent::Opened` on Apple/Android, argv fallback
//! on Windows/Linux.

use tauri::{App, AppHandle, Emitter, Manager, RunEvent, Runtime};

use crate::state::PendingFile;

/// Windows/Linux: the OS hands us the file path as argv[1] at startup.
pub fn handle_startup_args<R: Runtime>(app: &App<R>) {
    #[cfg(not(any(target_os = "macos", target_os = "ios", target_os = "android")))]
    if let Some(path) = std::env::args().nth(1) {
        if std::path::Path::new(&path).is_file() {
            store_pending(app.handle(), path);
        }
    }

    #[cfg(any(target_os = "macos", target_os = "ios", target_os = "android"))]
    let _ = app;
}

/// Run loop hook: macOS/iOS/Android deliver double-clicked files and
/// "Open With" here. Other platforms already handled the path via argv.
pub fn handle_run_event<R: Runtime>(app_handle: &AppHandle<R>, event: RunEvent) {
    #[cfg(any(target_os = "macos", target_os = "ios", target_os = "android"))]
    if let RunEvent::Opened { urls } = event {
        for url in urls {
            if let Ok(path) = url.to_file_path() {
                store_pending(app_handle, path.to_string_lossy().into_owned());
            }
        }
    }

    #[cfg(not(any(target_os = "macos", target_os = "ios", target_os = "android")))]
    {
        let _ = (app_handle, event);
    }
}

/// Remember an OS-supplied path (for the cold-start case) and notify the UI.
fn store_pending<R: Runtime>(handle: &AppHandle<R>, path: String) {
    if let Some(state) = handle.try_state::<PendingFile>() {
        if let Ok(mut slot) = state.0.lock() {
            *slot = Some(path.clone());
        }
    }
    let _ = handle.emit("open-path", path);
}
