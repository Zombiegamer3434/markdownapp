//! Plain `std::fs` file I/O for user-picked paths.
//!
//! Saves go through a temp file in the target's own directory and a rename, so
//! a crash or a failed write cannot leave a truncated document behind. Each
//! open reports the file's mtime; a save with a stale mtime is refused rather
//! than clobbering an edit another program made in the meantime.

use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::UNIX_EPOCH;

use serde::Serialize;

/// Monotonic suffix so two saves in the same process cannot share a temp name.
static TEMP_COUNTER: AtomicU64 = AtomicU64::new(0);

/// What `open_file` hands the frontend: text plus the mtime to save against.
#[derive(Debug, Serialize)]
pub struct OpenedFile {
    contents: String,
    /// Milliseconds since the Unix epoch, as reported by the filesystem.
    mtime: u64,
}

/// What `save_file` hands back: the mtime the next save must expect.
#[derive(Debug, Serialize)]
pub struct SavedFile {
    mtime: u64,
}

/// Modification time in milliseconds since the Unix epoch.
fn mtime_millis(metadata: &std::fs::Metadata) -> Result<u64, String> {
    let modified = metadata
        .modified()
        .map_err(|e| format!("failed to read modification time: {e}"))?;
    let since_epoch = modified
        .duration_since(UNIX_EPOCH)
        .map_err(|e| format!("file timestamp predates the Unix epoch: {e}"))?;
    u64::try_from(since_epoch.as_millis()).map_err(|_| "file timestamp is out of range".to_string())
}

/// Read a markdown (text) file into memory, with its mtime for conflict checks.
#[tauri::command]
pub fn open_file(path: String) -> Result<OpenedFile, String> {
    let contents = std::fs::read_to_string(&path)
        .map_err(|e| format!("failed to open file '{path}': {e}"))?;
    let metadata = std::fs::metadata(&path)
        .map_err(|e| format!("failed to stat file '{path}': {e}"))?;
    Ok(OpenedFile {
        contents,
        mtime: mtime_millis(&metadata)?,
    })
}

/// Directory that will hold both the temp file and the target.
///
/// The save dialog always returns an existing directory, so a missing parent is
/// an error rather than something to create behind the user's back.
fn target_parent(target: &Path) -> Result<&Path, String> {
    let parent = match target.parent() {
        Some(parent) if !parent.as_os_str().is_empty() => parent,
        // A bare file name means the current directory.
        _ => Path::new("."),
    };
    if !parent.is_dir() {
        return Err(format!(
            "cannot save '{}': directory '{}' does not exist",
            target.display(),
            parent.display()
        ));
    }
    Ok(parent)
}

/// A sibling temp path, e.g. `.notes.md.tmp-4242-7`.
fn temp_path(target: &Path, parent: &Path, counter: u64) -> Result<PathBuf, String> {
    let name = target
        .file_name()
        .ok_or_else(|| format!("cannot save '{}': path has no file name", target.display()))?;
    Ok(parent.join(format!(
        ".{}.tmp-{}-{counter}",
        name.to_string_lossy(),
        std::process::id()
    )))
}

/// Write `contents` to `target` via a same-directory temp file and a rename.
///
/// `write_all` + `sync_all` before the rename makes the replacement atomic on
/// every platform we ship; the directory sync afterwards is best effort because
/// some platforms refuse to open a directory as a file.
fn write_atomic(target: &Path, contents: &str) -> Result<(), String> {
    let parent = target_parent(target)?;

    let mut last_error = None;
    for _ in 0..16 {
        let counter = TEMP_COUNTER.fetch_add(1, Ordering::Relaxed);
        let temp = temp_path(target, parent, counter)?;

        let file = match std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temp)
        {
            Ok(file) => file,
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {
                // Another process picked the same name; try the next counter.
                last_error = Some(e);
                continue;
            }
            Err(e) => {
                return Err(format!("failed to save file '{}': {e}", target.display()));
            }
        };

        let written = write_and_rename(file, &temp, target, contents.as_bytes());
        if let Err(e) = written {
            let _ = std::fs::remove_file(&temp);
            return Err(format!("failed to save file '{}': {e}", target.display()));
        }

        if let Ok(dir) = std::fs::File::open(parent) {
            let _ = dir.sync_all();
        }
        return Ok(());
    }

    let reason = last_error
        .map(|e| e.to_string())
        .unwrap_or_else(|| "too many temp file collisions".to_string());
    Err(format!(
        "failed to save file '{}': {reason}",
        target.display()
    ))
}

/// Flush `file` to disk and rename it over `target`, closing it first.
fn write_and_rename(
    mut file: std::fs::File,
    temp: &Path,
    target: &Path,
    contents: &[u8],
) -> std::io::Result<()> {
    file.write_all(contents)?;
    file.sync_all()?;
    drop(file);
    std::fs::rename(temp, target)
}

/// Write markdown (text) contents to disk.
///
/// When `expected_mtime` is `Some`, the target must still have exactly that
/// mtime (or the write is refused) so an external edit is never clobbered.
/// Passing `None` is the save-as / new-file case.
#[tauri::command]
pub fn save_file(
    path: String,
    contents: String,
    expected_mtime: Option<u64>,
) -> Result<SavedFile, String> {
    let target = Path::new(&path);

    if let Some(expected) = expected_mtime {
        match std::fs::metadata(target) {
            Ok(metadata) => {
                let current = mtime_millis(&metadata)?;
                if current != expected {
                    return Err(format!(
                        "file changed on disk: '{path}' was modified (expected mtime {expected}, found {current})"
                    ));
                }
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                return Err(format!("file changed on disk: '{path}' no longer exists"));
            }
            Err(e) => {
                return Err(format!("failed to stat file '{path}': {e}"));
            }
        }
    }

    write_atomic(target, &contents)?;

    let metadata = std::fs::metadata(target)
        .map_err(|e| format!("saved '{path}' but failed to read its new mtime: {e}"))?;
    Ok(SavedFile {
        mtime: mtime_millis(&metadata)?,
    })
}

