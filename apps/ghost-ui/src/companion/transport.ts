import type { Ghost } from '@ghost/contract';
import { desktopInvoke } from '../host/desktop';

export async function companionShellState() {
  const result = await desktopInvoke<boolean | { enabled: boolean; multiPin: boolean }>('companion_enabled', { capabilities: true });
  return typeof result === 'boolean' ? { enabled: result, multiPin: false } : result;
}

const targetKey = 'ghost-overlay:target';

/** Keep the shortcut target on a live portrait, using that Ghost's default direct conversation. */
export function selectCompanionChat(ghosts: readonly Ghost[], clickedId?: string) {
  const raw = localStorage.getItem(targetKey);
  let stored: unknown;
  try { stored = raw && JSON.parse(raw); } catch { /* Replace a stale or corrupt target below. */ }
  const storedId = stored && typeof stored === 'object' && 'ghostId' in stored ? stored.ghostId : undefined;
  const ghost = clickedId !== undefined
    ? ghosts.find(item => item.id === clickedId)
    : ghosts.find(item => item.id === storedId) ?? ghosts[0];
  if (!ghost) return undefined;
  const target = JSON.stringify({ ghostId: ghost.id, conversationId: ghost.directConversationId });
  if (target !== raw) localStorage.setItem(targetKey, target);
  return ghost.id;
}
