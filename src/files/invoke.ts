/** Generic Tauri bridge (safe no-ops in browser dev). */

export function isTauri(): boolean {
  // Tauri v2 injects `__TAURI_INTERNALS__` unconditionally, while `__TAURI__`
  // only exists when `app.withGlobalTauri` is enabled (we leave it off). The
  // old check therefore returned false in the packaged app, silently disabling
  // file open/save, autosave and external links.
  return (
    typeof window !== 'undefined' &&
    ('__TAURI_INTERNALS__' in window || '__TAURI__' in window)
  );
}

export async function tauriInvoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<T>(cmd, args);
}
