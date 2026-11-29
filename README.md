# Whisper — a lightweight Typora-like markdown app

**[Download the latest macOS DMG](https://github.com/Zombiegamer3434/markdownapp/releases/latest/download/Whisper.dmg)** — universal (Apple Silicon + Intel).

Tauri 2 + Svelte 5 + CodeMirror 6. Lightweight (<15MB target), Typora-style live preview, smooth cursor.

## Install on macOS

Download **[Whisper.dmg](https://github.com/Zombiegamer3434/markdownapp/releases/latest/download/Whisper.dmg)**, open it, and drag **Whisper** into **Applications**.

### Current builds: ad-hoc signed, not notarized

Releases are ad-hoc signed but **not notarized**, because notarization requires a paid
Apple Developer Program membership. macOS therefore blocks the first launch of a
downloaded copy. That is expected — it does not mean the download is corrupt.

1. Double-click **Whisper** in **Applications**.
   macOS shows *"Whisper" Not Opened — Apple could not verify "Whisper" is free of
   malware…*. Click **Done** (not **Move to Trash**).
2. Open **System Settings → Privacy & Security** and scroll down to **Security**.
3. Next to *"Whisper" was blocked to protect your Mac*, click **Open Anyway**.
4. Confirm with **Open** and authenticate when macOS asks.

macOS remembers the exception for that copy, so this is a one-time step. The button
only appears for about an hour after a blocked launch; if it is missing, double-click
Whisper again and reopen the pane. Installing an update can ask again.

> **Right-click → Open does not bypass this on macOS 15 Sequoia or later** (including
> macOS 26 Tahoe). Apple removed that override in macOS 15; it still works on macOS 14
> and earlier. **System Settings → Privacy & Security → Open Anyway** is the only
> supported way to allow an unnotarized app.

Terminal alternative, for people who trust the download:

```bash
xattr -dr com.apple.quarantine /Applications/Whisper.app
```

This removes the quarantine attribute so Gatekeeper skips the first-launch check. It
changes no system-wide setting, must be repeated for each fresh copy, and cannot
repair a bundle whose signature is broken or missing.

### Notarized builds

When the six signing secrets listed under [Releases](#releases-github-actions) are
configured, the workflow signs with a Developer ID, notarizes and staples both the
`.app` and the `.dmg`, and verifies them before publishing. The first launch then
shows the ordinary "downloaded from the internet" confirmation with an **Open**
button, and the Privacy & Security detour disappears.

Signing alone is not enough: a Developer ID-signed but **unnotarized** app is blocked
exactly like an ad-hoc one.

### Homebrew

This repository is its own tap:

```bash
brew tap Zombiegamer3434/markdownapp https://github.com/Zombiegamer3434/markdownapp
brew install --cask Zombiegamer3434/markdownapp/whisper
```

`Casks/whisper.rb` pins the versioned `Whisper.dmg` and its `sha256`, not the
`latest` alias. After every successful release the workflow bumps the cask on
`main`, so `brew update && brew upgrade --cask whisper` picks up the new version.

**Homebrew 5.0 caveat:** unsigned/unnotarized casks are deprecated. Homebrew 5.0
also deprecated `--no-quarantine`, and the official `homebrew/cask` tap disables
casks that fail the Gatekeeper check (`fails_gatekeeper_check`). This is an in-repo
custom tap, so `brew install` should still work, but expect `brew audit`/install
warnings while the build is ad-hoc.

The cask does **not** remove Gatekeeper's first-launch step. Homebrew does not
bypass Gatekeeper: an ad-hoc build is still blocked on first launch and needs
**System Settings → Privacy & Security → Open Anyway** once if the downloaded app
is quarantined. Once the release is notarized, the cask is a normal install and
only the ordinary "downloaded from the internet" **Open** prompt remains.

### Fast dev builds (Homebrew)

`Casks/whisper-dev.rb` is a second, faster channel for testing. It is an **arm64
debug** build published as a GitHub **prerelease** by
`.github/workflows/dev-build.yml` (Actions → **Dev build** → Run workflow). It
skips the type check, LTO and the universal build, so a run takes a few minutes
instead of 10–15 (the very first run still compiles the Rust dependency tree in
debug), and it is never attached to the stable `latest` release.

```bash
brew tap Zombiegamer3434/markdownapp https://github.com/Zombiegamer3434/markdownapp
brew install --cask Zombiegamer3434/markdownapp/whisper-dev
# after running the dev-build workflow:
brew update && brew upgrade --cask whisper-dev
```

- Version scheme: `0.3.5-dev.42` — the base version from `tauri.conf.json` plus the
  dev-build run number. Each build is tagged `dev-42` (no leading `v`, so the
  stable release workflow cannot match it) and the asset is `Whisper-dev.dmg`.
- Apple Silicon only, and built with the **debug** profile: it runs slower than a
  release build and is meant for trying changes, not for daily use.
- Ad-hoc signed and **not notarized**, exactly like the stable build, so the first
  launch still needs **System Settings → Privacy & Security → Open Anyway** (see
  above). Homebrew also warns when installing an ad-hoc cask.
- `whisper-dev` and `whisper` conflict on purpose: both install
  `/Applications/Whisper.app` under the same bundle id and share the same
  preferences, so Homebrew refuses to install one over the other.

Switching channels:

```bash
# stable → dev
brew uninstall --cask whisper
brew install --cask Zombiegamer3434/markdownapp/whisper-dev

# dev → stable
brew uninstall --cask whisper-dev
brew install --cask Zombiegamer3434/markdownapp/whisper
```

`brew uninstall --cask` leaves your documents alone; add `--zap` to also remove
settings under `~/Library/Application Support/com.markdownapp.whisper`.

After each successful run the workflow commits the new `version`, `url` and
`sha256` to `Casks/whisper-dev.rb` on `main` (via `scripts/write-dev-cask.mjs`), so
`brew update && brew upgrade --cask whisper-dev` reaches the newest prerelease. The
file ships with a `0.0.0` placeholder until the first run.

## Run frontend only (works anywhere)

```bash
npm install
npm run dev      # http://localhost:1420
```

## Run as desktop app (macOS for now, Win/Linux later)

Requires Rust + Tauri system deps. On macOS:

```bash
# once
xcode-select --install
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh

npm install
npm run tauri dev
```

Bundle:

```bash
npm run tauri build
```

Fast test builds (skip LTO/optimisation/universal and the type check):

```bash
npm run build:dev              # debug .app for the host arch
npm run build:dev -- --open    # build and launch it
npm run build:dev -- --dmg     # debug DMG for Finder/Gatekeeper testing
```

The first dev build compiles the Rust dependency tree; later runs are incremental and
take seconds. `npm run dev:app` runs the native window with HMR for UI work.

## Releases (GitHub Actions)

`.github/workflows/release.yml` builds a **universal** DMG on `macos-15-intel` and attaches
it to a GitHub Release as a stable asset named `Whisper.dmg`.

- Manual: Actions → **Release** → Run workflow
- Or push a tag: `git tag v0.3.0 && git push origin v0.3.0`

Stable download URL (always newest release):

```
https://github.com/Zombiegamer3434/markdownapp/releases/latest/download/Whisper.dmg
```

Builds are ad-hoc signed by default, which is why the install section above needs the
manual approval. When these repository secrets are present, the same workflow upgrades
itself to a Developer ID + notarized build; when any is missing it falls back to
ad-hoc and the release notes say so.

| Secret | Value |
|---|---|
| `APPLE_CERTIFICATE` | base64 of a `.p12` containing the **Developer ID Application** certificate and its private key |
| `APPLE_CERTIFICATE_PASSWORD` | password used when exporting that `.p12` |
| `APPLE_SIGNING_IDENTITY` | exact identity string, e.g. `Developer ID Application: Your Name (TEAMID)` (copy from `security find-identity -v -p codesigning`) |
| `APPLE_ID` | Apple ID email |
| `APPLE_PASSWORD` | app-specific password for that Apple ID |
| `APPLE_TEAM_ID` | 10-character team id |

The workflow then:

- builds the universal `.app`, signs it inside-out, and runs `notarytool submit --wait`
  and `stapler staple` on it (Tauri does this when the notarization variables are set);
- signs the `.dmg`, then notarizes and staples it as well — Tauri does not notarize
  the disk image container on its own;
- fails the release if `codesign --verify --deep --strict` fails, if the app is
  unexpectedly unsigned, if hardened runtime or the secure timestamp is missing on
  the app, or if `spctl` / `stapler validate` reject either artifact.

After the DMG job succeeds, a second job (`bump-cask`) checks out `main`, downloads
the published `Whisper.dmg` artifact, rewrites `Casks/whisper.rb` with the new
version, URL and `sha256`, and commits only that file (`chore(cask): whisper X.Y.Z`).
It is idempotent: if the cask already matches, it exits without a commit. Fork runs
skip the job, and it never changes the stable `Whisper.dmg` asset name.

Check a downloaded build yourself:

```bash
codesign -dv --verbose=4 /Applications/Whisper.app
codesign --verify --deep --strict --verbose=2 /Applications/Whisper.app
spctl -a -vvv -t exec /Applications/Whisper.app
xcrun stapler validate /Applications/Whisper.app   # notarized builds only

spctl -a -vvv -t open --context context:primary-signature Whisper.dmg
xcrun stapler validate Whisper.dmg                 # notarized builds only
```

`spctl -t exec` is the correct assessment type for an `.app`; `-t install` is for
`.pkg` files, and `-t open --context context:primary-signature` is for disk images.
An ad-hoc build reports `rejected` here — that is expected, not a broken release.
A notarized build reports `accepted` with `source=Notarized Developer ID`.

On Linux CI/container `cargo check` needs GTK/WebKit:
`sudo apt install libgtk-3-dev libwebkit2gtk-4.1-dev libayatana-appindicator3-dev librsvg2-dev`

## What works

- Full-height editor, 720px column, light/dark via `prefers-color-scheme`
- Dillinger-style typography: sans body + headings, hairline rule under `h1`/`h2`
- Typora live preview: headings, bold/italic/strikethrough, inline code, links, blockquotes, tables; active line shows raw markdown
- Live blocks: bullet + task lists (`☐`/`☑`, click or `Cmd+Enter` to toggle), ordered lists with hanging indent, GFM tables with aligned columns, fenced code panels, horizontal rules, inline images
- Multi-document tabs with dirty dots (`Cmd+W`, `Cmd+Shift+[` / `]`), 800ms autosave
- Formatting shortcuts: `Cmd+B/I/E`, `Cmd+Shift+X` (strike), `Cmd+K` (link)
- Zoom: `Cmd+=` / `Cmd+-` / `Cmd+0`, plus pinch/wheel; persisted between launches
- Smooth cursor: RAF glide, smooth/hard/off blink, `prefers-reduced-motion` safe
- Open/Save/Save-As via native dialog, native macOS menus, `.md` file associations
- Focus mode toggle, word/char count

## Make it the default Markdown app

After installing the DMG:

1. Right-click any `.md` file → **Get Info**
2. **Open With** → **Whisper** → **Change All…**

Or with `duti`:

```bash
duti -s com.markdownapp.whisper md all
```

## Verify

```bash
npm run verify
```

The runner serves the bundle with `vite preview` on a free port (4173 by default),
runs each headless Playwright check sequentially, and prints a pass/fail table.
CI (`.github/workflows/ci.yml`) runs `npm run check`, the production build,
`cargo check`, and this suite on macOS.

## Structure

- `src/App.svelte` — shell composition + editor lifecycle
- `src/app/` — stores, Tabs, Titlebar, Statusbar, shortcut registry
- `src/editor/` — CodeMirror internals
  - `livePreview/` — one rule per file (`inline/*`, `blocks/*`)
  - `cursor/` — smooth caret
  - `extensions/` — formatting, task toggle, link click
- `src/files/` — dialogs, invoke, open-with, menu events, external links
- `src/styles/` — tokens, shell, editor, widgets
- `src/settings/` — persisted zoom/theme
- `src/lib/editor.ts` — editor bootstrap (composes the pieces above)
- `src-tauri/src/` — `menu`, `open`, `state`, `commands/file` (thin Rust shell)
- `scripts/verify-*.mjs` — headless Playwright regression checks

## Known limitations

- Undo history resets when switching tabs (each tab gets a fresh history).
- Unsaved work is only protected by the close prompt; there is no session restore.
- Autosave overwrites the file without checking for external edits.
- Tables render markdown source per row: inline markup inside cells stays literal.
