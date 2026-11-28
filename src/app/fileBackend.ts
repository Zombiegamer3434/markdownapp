/**
 * The one interface between the document state machine and the outside world.
 *
 * `tauriFileBackend` wraps the real `src/files/*` helpers; `inMemoryFileBackend`
 * is a complete fake for unit tests and headless checks, so `documents.ts` can
 * be exercised without a webview or a filesystem.
 */

import {
  confirmDiscard,
  detectEol,
  isTauri,
  openMarkdownFile,
  pickSavePath,
  readMarkdownFile,
  renameMarkdownFile,
  saveMarkdownFile,
  quitApp,
  type Eol,
  type FileError
} from '../files';

/** A file opened through the OS dialog, line ending already detected. */
export interface OpenedDocument {
  path: string;
  contents: string;
  mtime: number;
  eol: Eol;
}

export interface DiskFile {
  contents: string;
  mtime: number;
}

export interface FileBackend {
  /** False in browser dev / unit tests; the shell uses it for Tauri-only UI. */
  available: boolean;
  openDialog(): Promise<OpenedDocument | null>;
  read(path: string): Promise<DiskFile>;
  pickSavePath(defaultName?: string): Promise<string | null>;
  /** `contents` must already be in on-disk line endings (see `forDisk`). */
  save(path: string, contents: string, expectedMtime: number | null): Promise<{ mtime: number }>;
  rename(oldPath: string, newPath: string): Promise<void>;
  confirmDiscard(message: string): Promise<boolean>;
  quit(): Promise<void>;
}

/* -------------------------------------------------------------------------
 * Real backend
 * ---------------------------------------------------------------------- */

export const tauriFileBackend: FileBackend = {
  get available() {
    return isTauri();
  },

  async openDialog() {
    const opened = await openMarkdownFile();
    if (!opened) return null;
    return { ...opened, eol: detectEol(opened.contents) };
  },

  read(path) {
    return readMarkdownFile(path);
  },

  pickSavePath(defaultName) {
    return pickSavePath(defaultName);
  },

  async save(path, contents, expectedMtime) {
    const mtime = await saveMarkdownFile(path, contents, expectedMtime);
    return { mtime };
  },

  rename(oldPath, newPath) {
    return renameMarkdownFile(oldPath, newPath);
  },

  confirmDiscard(message) {
    return confirmDiscard(message);
  },

  quit() {
    return quitApp();
  }
};

/* -------------------------------------------------------------------------
 * In-memory backend (tests)
 * ---------------------------------------------------------------------- */

export interface InMemoryFile {
  contents: string;
  mtime: number;
  eol?: Eol;
}

export interface InMemoryFileBackendOptions {
  /** Defaults to true; set false to model browser dev. */
  available?: boolean;
  files?: Record<string, string | InMemoryFile>;
  /** Answers for successive `confirmDiscard` calls; defaults to true. */
  confirmAnswer?: boolean | ((message: string) => boolean | Promise<boolean>);
  /** Paths returned by successive `pickSavePath` calls. */
  savePathQueue?: Array<string | null>;
  /** Files returned by successive `openDialog` calls. */
  openQueue?: Array<OpenedDocument | null>;
}

export interface InMemoryFileBackend extends FileBackend {
  available: boolean;
  files: Map<string, InMemoryFile>;
  savePathQueue: Array<string | null>;
  openQueue: Array<OpenedDocument | null>;
  saveCalls: Array<{ path: string; contents: string; expectedMtime: number | null }>;
  readCalls: string[];
  renameCalls: Array<{ oldPath: string; newPath: string }>;
  confirmCalls: string[];
  confirmAnswer: boolean | ((message: string) => boolean | Promise<boolean>);
  quitCalls: number;
}

function fileError(kind: FileError['kind'], message: string): FileError {
  return { kind, message };
}

function normaliseFile(path: string, value: string | InMemoryFile): InMemoryFile {
  if (typeof value === 'string') {
    return { contents: value, mtime: 1, eol: detectEol(value) };
  }
  return { ...value, eol: value.eol ?? detectEol(value.contents) };
}

export function inMemoryFileBackend(
  options: InMemoryFileBackendOptions = {}
): InMemoryFileBackend {
  const files = new Map<string, InMemoryFile>();
  for (const [path, value] of Object.entries(options.files ?? {})) {
    files.set(path, normaliseFile(path, value));
  }

  let clock = 1000;
  const nextMtime = (): number => {
    clock += 1;
    return clock;
  };

  const backend: InMemoryFileBackend = {
    available: options.available ?? true,
    files,
    savePathQueue: [...(options.savePathQueue ?? [])],
    openQueue: [...(options.openQueue ?? [])],
    saveCalls: [],
    readCalls: [],
    renameCalls: [],
    confirmCalls: [],
    confirmAnswer: options.confirmAnswer ?? true,
    quitCalls: 0,

    async openDialog() {
      if (!backend.available) return null;
      const next = backend.openQueue.shift();
      return next ? { ...next } : null;
    },

    async read(path) {
      backend.readCalls.push(path);
      const file = files.get(path);
      if (!file) {
        throw fileError('io', `${path} could not be read`);
      }
      return { contents: file.contents, mtime: file.mtime };
    },

    async pickSavePath() {
      if (!backend.available) return null;
      return backend.savePathQueue.length > 0 ? backend.savePathQueue.shift() ?? null : null;
    },

    async save(path, contents, expectedMtime) {
      backend.saveCalls.push({ path, contents, expectedMtime });
      if (!backend.available) return { mtime: 0 };

      const existing = files.get(path);
      // `expectedMtime === null` is a save-as with no baseline; everything else
      // must still match, or the write is a stale-disk conflict.
      if (expectedMtime !== null) {
        if (!existing) {
          throw fileError('conflict', `${path} vanished from disk`);
        }
        if (existing.mtime !== expectedMtime) {
          throw fileError('conflict', `${path} changed on disk`);
        }
      }

      const mtime = nextMtime();
      files.set(path, { contents, mtime, eol: detectEol(contents) });
      return { mtime };
    },

    async rename(oldPath, newPath) {
      backend.renameCalls.push({ oldPath, newPath });
      if (!backend.available) return;

      const file = files.get(oldPath);
      if (!file) throw fileError('io', `${oldPath} could not be renamed`);
      if (files.has(newPath)) {
        throw fileError('conflict', `${newPath} already exists`);
      }
      files.delete(oldPath);
      files.set(newPath, file);
    },

    async confirmDiscard(message) {
      backend.confirmCalls.push(message);
      return typeof backend.confirmAnswer === 'function'
        ? backend.confirmAnswer(message)
        : backend.confirmAnswer;
    },

    async quit() {
      backend.quitCalls += 1;
      if (!backend.available) return;
    }
  };

  return backend;
}
