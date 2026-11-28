<script lang="ts">
  import { onMount, onDestroy } from 'svelte';
  import { get } from 'svelte/store';
  import {
    createEditor,
    defaultContent,
    findNextMatch,
    findPreviousMatch,
    formatBold,
    formatCode,
    formatHeading,
    formatItalic,
    formatLink,
    formatStrike,
    openFind
  } from './lib/editor';
  import {
    APP_VERSION,
    appVersion as readAppVersion,
    checkLatestRelease,
    homebrewStatus,
    homebrewUpgrade,
    installCloseGuard,
    isFileError,
    onMenuEvent,
    onOpenPath,
    openExternalUrl,
    resolveImageSrc,
    takePendingFile,
    type HomebrewStatus,
    type ReleaseInfo
  } from './files';
  import type { EditorView } from '@codemirror/view';
  import {
    Compartment,
    EditorSelection,
    EditorState,
    StateEffect,
    Transaction
  } from '@codemirror/state';
  import { history, historyField } from '@codemirror/commands';
  import Titlebar from './app/Titlebar.svelte';
  import Tabs from './app/Tabs.svelte';
  import Statusbar from './app/Statusbar.svelte';
  import Settings from './app/Settings.svelte';
  import UpdateDialog from './app/UpdateDialog.svelte';
  import {
    activeIndex,
    activePath,
    addDoc,
    charCount,
    displayName,
    focusMode,
    openDocs,
    setActive,
    statusMessage,
    updateDoc,
    wordCount,
    zoomHint,
    zoomLevel
  } from './app/stores';
  import { createDocuments } from './app/documents';
  import { tauriFileBackend } from './app/fileBackend';
  import { installTestApi, uninstallTestApi } from './app/devApi';
  import { get as getSettings, subscribe as subscribeSettings, type UiSettings } from './settings/store';
  import { applyZoom, handleZoomWheel, resetZoom, zoomIn, zoomOut } from './settings/zoom';
  import { applyFonts } from './settings/fonts';
  import { applyMeasure } from './settings/measure';
  import {
    installShortcuts,
    type ShortcutAction,
    type ShortcutHandlers
  } from './app/shortcuts';

  const GITHUB_URL = 'https://github.com/Zombiegamer3434/markdownapp';
  const MARKDOWN_REFERENCE_URL = 'https://markdownguide.org/basic-syntax/';

  /** Native-menu actions whose chords CodeMirror already owns. */
  type MenuOnlyAction =
    | 'heading-1'
    | 'heading-2'
    | 'heading-3'
    | 'heading-4'
    | 'heading-5'
    | 'heading-6'
    | 'paragraph'
    | 'bold'
    | 'italic'
    | 'strike'
    | 'code'
    | 'link'
    | 'focus'
    | 'github'
    | 'markdown-help'
    | 'check-updates';

  type MenuAction = ShortcutAction | MenuOnlyAction;

  // A throwaway state gives us an empty history value without touching the
  // editor's private field class. Swapping tabs re-initialises the field with
  // it, which is how the single view gets a clean undo stack per document.
  const emptyHistory = EditorState.create({ extensions: [history()] }).field(historyField);
  const historyReset = new Compartment();

  let editorEl: HTMLDivElement;
  let editorWrap: HTMLElement;
  let view: EditorView | undefined;
  let unlistens: Array<() => void> = [];
  let zoomHintTimer: ReturnType<typeof setTimeout> | undefined;
  let statusTimer: ReturnType<typeof setTimeout> | undefined;
  let suppressChange = false;
  let historyResetAttached = false;
  /** Settings panel visibility; the panel owns its own Escape/close button. */
  let settingsOpen = false;
  /** Check-for-updates dialog visibility and its fetched state. */
  let updateOpen = false;
  let updateRelease: ReleaseInfo | null = null;
  let updateBrew: HomebrewStatus | null = null;
  let updateUpgrading = false;
  let updateError: string | null = null;
  /** Current build version; refreshed from `getVersion()` once Tauri answers. */
  let appVersion = APP_VERSION;
  /**
   * Backend seams. Tests replace these in DEV so a check never hits the
   * network and an upgrade never spawns Homebrew.
   */
  let checkReleaseImpl: () => Promise<ReleaseInfo> = checkLatestRelease;
  let brewStatusImpl: () => Promise<HomebrewStatus> = homebrewStatus;
  let upgradeImpl: () => Promise<unknown> = homebrewUpgrade;

  /** Set once the component is torn down so late async work cannot re-arm. */
  let disposed = false;

  /** Every OS call goes through this; the shell never imports a Tauri module. */
  const backend = tauriFileBackend;
  /** Backend availability, snapshotted for the titlebar's Tauri-only buttons. */
  const inTauri = backend.available;

  $: if (typeof document !== 'undefined') document.title = $displayName;

  /** Statusbar notice; `error` tints it. Auto-hides after 4s. */
  function notify(text: string, error = false): void {
    if (disposed) return;
    statusMessage.set({ text, error });
    if (statusTimer) clearTimeout(statusTimer);
    statusTimer = setTimeout(() => statusMessage.set(null), 4000);
  }

  /**
   * Text for any failed call.
   *
   * The backend rejects with its serialised `FileError` object
   * (`{ kind, message }`), not an `Error`, so read `message` first; plain
   * strings still arrive from the OS dialogs and other JS throws.
   */
  function errorText(e: unknown): string {
    if (isFileError(e)) return e.message;
    if (e instanceof Error) return e.message;
    return typeof e === 'string' ? e : String(e);
  }

  function count(text: string): void {
    charCount.set(text.length);
    const trimmed = text.trim();
    wordCount.set(trimmed ? trimmed.split(/\s+/).length : 0);
  }

  function getText(): string {
    return view?.state.doc.toString() ?? '';
  }

  /** Turn a markdown image src into something the webview can load. */
  function resolveImage(src: string): string {
    return resolveImageSrc(src, inTauri ? $activePath : null);
  }

  /** Remember caret and scroll for the tab currently in the view. */
  function captureViewState(index: number): void {
    if (!view || index < 0 || index >= get(openDocs).length) return;
    const range = view.state.selection.main;
    updateDoc(index, {
      selection: { anchor: range.anchor, head: range.head },
      scrollTop: editorWrap?.scrollTop ?? 0
    });
  }

  /**
   * Swap the document inside the one EditorView. The view itself is never
   * recreated; only its state (doc, selection, history) changes.
   */
  function loadActive(index: number): void {
    const doc = get(openDocs)[index];
    if (!view || !doc) return;

    const length = doc.content.length;
    const anchor = Math.max(0, Math.min(doc.selection?.anchor ?? 0, length));
    const head = Math.max(0, Math.min(doc.selection?.head ?? anchor, length));

    // Undo history is reset on every switch instead of being kept per tab.
    const reset = historyField.init(() => emptyHistory);
    const effects = historyResetAttached
      ? historyReset.reconfigure(reset)
      : StateEffect.appendConfig.of(historyReset.of(reset));
    historyResetAttached = true;

    suppressChange = true;
    try {
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: doc.content },
        selection: EditorSelection.single(anchor, head),
        annotations: Transaction.addToHistory.of(false),
        effects
      });
    } finally {
      suppressChange = false;
    }

    count(doc.content);
    const top = doc.scrollTop ?? 0;
    requestAnimationFrame(() => {
      if (editorWrap && get(activeIndex) === index) editorWrap.scrollTop = top;
    });
  }

  /** True while the inline tab rename owns focus; the editor must not steal it. */
  function renameInputFocused(): boolean {
    const active = document.activeElement;
    return active instanceof HTMLInputElement && active.classList.contains('tab-rename');
  }

  /** Tab list, autosave queue and file flows live in a framework-free module. */
  const documents = createDocuments({
    backend,
    editor: {
      captureViewState,
      loadActive,
      focus: () => view?.focus(),
      isRenameInputFocused: renameInputFocused
    },
    notify
  });

  /**
   * Apply the explicit theme, or hand control back to the OS. `system` must
   * remove the attribute: tokens.css uses the media query when it is absent.
   */
  function applyTheme(theme: UiSettings['theme']): void {
    if (typeof document === 'undefined') return;
    const root = document.documentElement;
    if (theme === 'system') delete root.dataset.theme;
    else root.dataset.theme = theme;
  }

  /** Reflect persisted UI settings into the document + shell stores. */
  function applySettings(settings: UiSettings): void {
    applyZoom(settings.zoom);
    zoomLevel.set(settings.zoom);
    applyFonts(settings);
    applyMeasure(settings.measure);
    applyTheme(settings.theme);
    // A family change alters line metrics; ask CM to remeasure without
    // reconfiguring state (the caret and undo history stay untouched).
    view?.requestMeasure();
  }

  function openSettings(): void {
    if (settingsOpen) return;
    settingsOpen = true;
  }

  /** Close and put focus back in the editor without moving the selection. */
  function closeSettings(): void {
    if (!settingsOpen) return;
    settingsOpen = false;
    requestAnimationFrame(() => view?.focus());
  }

  function toggleSettings(): void {
    if (settingsOpen) closeSettings();
    else openSettings();
  }

  /**
   * Fetch the latest release and the Homebrew status, then show the dialog.
   * Shared by the app menu and the DEV test seam. A Homebrew failure is not
   * fatal: the dialog can still link to the release page.
   */
  async function checkUpdates(): Promise<void> {
    try {
      const release = await checkReleaseImpl();
      let brew: HomebrewStatus | null = null;
      try {
        brew = await brewStatusImpl();
      } catch (e) {
        console.error('homebrew status failed', e);
      }
      updateRelease = release;
      updateBrew = brew;
      updateError = null;
      updateUpgrading = false;
      updateOpen = true;
    } catch (e) {
      notify(`Could not check for updates: ${errorText(e)}`, true);
    }
  }

  /** Close and put focus back in the editor; the upgrade owns the app after it starts. */
  function closeUpdate(): void {
    if (updateUpgrading) return;
    updateOpen = false;
    requestAnimationFrame(() => view?.focus());
  }

  /**
   * Upgrade the cask in place. Replacing the bundle is as destructive as a
   * quit, so unsaved work gets the same flush + confirmation first. The
   * detached `brew` process relaunches the app after the quit below.
   */
  async function applyUpdate(): Promise<void> {
    if (updateUpgrading) return;
    updateError = null;

    let flushed = true;
    try {
      flushed = await documents.flushAutosave();
    } catch (e) {
      console.error('update flush failed', e);
      flushed = false;
    }
    if (!flushed || documents.hasUnsaveable()) {
      const proceed = await backend.confirmDiscard(
        'This document has unsaved changes. Update without saving?'
      );
      if (!proceed) return;
    }

    updateUpgrading = true;
    try {
      await upgradeImpl();
    } catch (e) {
      updateUpgrading = false;
      updateError = errorText(e);
      return;
    }
    // Browser dev has no app to quit; the DEV seam stops here.
    if (!inTauri) return;
    try {
      await backend.quit();
    } catch (e) {
      console.error('quit after update failed', e);
      notify('Could not quit the app; quit it manually to finish the update', true);
    }
  }

  function updateState(): {
    open: boolean;
    version: string | null;
    caskInstalled: boolean;
    upgrading: boolean;
    current: string;
  } {
    return {
      open: updateOpen,
      version: updateRelease?.version ?? null,
      caskInstalled: updateBrew?.caskInstalled ?? false,
      upgrading: updateUpgrading,
      current: appVersion
    };
  }

  /** DEV-only update seams; tests replace the network/brew calls. */
  function setUpdateResult(result: ReleaseInfo | string): void {
    checkReleaseImpl =
      typeof result === 'string'
        ? async () => {
            throw new Error(result);
          }
        : async () => result;
  }

  function setBrewStatus(status: HomebrewStatus): void {
    brewStatusImpl = async () => status;
  }

  function setUpgrade(fn: (() => Promise<unknown>) | null): void {
    upgradeImpl = fn ?? homebrewUpgrade;
  }

  /** Brief statusbar readout; every zoom path funnels through here. */
  function announceZoom(): void {
    zoomHint.set(`${Math.round(getSettings().zoom * 100)}%`);
    if (zoomHintTimer) clearTimeout(zoomHintTimer);
    zoomHintTimer = setTimeout(() => zoomHint.set(null), 1200);
  }

  const actions: ShortcutHandlers & Record<MenuOnlyAction, () => void> = {
    'new-tab': () => void documents.newTab(),
    open: () => void documents.openViaDialog(),
    save: () => void documents.saveActive(),
    'save-as': () => void documents.saveAsActive(),
    // The shell claims Mod+F before CodeMirror's search keymap sees it, so
    // opening the panel here is the only path (never both).
    find: () => {
      if (view) openFind(view);
    },
    'find-next': () => {
      if (view) findNextMatch(view);
    },
    'find-prev': () => {
      if (view) findPreviousMatch(view);
    },
    'close-tab': () => void documents.closeTab(get(activeIndex)),
    'next-tab': () => void documents.cycleTab(1),
    'prev-tab': () => void documents.cycleTab(-1),
    'zoom-in': () => {
      zoomIn();
      announceZoom();
    },
    'zoom-out': () => {
      zoomOut();
      announceZoom();
    },
    'zoom-reset': () => {
      resetZoom();
      announceZoom();
    },
    // Format menu. The same commands back the CodeMirror keymap.
    'heading-1': () => {
      if (view) formatHeading(view, 1);
    },
    'heading-2': () => {
      if (view) formatHeading(view, 2);
    },
    'heading-3': () => {
      if (view) formatHeading(view, 3);
    },
    'heading-4': () => {
      if (view) formatHeading(view, 4);
    },
    'heading-5': () => {
      if (view) formatHeading(view, 5);
    },
    'heading-6': () => {
      if (view) formatHeading(view, 6);
    },
    paragraph: () => {
      if (view) formatHeading(view, 0);
    },
    bold: () => {
      if (view) formatBold(view);
    },
    italic: () => {
      if (view) formatItalic(view);
    },
    strike: () => {
      if (view) formatStrike(view);
    },
    code: () => {
      if (view) formatCode(view);
    },
    link: () => {
      if (view) formatLink(view);
    },
    // The titlebar checkbox binds this same store, so both paths stay in sync.
    focus: () => focusMode.update((on) => !on),
    github: () => openExternalUrl(GITHUB_URL),
    'markdown-help': () => openExternalUrl(MARKDOWN_REFERENCE_URL),
    'check-updates': () => void checkUpdates()
  };

  /** Native menu ids share the shortcut action ids, so there is one code path. */
  const menuBindings: ReadonlyArray<readonly [string, MenuAction]> = [
    ['menu-new', 'new-tab'],
    ['menu-new-tab', 'new-tab'],
    ['menu-open', 'open'],
    ['menu-save', 'save'],
    ['menu-save-as', 'save-as'],
    ['menu-close-tab', 'close-tab'],
    ['menu-find', 'find'],
    ['menu-find-next', 'find-next'],
    ['menu-find-prev', 'find-prev'],
    ['menu-heading-1', 'heading-1'],
    ['menu-heading-2', 'heading-2'],
    ['menu-heading-3', 'heading-3'],
    ['menu-heading-4', 'heading-4'],
    ['menu-heading-5', 'heading-5'],
    ['menu-heading-6', 'heading-6'],
    ['menu-paragraph', 'paragraph'],
    ['menu-bold', 'bold'],
    ['menu-italic', 'italic'],
    ['menu-strike', 'strike'],
    ['menu-code', 'code'],
    ['menu-link', 'link'],
    ['menu-zoom-in', 'zoom-in'],
    ['menu-zoom-out', 'zoom-out'],
    ['menu-zoom-reset', 'zoom-reset'],
    ['menu-focus', 'focus'],
    ['menu-check-updates', 'check-updates'],
    ['menu-github', 'github'],
    ['menu-markdown-help', 'markdown-help']
  ];

  /** Reload is a destructive action: flush first, and refuse to drop unsaved work. */
  async function reloadSafely(): Promise<void> {
    const flushed = await documents.flushAutosave();
    // A failed disk write is as dangerous as an untitled dirty tab.
    const unsaved = !flushed || documents.hasUnsaveable();
    if (unsaved && !(await backend.confirmDiscard('Reload and lose unsaved changes?'))) {
      return;
    }
    location.reload();
  }

  onMount(() => {
    disposed = false;
    historyResetAttached = false;
    const unsubscribeSettings = subscribeSettings(applySettings);

    // The packaged build reports its version; browser dev keeps the constant.
    void readAppVersion().then((version) => {
      if (!disposed) appVersion = version;
    });

    if (get(openDocs).length === 0) {
      addDoc({ path: null, name: 'Untitled.md', content: defaultContent, dirty: false });
      setActive(0);
    }
    const initial = get(openDocs)[get(activeIndex)];

    view = createEditor(editorEl, {
      initialDoc: initial?.content ?? defaultContent,
      resolveImage,
      onChange: (text) => {
        if (suppressChange) return;
        count(text);
        updateDoc(get(activeIndex), { content: text, dirty: true });
        documents.scheduleAutosave();
      }
    });
    count(initial?.content ?? defaultContent);
    view.focus();

    installTestApi({
      documents,
      editorText: getText,
      checkUpdates,
      updateState,
      setUpdateResult,
      setBrewStatus,
      setUpgrade
    });

    // Listener installation is async (dynamic imports). Collect the cleanups
    // locally and only publish them once every await has settled, so a teardown
    // that happens meanwhile can still remove everything.
    void (async () => {
      try {
        const cleanups: Array<() => void> = await Promise.all(
          menuBindings.map(([event, action]) => onMenuEvent(event, () => actions[action]()))
        );
        cleanups.push(await onMenuEvent('menu-reload', () => void reloadSafely()));
        cleanups.push(await onMenuEvent('menu-settings', openSettings));
        // Cmd+Q and the OS/Dock quit request share the close guard's logic.
        cleanups.push(await onMenuEvent('menu-quit', () => void documents.quit()));
        cleanups.push(await onMenuEvent('quit-requested', () => void documents.quit()));
        cleanups.push(await onOpenPath((path) => void documents.openPath(path)));

        // Quitting must flush debounced saves and stop on unsaveable work.
        try {
          cleanups.push(
            await installCloseGuard({
              hasUnsaveable: documents.hasUnsaveable,
              flush: documents.flushAutosave
            })
          );
        } catch (e) {
          console.error('close guard unavailable', e);
          notify('Close protection is unavailable', true);
        }

        if (disposed) {
          cleanups.forEach((fn) => fn());
          return;
        }
        unlistens = cleanups;

        // Cold start via double-click / "Open With Whisper": the OS handed us a
        // path before the UI existed.
        const pending = await takePendingFile();
        if (!disposed && pending) await documents.openPath(pending);
      } catch (e) {
        console.error('failed to install app listeners', e);
        notify('Some shortcuts and menu actions are unavailable', true);
      }
    })();

    const uninstallShortcuts = installShortcuts(actions);

    // Mod+, opens/toggles the settings panel. Kept out of the registry because
    // it must also work while focus is inside the panel's own inputs.
    const onSettingsKey = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || event.isComposing) return;
      if (!(event.metaKey || event.ctrlKey) || event.altKey) return;
      if (event.key !== ',') return;
      event.preventDefault();
      toggleSettings();
    };
    window.addEventListener('keydown', onSettingsKey, true);

    // Ctrl/Meta + wheel and WebKit pinch (wheel with ctrlKey) over the editor.
    const onWheel = (event: WheelEvent): void => {
      if (handleZoomWheel(event)) announceZoom();
    };
    editorEl.addEventListener('wheel', onWheel, { passive: false });

    return () => {
      unsubscribeSettings();
      uninstallShortcuts();
      window.removeEventListener('keydown', onSettingsKey, true);
      editorEl.removeEventListener('wheel', onWheel);
    };
  });

  onDestroy(() => {
    disposed = true;
    documents.dispose();
    if (zoomHintTimer) clearTimeout(zoomHintTimer);
    if (statusTimer) clearTimeout(statusTimer);
    unlistens.forEach((fn) => fn());
    unlistens = [];
    statusMessage.set(null);
    view?.destroy();
    view = undefined;
    uninstallTestApi();
  });
</script>

<div class="app" class:focus-mode={$focusMode}>
  <Titlebar
    {inTauri}
    on:open={() => void documents.openViaDialog()}
    on:save={() => void documents.saveActive()}
    on:settings={openSettings}
  />

  <Tabs
    on:activate={(event) => void documents.selectTab(event.detail)}
    on:close={(event) => void documents.closeTab(event.detail)}
    on:new-tab={() => void documents.newTab()}
    on:rename={(event) => void documents.renameTab(event.detail.index, event.detail.name)}
  />

  <main class="editor-wrap" bind:this={editorWrap}>
    <div class="editor-column">
      <div class="editor" bind:this={editorEl}></div>
    </div>
  </main>

  <Statusbar />
</div>

{#if settingsOpen}
  <Settings on:close={closeSettings} />
{/if}

{#if updateOpen && updateRelease}
  <UpdateDialog
    currentVersion={appVersion}
    release={updateRelease}
    brew={updateBrew}
    upgrading={updateUpgrading}
    error={updateError}
    on:close={closeUpdate}
    on:upgrade={() => void applyUpdate()}
  />
{/if}
