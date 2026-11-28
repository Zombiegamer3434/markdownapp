/**
 * Central keyboard-shortcut registry for the app shell.
 *
 * Add a chord here and implement the action in the shell; keep the native menu
 * (`menu-*` events) wired to the same action ids so both paths stay in sync.
 * No Svelte imports: `installShortcuts` just owns a window listener.
 */

export type ShortcutAction =
  | 'new-tab'
  | 'open'
  | 'save'
  | 'save-as'
  | 'find'
  | 'find-next'
  | 'find-prev'
  | 'close-tab'
  | 'next-tab'
  | 'prev-tab'
  | 'zoom-in'
  | 'zoom-out'
  | 'zoom-reset';

export interface ShortcutDefinition {
  /** Human-readable chord, for docs/tooltips. */
  chord: string;
  action: ShortcutAction;
  /** Accepted `KeyboardEvent.key` values (lowercased). */
  keys: readonly string[];
  /** Required Shift state; omit when the chord should accept either. */
  shift?: boolean;
}

/**
 * Mod = Meta on macOS, Ctrl elsewhere. Order does not matter, but chords with
 * a stricter Shift requirement should be unambiguous either way.
 */
export const SHORTCUTS: readonly ShortcutDefinition[] = [
  // Both chords are common for "blank document"; accept either.
  { chord: 'Mod+N', action: 'new-tab', keys: ['n'], shift: false },
  { chord: 'Mod+T', action: 'new-tab', keys: ['t'], shift: false },
  { chord: 'Mod+O', action: 'open', keys: ['o'], shift: false },
  { chord: 'Mod+S', action: 'save', keys: ['s'], shift: false },
  { chord: 'Mod+Shift+S', action: 'save-as', keys: ['s'], shift: true },
  // Intercepted before the webview's own close-window accelerator on macOS.
  { chord: 'Mod+W', action: 'close-tab', keys: ['w'], shift: false },
  // Shift+]/[ report the shifted glyph on most layouts; accept both forms.
  { chord: 'Mod+Shift+]', action: 'next-tab', keys: [']', '}'], shift: true },
  { chord: 'Mod+Shift+[', action: 'prev-tab', keys: ['[', '{'], shift: true },
  // `Ctrl+=` and `Ctrl+Shift+=` report '=' and '+' respectively; numpad add
  // also reports '+'.
  { chord: 'Mod+=', action: 'zoom-in', keys: ['=', '+'] },
  { chord: 'Mod+-', action: 'zoom-out', keys: ['-', '_'] },
  { chord: 'Mod+0', action: 'zoom-reset', keys: ['0'], shift: false },
  { chord: 'Mod+F', action: 'find', keys: ['f'], shift: false },
  // CodeMirror's default search keymap is shadowed by the shell, so the
  // find-next/prev chords live here too (menu items use the same actions).
  { chord: 'Mod+G', action: 'find-next', keys: ['g'], shift: false },
  { chord: 'Mod+Shift+G', action: 'find-prev', keys: ['g'], shift: true }
];

export type ShortcutHandlers = Record<ShortcutAction, () => void>;

/** True for real text-entry widgets, including non-CodeMirror contenteditable. */
export function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  // The editor itself is contenteditable; shortcuts must keep working there.
  return target.isContentEditable && !target.closest('.cm-editor');
}

/** Resolve a keydown event to an action, or null when it is not ours. */
export function matchShortcut(event: KeyboardEvent): ShortcutAction | null {
  if (event.defaultPrevented || event.isComposing) return null;
  if (!event.metaKey && !event.ctrlKey) return null;
  if (isTypingTarget(event.target)) return null;

  const key = event.key.toLowerCase();
  const def = SHORTCUTS.find(
    (shortcut) =>
      shortcut.keys.includes(key) && (shortcut.shift === undefined || shortcut.shift === event.shiftKey)
  );
  return def?.action ?? null;
}

/**
 * Bind the registry to window. Returns an unsubscribe function.
 * Handlers own their own side effects (nothing is fired twice).
 */
export function installShortcuts(handlers: ShortcutHandlers): () => void {
  const onKeyDown = (event: KeyboardEvent): void => {
    const action = matchShortcut(event);
    if (!action) return;
    event.preventDefault();
    handlers[action]();
  };

  // Capture so Mod+W is claimed before the webview's close-window accelerator
  // or CodeMirror's handlers get a chance to act on it.
  window.addEventListener('keydown', onKeyDown, true);
  return () => window.removeEventListener('keydown', onKeyDown, true);
}
