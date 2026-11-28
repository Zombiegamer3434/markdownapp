//! "Check for Updates" and the Homebrew upgrade route.
//!
//! The app is distributed as an ad-hoc-signed DMG and as a Homebrew cask, so
//! there is no updater plugin: the latest release is read from the public
//! GitHub API with the system `curl`, and a cask install is upgraded by a
//! detached `brew` process that relaunches the app afterwards.
//!
//! No HTTP crate is used (and the CSP is untouched) because the request happens
//! in Rust, outside the webview. All arguments are fixed strings; nothing the
//! user types ever reaches the shell.

use std::path::Path;
use std::process::{Command, Stdio};

use serde::{Deserialize, Serialize};

/// Public release feed; the app is open source, so no token is needed.
const RELEASE_URL: &str =
    "https://api.github.com/repos/Zombiegamer3434/markdownapp/releases/latest";
/// Cask token in the project tap (`Casks/whisper.rb`).
const CASK: &str = "whisper";
/// Release notes are only shown as an excerpt; keep the IPC payload small.
const NOTES_LIMIT: usize = 2000;

/// The subset of a GitHub release the dialog needs.
#[derive(Debug, Serialize)]
pub struct ReleaseInfo {
    /// `tag_name` without the leading `v`, e.g. `0.3.4`.
    version: String,
    url: String,
    notes: String,
}

/// Raw shape of `GET /releases/latest`; unknown fields are ignored.
#[derive(Debug, Deserialize)]
struct GitHubRelease {
    tag_name: String,
    html_url: String,
    #[serde(default)]
    body: String,
}

/// Whether the app can upgrade itself through Homebrew.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HomebrewStatus {
    /// Absolute path to `brew`, or `None` when Homebrew is not installed.
    brew: Option<String>,
    /// True only when the app was installed from the `whisper` cask.
    cask_installed: bool,
}

/// GUI apps do not inherit the shell's `PATH`, so the two standard prefixes are
/// probed directly (Apple Silicon first, then Intel).
fn brew_path() -> Option<&'static str> {
    ["/opt/homebrew/bin/brew", "/usr/local/bin/brew"]
        .into_iter()
        .find(|path| Path::new(path).is_file())
}

/// Map curl's HTTP status to a sentence a user can act on.
fn curl_error(stdout: &str) -> String {
    let status = stdout
        .rsplit_once("CODE:")
        .map(|(_, code)| code.trim())
        .unwrap_or("");
    match status {
        "403" => "GitHub rate limited the update check; try again later".to_string(),
        "404" => "no published release was found".to_string(),
        "" | "000" => "could not reach GitHub".to_string(),
        other => format!("GitHub returned HTTP {other}"),
    }
}

/// Ask GitHub for the latest published release.
#[tauri::command]
pub fn check_latest_release() -> Result<ReleaseInfo, String> {
    // `-f` turns HTTP errors into a non-zero exit while `-w` still reports the
    // status, which is how 403 (rate limit) is told apart from a network drop.
    let output = Command::new("/usr/bin/curl")
        .args([
            "-fsSL",
            "--max-time",
            "8",
            "-H",
            "User-Agent: Whisper",
            "-w",
            "\nCODE:%{http_code}",
            RELEASE_URL,
        ])
        .stdin(Stdio::null())
        .output()
        .map_err(|_| "could not reach GitHub".to_string())?;

    let stdout = String::from_utf8_lossy(&output.stdout);
    if !output.status.success() {
        return Err(curl_error(&stdout));
    }

    let body = stdout
        .rsplit_once("\nCODE:")
        .map(|(body, _)| body)
        .unwrap_or(&stdout);
    let release: GitHubRelease = serde_json::from_str(body.trim())
        .map_err(|_| "GitHub returned an unexpected response".to_string())?;

    let version = release
        .tag_name
        .strip_prefix('v')
        .unwrap_or(&release.tag_name)
        .trim()
        .to_string();
    if version.is_empty() {
        return Err("the latest release has no version tag".to_string());
    }

    let notes = if release.body.chars().count() > NOTES_LIMIT {
        let mut excerpt: String = release.body.chars().take(NOTES_LIMIT).collect();
        excerpt.push('…');
        excerpt
    } else {
        release.body
    };

    Ok(ReleaseInfo {
        version,
        url: release.html_url,
        notes,
    })
}

/// Whether `brew list --cask whisper` succeeds for the given binary.
fn cask_installed(brew: &str) -> bool {
    Command::new(brew)
        .args(["list", "--cask", CASK])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .map(|status| status.success())
        .unwrap_or(false)
}

/// Report the resolved `brew` path and whether the cask owns this install.
#[tauri::command]
pub fn homebrew_status() -> HomebrewStatus {
    let brew = brew_path().map(str::to_string);
    let cask = brew.as_deref().map(cask_installed).unwrap_or(false);
    HomebrewStatus {
        brew,
        cask_installed: cask,
    }
}

/// Start `brew upgrade --cask whisper` detached, then let the caller quit.
///
/// The child gets null stdio so it survives the app exiting; `open -a Whisper`
/// brings the freshly installed app back. The command string is built from the
/// fixed cask token and the probed brew path, never from user input.
#[tauri::command]
pub fn homebrew_upgrade() -> Result<String, String> {
    let brew = brew_path().ok_or_else(|| {
        "Homebrew is not installed, so Whisper cannot be upgraded from here".to_string()
    })?;
    if !cask_installed(brew) {
        return Err(
            "This copy of Whisper was not installed with Homebrew, so it cannot be upgraded here"
                .to_string(),
        );
    }

    let script = format!("'{brew}' upgrade --cask {CASK} && open -a Whisper");
    Command::new("/bin/sh")
        .args(["-lc", &script])
        // A cask upgrade must not spend minutes refreshing every tap first.
        .env("HOMEBREW_NO_AUTO_UPDATE", "1")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("could not start the Homebrew upgrade: {e}"))?;

    // Dropping the handle leaves the child running; the frontend quits at once.
    Ok("Homebrew is upgrading Whisper and will relaunch it".to_string())
}
