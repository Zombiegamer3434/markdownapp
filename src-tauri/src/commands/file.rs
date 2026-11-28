//! Plain `std::fs` file I/O for user-picked paths.

/// Read a markdown (text) file into memory.
#[tauri::command]
pub fn open_file(path: String) -> Result<String, String> {
    std::fs::read_to_string(&path).map_err(|e| format!("failed to open file '{path}': {e}"))
}

/// Write markdown (text) contents to disk, creating parent dirs as needed.
///
/// Single-shot overwrite: safe to call on every keystroke-debounce tick
/// from an autosave loop.
#[tauri::command]
pub fn save_file(path: String, contents: String) -> Result<(), String> {
    let target = std::path::Path::new(&path);
    if let Some(parent) = target.parent() {
        if !parent.as_os_str().is_empty() {
            std::fs::create_dir_all(parent)
                .map_err(|e| format!("failed to create directory '{}': {e}", parent.display()))?;
        }
    }
    std::fs::write(&path, contents).map_err(|e| format!("failed to save file '{path}': {e}"))
}
