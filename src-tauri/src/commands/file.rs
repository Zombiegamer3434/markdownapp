//! Plain `std::fs` file I/O for user-picked paths.
//!
//! Saves go through a temp file in the target's own directory and a rename, so
//! a crash or a failed write cannot leave a truncated document behind. Each
//! open reports the file's mtime; a save with a stale mtime is refused unless
//! the disk already holds exactly the bytes being written, so a touch by a sync
//! client is not mistaken for an external edit.
//!
//! Renames are same-folder only and never replace an existing file: the UI
//! refuses collisions with open tabs, and the backend refuses collisions on
//! disk. Every failure is a structured [`FileError`] so the frontend can tell
//! an external edit apart from an I/O failure without string parsing.

use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::UNIX_EPOCH;

use serde::Serialize;

/// Monotonic suffix so two saves in the same process cannot share a temp name.
static TEMP_COUNTER: AtomicU64 = AtomicU64::new(0);

/// A failed file command.
///
/// Serialised for the frontend as `{ kind: "conflict" | "io", message }`.
/// `Conflict` means the disk moved under us (the file vanished, or it holds
/// different bytes than the save expects, or a rename destination already
/// exists); `Io` is everything else. The shell shows a different wording for a
/// conflict, so the kind must not be inferred from the message text.
#[derive(Debug, Serialize)]
#[serde(tag = "kind", content = "message", rename_all = "camelCase")]
pub enum FileError {
    Conflict(String),
    Io(String),
}

impl std::fmt::Display for FileError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            FileError::Conflict(message) | FileError::Io(message) => f.write_str(message),
        }
    }
}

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
fn mtime_millis(metadata: &std::fs::Metadata) -> Result<u64, FileError> {
    let modified = metadata
        .modified()
        .map_err(|e| FileError::Io(format!("failed to read modification time: {e}")))?;
    let since_epoch = modified
        .duration_since(UNIX_EPOCH)
        .map_err(|e| FileError::Io(format!("file timestamp predates the Unix epoch: {e}")))?;
    u64::try_from(since_epoch.as_millis())
        .map_err(|_| FileError::Io("file timestamp is out of range".to_string()))
}

/// Read a markdown (text) file into memory, with its mtime for conflict checks.
#[tauri::command]
pub fn open_file(path: String) -> Result<OpenedFile, FileError> {
    let contents = std::fs::read_to_string(&path).map_err(|e| {
        // A vanished file is the same class of surprise as a stale mtime: the
        // caller's snapshot no longer describes the disk.
        if e.kind() == std::io::ErrorKind::NotFound {
            FileError::Conflict(format!("'{path}' no longer exists"))
        } else {
            FileError::Io(format!("failed to open file '{path}': {e}"))
        }
    })?;
    let metadata = std::fs::metadata(&path)
        .map_err(|e| FileError::Io(format!("failed to stat file '{path}': {e}")))?;
    Ok(OpenedFile {
        contents,
        mtime: mtime_millis(&metadata)?,
    })
}

/// `path`'s folder as written, treating a bare file name as the current dir.
fn parent_dir(path: &Path) -> &Path {
    match path.parent() {
        Some(parent) if !parent.as_os_str().is_empty() => parent,
        // A bare file name means the current directory.
        _ => Path::new("."),
    }
}

/// Directory that will hold both the temp file and the target.
///
/// The save dialog always returns an existing directory, so a missing parent is
/// an error rather than something to create behind the user's back.
fn target_parent(target: &Path) -> Result<&Path, FileError> {
    let parent = parent_dir(target);
    if !parent.is_dir() {
        return Err(FileError::Io(format!(
            "cannot save '{}': directory '{}' does not exist",
            target.display(),
            parent.display()
        )));
    }
    Ok(parent)
}

/// The file a save should actually write.
///
/// `fs::canonicalize` follows symlinks, so saving through one updates the file
/// the link points at instead of replacing the link with a regular file. A
/// target that does not exist yet cannot be canonicalised, so the caller's path
/// is used as-is (and the new file gets the OS default permissions).
fn resolve_target(target: &Path) -> PathBuf {
    std::fs::canonicalize(target).unwrap_or_else(|_| target.to_path_buf())
}