/// Rename a file within its folder (a plain `std::fs::rename`).
///
/// The frontend refuses collisions with open tabs and moves across folders;
/// this only reports whether the OS accepted the rename.
#[tauri::command]
pub fn rename_file(old_path: String, new_path: String) -> Result<(), String> {
    std::fs::rename(&old_path, &new_path)
        .map_err(|e| format!("failed to rename '{old_path}' to '{new_path}': {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    use std::fs;

    /// Unique scratch directory under the OS temp dir; removed on drop.
    struct TempDir(PathBuf);

    static TEST_DIR_COUNTER: AtomicU64 = AtomicU64::new(0);

    impl TempDir {
        fn new() -> Self {
            let unique = format!(
                "whisper-file-test-{}-{}",
                std::process::id(),
                TEST_DIR_COUNTER.fetch_add(1, Ordering::Relaxed)
            );
            let path = std::env::temp_dir().join(unique);
            fs::create_dir_all(&path).expect("create scratch directory");
            TempDir(path)
        }

        fn path(&self) -> &Path {
            &self.0
        }
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn path_str(path: &Path) -> String {
        path.to_string_lossy().into_owned()
    }

    fn mtime_of(path: &Path) -> u64 {
        mtime_millis(&fs::metadata(path).expect("stat test file")).expect("mtime")
    }

    /// Temp files our writer would leave behind on a failure.
    fn temp_leftovers(dir: &Path) -> Vec<String> {
        fs::read_dir(dir)
            .expect("read scratch directory")
            .map(|entry| entry.expect("dir entry").file_name().to_string_lossy().into_owned())
            .filter(|name| name.starts_with('.') && name.contains(".tmp-"))
            .collect()
    }

    #[test]
    fn open_file_reports_contents_and_mtime() {
        let dir = TempDir::new();
        let target = dir.path().join("notes.md");
        fs::write(&target, "# hello\n").unwrap();

        let opened = open_file(path_str(&target)).expect("open_file");

        assert_eq!(opened.contents, "# hello\n");
        assert_eq!(opened.mtime, mtime_of(&target));
    }

    #[test]
    fn atomic_write_replaces_content_and_leaves_no_temp_files() {
        let dir = TempDir::new();
        let target = dir.path().join("notes.md");
        fs::write(&target, "old contents").unwrap();
        let before = mtime_of(&target);

        let saved = save_file(path_str(&target), "new contents".into(), Some(before))
            .expect("save with matching mtime");

        assert_eq!(fs::read_to_string(&target).unwrap(), "new contents");
        assert_eq!(saved.mtime, mtime_of(&target));
        assert_eq!(temp_leftovers(dir.path()), Vec::<String>::new());
    }

    #[test]
    fn failed_write_keeps_original_and_cleans_up_temp() {
        let dir = TempDir::new();
        // A directory in the target's place makes the final rename fail.
        let target = dir.path().join("blocked.md");
        fs::create_dir(&target).unwrap();
        let marker = target.join("keep.txt");
        fs::write(&marker, "keep me").unwrap();

        let err = save_file(path_str(&target), "replacement".into(), None)
            .expect_err("rename over a directory must fail");

        assert!(err.contains("failed to save file"), "{err}");
        assert!(target.is_dir(), "the original directory must survive");
        assert_eq!(fs::read_to_string(&marker).unwrap(), "keep me");
        assert_eq!(
            temp_leftovers(dir.path()),
            Vec::<String>::new(),
            "a failed write must remove its temp file"
        );
    }

    #[test]
    fn missing_parent_does_not_create_directories() {
        let dir = TempDir::new();
        let missing = dir.path().join("no-such-dir");
        let target = missing.join("notes.md");

        let err = save_file(path_str(&target), "contents".into(), None)
            .expect_err("a missing parent must be an error");

        assert!(err.contains("does not exist"), "{err}");
        assert!(!missing.exists(), "save_file must not create directories");
    }

    #[test]
    fn mismatched_mtime_refuses_to_write() {
        let dir = TempDir::new();
        let target = dir.path().join("notes.md");
        fs::write(&target, "original").unwrap();
        let current = mtime_of(&target);

        let err = save_file(path_str(&target), "clobbered".into(), Some(current + 1))
            .expect_err("a stale mtime must be refused");

        assert!(err.starts_with("file changed on disk"), "{err}");
        assert_eq!(fs::read_to_string(&target).unwrap(), "original");
        assert_eq!(temp_leftovers(dir.path()), Vec::<String>::new());
    }

    #[test]
    fn vanished_file_refuses_to_write() {
        let dir = TempDir::new();
        let target = dir.path().join("gone.md");

        let err = save_file(path_str(&target), "recreated".into(), Some(1))
            .expect_err("a vanished file must not be recreated silently");

        assert!(err.starts_with("file changed on disk"), "{err}");
        assert!(!target.exists());
    }

    #[test]
    fn matching_mtime_writes_and_returns_new_mtime() {
        let dir = TempDir::new();
        let target = dir.path().join("notes.md");
        fs::write(&target, "original").unwrap();
        let before = mtime_of(&target);

        let saved = save_file(path_str(&target), "updated".into(), Some(before))
            .expect("save with matching mtime");

        assert_eq!(fs::read_to_string(&target).unwrap(), "updated");
        assert_eq!(saved.mtime, mtime_of(&target));
    }
}

