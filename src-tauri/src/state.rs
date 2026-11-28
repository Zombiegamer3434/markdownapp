//! Cold-start state: a file path handed to us by the OS before the webview
//! was ready.

/// File path handed to us by the OS before the webview was ready
/// (e.g. double-clicking a `.md` file in Finder while Whisper is closed).
pub struct PendingFile(pub std::sync::Mutex<Option<String>>);

impl PendingFile {
    pub fn new() -> Self {
        Self(std::sync::Mutex::new(None))
    }
}

impl Default for PendingFile {
    fn default() -> Self {
        Self::new()
    }
}

/// Take the pending OS-opened path exactly once.
#[tauri::command]
pub fn take_pending_file(state: tauri::State<'_, PendingFile>) -> Option<String> {
    state.0.lock().ok().and_then(|mut guard| guard.take())
}