/// A sibling temp path, e.g. `.notes.md.tmp-4242-7`.
fn temp_path(target: &Path, parent: &Path, counter: u64) -> Result<PathBuf, FileError> {
    let name = target
        .file_name()
        .ok_or_else(|| FileError::Io(format!("cannot save '{}': path has no file name", target.display())))?;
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
///
/// The temp name is deterministic (`pid` + a process-wide counter), so one
/// `create_new` attempt is enough: two saves in this process cannot pick the
/// same suffix. A collision can only mean an orphaned temp file from an earlier
/// crashed process with a recycled pid; that is surfaced rather than retried,
/// because a retry would silently succeed while leaving the orphan behind.
fn write_atomic(target: &Path, contents: &str) -> Result<(), FileError> {
    let resolved = resolve_target(target);
    let target = resolved.as_path();
    let parent = target_parent(target)?;

    // Captured before the rename: these belong to the file being replaced, and
    // the temp file is a brand-new inode that started with the process umask.
    // A new destination has no metadata yet and keeps the OS defaults.
    let permissions = std::fs::metadata(target).ok().map(|m| m.permissions());

    let counter = TEMP_COUNTER.fetch_add(1, Ordering::Relaxed);
    let temp = temp_path(target, parent, counter)?;

    let file = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&temp)
        .map_err(|e| {
            if e.kind() == std::io::ErrorKind::AlreadyExists {
                FileError::Io(format!(
                    "failed to save file '{}': its temp file '{}' already exists \
                     (left behind by an earlier crashed save?)",
                    target.display(),
                    temp.display()
                ))
            } else {
                FileError::Io(format!("failed to save file '{}': {e}", target.display()))
            }
        })?;

    if let Err(e) = write_and_rename(file, &temp, target, contents.as_bytes(), permissions) {
        let _ = std::fs::remove_file(&temp);
        return Err(FileError::Io(format!(
            "failed to save file '{}': {e}",
            target.display()
        )));
    }

    if let Ok(dir) = std::fs::File::open(parent) {
        let _ = dir.sync_all();
    }
    Ok(())
}

/// Flush `file` to disk, apply `permissions`, and rename it over `target`.
///
/// Only the mode bits travel with the replacement. Ownership, extended
/// attributes and ACLs live on the inode and are deliberately not copied: the
/// rename installs a fresh inode. Copied permissions are applied before the
/// rename so the document is never briefly readable by the wrong users.
fn write_and_rename(
    mut file: std::fs::File,
    temp: &Path,
    target: &Path,
    contents: &[u8],
    permissions: Option<std::fs::Permissions>,
) -> std::io::Result<()> {
    file.write_all(contents)?;
    file.sync_all()?;
    drop(file);
    if let Some(permissions) = permissions {
        std::fs::set_permissions(temp, permissions)?;
    }
    std::fs::rename(temp, target)
}

/// True when the target already holds exactly `contents`.
///
/// A stale mtime is not proof of an external edit: sync clients touch files
/// without changing them, and mtime has millisecond resolution. The length
/// check comes first so a genuinely different (or larger) document is rejected
/// without reading it into memory; only a same-length file is compared byte for
/// byte. A file that vanished while we looked is a conflict, like any other
/// target that no longer matches the caller's snapshot.
fn target_holds(
    target: &Path,
    metadata: &std::fs::Metadata,
    contents: &[u8],
) -> Result<bool, FileError> {
    let expected_len = u64::try_from(contents.len())
        .map_err(|_| FileError::Io("document is too large to save".to_string()))?;
    if metadata.len() != expected_len {
        return Ok(false);
    }
    match std::fs::read(target) {
        Ok(existing) => Ok(existing == contents),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Err(FileError::Conflict(format!(
            "'{}' no longer exists",
            target.display()
        ))),
        Err(e) => Err(FileError::Io(format!(
            "failed to read file '{}': {e}",
            target.display()
        ))),
    }
}

/// Write markdown (text) contents to disk.
///
/// When `expected_mtime` is `Some`, the target must still have exactly that
/// mtime (or the write is refused) so an external edit is never clobbered.
/// A mismatched mtime whose bytes already equal `contents` is a no-op success:
/// nothing is rewritten and the target's current mtime is reported. Passing
/// `None` is the save-as / new-file case.
///
/// A symlinked path saves to the resolved file: the link itself survives.
#[tauri::command]
pub fn save_file(
    path: String,
    contents: String,
    expected_mtime: Option<u64>,
) -> Result<SavedFile, FileError> {
    let target = Path::new(&path);

    if let Some(expected) = expected_mtime {
        match std::fs::metadata(target) {
            Ok(metadata) => {
                let current = mtime_millis(&metadata)?;
                if current != expected {
                    // Same bytes means the disk only got touched, not edited.
                    if target_holds(target, &metadata, contents.as_bytes())? {
                        return Ok(SavedFile { mtime: current });
                    }
                    return Err(FileError::Conflict(format!(
                        "'{path}' changed on disk (expected mtime {expected}, found {current})"
                    )));
                }
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                return Err(FileError::Conflict(format!("'{path}' no longer exists")));
            }
            Err(e) => {
                return Err(FileError::Io(format!("failed to stat file '{path}': {e}")));
            }
        }
    }

    write_atomic(target, &contents)?;

    let metadata = std::fs::metadata(target)
        .map_err(|e| FileError::Io(format!("saved '{path}' but failed to read its new mtime: {e}")))?;
    Ok(SavedFile {
        mtime: mtime_millis(&metadata)?,
    })
}

