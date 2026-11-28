/** Native menu events. */

import { isTauri } from './invoke';

export async function onMenuEvent(event: string, handler: () => void): Promise<() => void> {
  if (!isTauri()) return () => {};
  const { listen } = await import('@tauri-apps/api/event');
  const unlisten = await listen(event, handler);
  return unlisten;
}
