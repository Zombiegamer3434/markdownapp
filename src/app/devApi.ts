/**
 * DEV-only test API. The headless verify scripts drive tabs, destructive
 * prompts and the update dialog through `window.__whisperTabs`; none of this
 * exists in a production bundle (Vite folds `import.meta.env.DEV` to false and
 * the installer becomes a no-op).
 */

import { setConfirmOverride, type HomebrewStatus, type ReleaseInfo } from '../files';
import type { DocumentsApi, RenameFile } from './documents';
import { activeIndex, openDocs, type Doc } from './stores';
import { isNewer } from './version';

export interface TabsTestApi {
  openDoc(name: string, content: string, path?: string | null): Promise<number>;
  selectTab(index: number): Promise<void>;
  closeTab(index: number): Promise<void>;
  /** True while a dirty tab has no path, i.e. quitting would lose work. */
  hasUnsaveable(): boolean;
  /** Text currently inside the single EditorView, not the store copy. */
  editorText(): string;
  state(): { activeIndex: number; docs: Doc[] };
  /** Stub the destructive-action prompt; there is no native dialog headless. */
  setConfirm(fn: ((message: string) => boolean) | null): void;
  /** Rename through the same path the inline tab editor uses. */
  renameTab(index: number, name: string): Promise<void>;
  /** Stub the disk rename so tests can observe old/new paths without Tauri. */
  setRenameFile(fn: RenameFile | null): void;
  /** Run the quit path (flush + prompt) without a native backend. */
  quit(): Promise<void>;
  /** Run the menu's check-for-updates flow against the current seams. */
  checkUpdates(): Promise<void>;
  /** Stub the release feed; a string is treated as a backend error. */
  setUpdateResult(result: ReleaseInfo | string): void;
  /** Stub `homebrew_status`. */
  setBrewStatus(status: HomebrewStatus): void;
  /** Stub the detached upgrade (tests must never spawn brew). */
  setUpgrade(fn: (() => Promise<unknown>) | null): void;
  /** Pure semver comparison, for direct unit checks in the page. */
  isNewer(current: string, latest: string): boolean;
  updateState(): UpdateState;
}

export interface UpdateState {
  open: boolean;
  version: string | null;
  caskInstalled: boolean;
  upgrading: boolean;
  current: string;
}

export interface DevApiDeps {
  documents: DocumentsApi;
  editorText(): string;
  checkUpdates(): Promise<void>;
  updateState(): UpdateState;
  setUpdateResult(result: ReleaseInfo | string): void;
  setBrewStatus(status: HomebrewStatus): void;
  setUpgrade(fn: (() => Promise<unknown>) | null): void;
}

type TestWindow = Window & { __whisperTabs?: TabsTestApi };

export function installTestApi(deps: DevApiDeps): void {
  if (!import.meta.env.DEV) return;

  const api: TabsTestApi = {
    openDoc: (name, content, path = null) =>
      deps.documents.openDocForTest(name, content, path),
    selectTab: (index) => deps.documents.selectTab(index),
    closeTab: (index) => deps.documents.closeTab(index),
    hasUnsaveable: () => deps.documents.hasUnsaveable(),
    editorText: () => deps.editorText(),
    state: () => ({ activeIndex: readActiveIndex(), docs: readDocs() }),
    setConfirm: (fn) =>
      setConfirmOverride(fn ? async (message: string) => fn(message) : null),
    renameTab: (index, name) => deps.documents.renameTab(index, name),
    setRenameFile: (fn) => deps.documents.setRenameFile(fn),
    quit: () => deps.documents.quit(),
    checkUpdates: () => deps.checkUpdates(),
    setUpdateResult: (result) => deps.setUpdateResult(result),
    setBrewStatus: (status) => deps.setBrewStatus(status),
    setUpgrade: (fn) => deps.setUpgrade(fn),
    isNewer,
    updateState: () => deps.updateState()
  };

  (window as TestWindow).__whisperTabs = api;
}

export function uninstallTestApi(): void {
  if (!import.meta.env.DEV) return;
  const target = window as TestWindow;
  if (target.__whisperTabs) delete target.__whisperTabs;
}

/** Snapshot helper so this module does not need `svelte/store`'s `get`. */
function readActiveIndex(): number {
  let value = 0;
  const unsubscribe = activeIndex.subscribe((next) => {
    value = next;
  });
  unsubscribe();
  return value;
}

function readDocs(): Doc[] {
  let value: Doc[] = [];
  const unsubscribe = openDocs.subscribe((next) => {
    value = next;
  });
  unsubscribe();
  return value;
}