/// True when `path` names something on disk, including a dangling symlink.
fn path_exists(path: &Path) -> bool {
    std::fs::symlink_metadata(path).is_ok()
}

/// True when `a` and `b` are two names for the same file.
///
/// Used only to tell a case-only rename (`Notes.md` → `notes.md`) apart from a
/// clobber on a case-insensitive filesystem.
fn same_file(a: &Path, b: &Path) -> bool {
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        return match (std::fs::metadata(a), std::fs::metadata(b)) {
            (Ok(left), Ok(right)) => left.dev() == right.dev() && left.ino() == right.ino(),
            _ => false,
        };
    }
    #[cfg(not(unix))]
    {
        // NTFS and APFS cannot hold two entries that differ only in case, so a
        // case-only pair always resolves to the same file.
        let _ = (a, b);
        true
    }
}

/// Guard the new path's final component against smuggled separators.
///
/// `new_path` is a full path (the shell keeps the folder), so only the last
/// component is the name; a trailing separator or a `.`/`..` component would
/// turn the requested rename into a move.
fn check_rename_name(new_path: &str) -> Result<(), FileError> {
    let name = new_path.rsplit(['/', '\\']).next().unwrap_or_default();
    if name.is_empty() || name.contains('/') || name.contains('\\') || name == "." || name == ".." {
        return Err(FileError::Io(format!(
            "cannot rename to '{new_path}': a file name cannot contain a path separator"
        )));
    }
    Ok(())
}

