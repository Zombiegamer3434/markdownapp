/**
 * Close guard: flush pending writes and stop the window closing while a
 * document that cannot be autosaved (an untitled tab) still has edits.
 *
 * Saving is debounced, so quitting within ~800ms of a keystroke would otherwise
 * lose the last edits even for a document that has a path. Two different
 * questions therefore need two different answers:
 * - `flush` runs before any close, so debounced saves land. It resolves to
 *   `false` when a write failed; that is treated like unsaveable work because
 *   closing would otherwise silently discard it.
 * - `hasUnsaveable` is only true for dirty tabs with no path, which is the one
 *   case the user must decide about explicitly.
 */

import { isTauri } from './invoke';
import { confirmDiscard } from './confirm';

export interface CloseGuardOptions {
  /** Dirty document with no path: cannot be autosaved, needs a prompt. */
  hasUnsaveable: () => boolean;
  /** Write any debounced changes to disk; `false` means a write failed. */
  flush: () => Promise<boolean | void>;
}

const UNSAVED = 'This document has unsaved changes. Quit without saving?';
const FLUSH_FAILED = 'Some changes could not be saved. Quit anyway?';

/** Install the guard. Resolves to an unsubscribe function. */
export async function installCloseGuard(
  options: CloseGuardOptions
): Promise<() => void> {
  if (isTauri()) {
    const { getCurrentWindow } = await import('@tauri-apps/api/window');
    const win = getCurrentWindow();
    // Tauri awaits this handler and then destroys the window unless the event
    // was prevented, so "allow" simply means returning without preventing.
    let closing = false;

    const unlisten = await win.onCloseRequested(async (event) => {
      try {
        if (closing) return;

        let flushed = true;
        try {
          flushed = (await options.flush()) !== false;
        } catch (error) {
          // Never let the listener reject: Tauri would skip its own destroy()
          // step and leave the window unresponsive to every later close click.
          console.error('close guard flush failed', error);
          flushed = false;
        }

        if (flushed && !options.hasUnsaveable()) {
          closing = true;
          return;
        }

        // The native dialog is asynchronous, which Tauri's close handler
        // supports: the window closes only after this handler resolves without
        // preventDefault.
        if (!(await confirmDiscard(flushed ? UNSAVED : FLUSH_FAILED))) {
          event.preventDefault();
          return;
        }
        closing = true;
      } catch (error) {
        // A throwing confirm/predicate must not leave the window unclosable.
        console.error('close guard failed', error);
        event.preventDefault();
      }
    });

    return unlisten;
  }

  // Browser dev fallback. `beforeunload` must decide synchronously, so it can
  // only warn; there is no reliable place to await the flush.
  const onBeforeUnload = (event: BeforeUnloadEvent): void => {
    if (!options.hasUnsaveable()) return;
    event.preventDefault();
    event.returnValue = '';
  };
  window.addEventListener('beforeunload', onBeforeUnload);
  return () => window.removeEventListener('beforeunload', onBeforeUnload);
}