/// Rename a file within its own folder. Never replaces an existing file.
///
/// Guards, in order:
/// 1. the new name is a plain file name (no separator, not `.`/`..`);
/// 2. both paths live in the same folder — this is a rename, not a move;
/// 3. the source still exists;
/// 4. the destination does not exist, unless both names differ only in case
///    *and* address the same file (macOS/Windows case-only renames).
///
/// The last guard matters because `std::fs::rename` silently replaces the
/// destination; a stale tab or a typo must never destroy another document.
#[tauri::command]
pub fn rename_file(old_path: String, new_path: String) -> Result<(), FileError> {
    let old = Path::new(&old_path);
    let new = Path::new(&new_path);

    check_rename_name(&new_path)?;

    if parent_dir(old) != parent_dir(new) {
        return Err(FileError::Io(format!(
            "cannot rename '{old_path}' to '{new_path}': renames must stay in the same folder"
        )));
    }

    if !path_exists(old) {
        return Err(FileError::Conflict(format!(
            "cannot rename '{old_path}': the file no longer exists"
        )));
    }

    if path_exists(new) {
        let case_only = match (old.file_name(), new.file_name()) {
            (Some(a), Some(b)) => {
                let (a, b) = (a.to_string_lossy(), b.to_string_lossy());
                !a.is_empty() && a.eq_ignore_ascii_case(&b)
            }
            _ => false,
        };
        // On a case-insensitive filesystem the "existing" destination may be
        // the source itself; anything else is a genuine neighbour to protect.
        if !(case_only && same_file(old, new)) {
            return Err(FileError::Conflict(format!(
                "cannot rename '{old_path}' to '{new_path}': '{new_path}' already exists"
            )));
        }
    }

    std::fs::rename(old, new)
        .map_err(|e| FileError::Io(format!("failed to rename '{old_path}' to '{new_path}': {e}")))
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

    /// Message of an error that must be a `Conflict`.
    fn conflict_message(err: FileError) -> String {
        match err {
            FileError::Conflict(message) => message,
            FileError::Io(message) => panic!("expected a conflict, got io: {message}"),
        }
    }

    /// The wire shape the shell relies on: `{ kind, message }`, no wrapping.
    #[test]
    fn file_error_serialises_to_kind_and_message() {
        let conflict = serde_json::to_value(FileError::Conflict("gone".into())).unwrap();
        assert_eq!(conflict["kind"], "conflict");
        assert_eq!(conflict["message"], "gone");

        let io = serde_json::to_value(FileError::Io("disk full".into())).unwrap();
        assert_eq!(io["kind"], "io");
        assert_eq!(io["message"], "disk full");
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
    fn open_file_reports_a_missing_file_as_a_conflict() {
        let dir = TempDir::new();
        let missing = dir.path().join("gone.md");

        let err = open_file(path_str(&missing)).expect_err("a missing file must error");

        assert!(matches!(err, FileError::Conflict(_)), "{err}");
        assert!(err.to_string().contains("no longer exists"), "{err}");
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

        assert!(err.to_string().contains("failed to save file"), "{err}");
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

        assert!(err.to_string().contains("does not exist"), "{err}");
        assert!(!missing.exists(), "save_file must not create directories");
    }

    #[test]
    fn unchanged_bytes_with_a_stale_mtime_succeed_without_rewriting() {
        let dir = TempDir::new();
        let target = dir.path().join("notes.md");
        fs::write(&target, "touched elsewhere").unwrap();
        // A sync client bumped the mtime without touching the bytes.
        let current = mtime_of(&target);
        let before = fs::metadata(&target).unwrap();

        let saved = save_file(path_str(&target), "touched elsewhere".into(), Some(current + 1))
            .expect("identical bytes must be a no-op success");

        assert_eq!(saved.mtime, current, "the save reports the mtime now on disk");
        assert_eq!(fs::read_to_string(&target).unwrap(), "touched elsewhere");
        assert_eq!(mtime_of(&target), current, "the file must not be rewritten");
        #[cfg(unix)]
        {
            use std::os::unix::fs::MetadataExt;
            let after = fs::metadata(&target).unwrap();
            assert_eq!(after.ino(), before.ino(), "the inode must be untouched");
        }
        assert_eq!(temp_leftovers(dir.path()), Vec::<String>::new());
    }

    #[test]
    fn changed_bytes_with_a_stale_mtime_are_a_conflict() {
        let dir = TempDir::new();
        let target = dir.path().join("notes.md");
        // Same length as the attempted contents, so the bytes decide.
        fs::write(&target, "original").unwrap();
        let current = mtime_of(&target);

        let err = save_file(path_str(&target), "replaced".into(), Some(current + 1))
            .expect_err("different bytes must still be refused");

        assert!(conflict_message(err).contains("changed on disk"));
        assert_eq!(fs::read_to_string(&target).unwrap(), "original");
        assert_eq!(mtime_of(&target), current);
        assert_eq!(temp_leftovers(dir.path()), Vec::<String>::new());
    }

    #[test]
    fn a_length_change_with_a_stale_mtime_is_a_conflict() {
        let dir = TempDir::new();
        let target = dir.path().join("notes.md");
        fs::write(&target, "original").unwrap();
        let current = mtime_of(&target);

        let err = save_file(
            path_str(&target),
            "a much longer replacement".into(),
            Some(current + 1),
        )
        .expect_err("a different length must conflict without comparison");

        assert!(conflict_message(err).contains("changed on disk"));
        assert_eq!(fs::read_to_string(&target).unwrap(), "original");
        assert_eq!(temp_leftovers(dir.path()), Vec::<String>::new());
    }

    #[test]
    fn vanished_file_refuses_to_write() {
        let dir = TempDir::new();
        let target = dir.path().join("gone.md");

        let err = save_file(path_str(&target), "recreated".into(), Some(1))
            .expect_err("a vanished file must not be recreated silently");

        assert!(conflict_message(err).contains("no longer exists"));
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

    #[cfg(unix)]
    #[test]
    fn save_preserves_file_permissions() {
        use std::os::unix::fs::PermissionsExt;

        let dir = TempDir::new();
        let target = dir.path().join("private.md");
        fs::write(&target, "old").unwrap();
        fs::set_permissions(&target, fs::Permissions::from_mode(0o600)).unwrap();
        let before = mtime_of(&target);

        save_file(path_str(&target), "new".into(), Some(before)).expect("save");

        let mode = fs::metadata(&target).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode, 0o600, "the replacement must keep the original mode");
    }

    #[cfg(unix)]
    #[test]
    fn save_through_a_symlink_keeps_the_link() {
        use std::os::unix::fs::symlink;

        let dir = TempDir::new();
        let real = dir.path().join("real.md");
        let link = dir.path().join("link.md");
        fs::write(&real, "old").unwrap();
        symlink(&real, &link).unwrap();
        let before = mtime_of(&link);

        save_file(path_str(&link), "new".into(), Some(before)).expect("save through the link");

        assert!(
            fs::symlink_metadata(&link).unwrap().file_type().is_symlink(),
            "saving must not replace the symlink with a regular file"
        );
        assert_eq!(fs::read_to_string(&real).unwrap(), "new");
        assert_eq!(temp_leftovers(dir.path()), Vec::<String>::new());
    }

    #[cfg(unix)]
    #[test]
    fn new_files_get_default_permissions() {
        use std::os::unix::fs::PermissionsExt;

        let dir = TempDir::new();
        let target = dir.path().join("fresh.md");

        save_file(path_str(&target), "hello".into(), None).expect("save a new file");

        let mode = fs::metadata(&target).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode & 0o600, 0o600, "owner must read and write ({mode:o})");
        assert_eq!(mode & 0o111, 0, "markdown must not be executable ({mode:o})");
    }

    #[test]
    fn rename_refuses_to_clobber_an_existing_file() {
        let dir = TempDir::new();
        let old = dir.path().join("notes.md");
        let new = dir.path().join("todo.md");
        fs::write(&old, "old contents").unwrap();
        fs::write(&new, "keep me").unwrap();

        let err = rename_file(path_str(&old), path_str(&new)).expect_err("a clobber must be refused");

        assert!(matches!(err, FileError::Conflict(_)), "{err}");
        assert!(err.to_string().contains("already exists"), "{err}");
        assert_eq!(fs::read_to_string(&new).unwrap(), "keep me");
        assert_eq!(fs::read_to_string(&old).unwrap(), "old contents");
    }

    #[test]
    fn rename_refuses_to_move_across_folders() {
        let dir = TempDir::new();
        let sub = dir.path().join("sub");
        fs::create_dir(&sub).unwrap();
        let old = dir.path().join("notes.md");
        let new = sub.join("notes.md");
        fs::write(&old, "contents").unwrap();

        let err = rename_file(path_str(&old), path_str(&new)).expect_err("a move must be refused");

        assert!(matches!(err, FileError::Io(_)), "{err}");
        assert!(err.to_string().contains("same folder"), "{err}");
        assert!(old.exists(), "the source must stay put");
        assert!(!new.exists(), "nothing may be created in the other folder");
    }

    #[test]
    fn rename_rejects_a_path_separator_in_the_name() {
        let dir = TempDir::new();
        let old = dir.path().join("notes.md");
        fs::write(&old, "contents").unwrap();

        // A trailing separator leaves no file name at all, which is a move.
        let err = rename_file(path_str(&old), format!("{}/", dir.path().display()))
            .expect_err("a trailing separator must be refused");

        assert!(matches!(err, FileError::Io(_)), "{err}");
        assert!(err.to_string().contains("path separator"), "{err}");
        assert_eq!(fs::read_to_string(&old).unwrap(), "contents");
    }

    #[test]
    fn rename_allows_a_case_only_change() {
        let dir = TempDir::new();
        let upper = dir.path().join("Notes.md");
        let lower = dir.path().join("notes.md");
        fs::write(&upper, "contents").unwrap();

        rename_file(path_str(&upper), path_str(&lower))
            .expect("a case-only rename must be allowed");

        assert_eq!(fs::read_to_string(&lower).unwrap(), "contents");
    }

    #[test]
    fn rename_refuses_a_case_only_clobber_of_a_different_file() {
        let dir = TempDir::new();
        let upper = dir.path().join("Notes.md");
        let lower = dir.path().join("notes.md");
        fs::write(&upper, "upper").unwrap();
        fs::write(&lower, "lower").unwrap();
        if same_file(&upper, &lower) {
            // Case-insensitive filesystem: the two names cannot coexist, so
            // there is no neighbour to protect.
            return;
        }

        let err = rename_file(path_str(&upper), path_str(&lower))
            .expect_err("a neighbour differing only in case must not be clobbered");

        assert!(matches!(err, FileError::Conflict(_)), "{err}");
        assert_eq!(fs::read_to_string(&upper).unwrap(), "upper");
        assert_eq!(fs::read_to_string(&lower).unwrap(), "lower");
    }

    #[test]
    fn rename_reports_a_missing_source() {
        let dir = TempDir::new();
        let missing = dir.path().join("gone.md");
        let target = dir.path().join("new.md");

        let err = rename_file(path_str(&missing), path_str(&target))
            .expect_err("a missing source must be an error");

        assert!(matches!(err, FileError::Conflict(_)), "{err}");
        assert!(err.to_string().contains("no longer exists"), "{err}");
        assert!(!target.exists());
    }
}
