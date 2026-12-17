import { useSyncExternalStore } from 'react';
import type { WorkbenchState } from '@ghost/contract';
import { HostError } from '../host/client';

/** What the workbench needs from the Host client, so the store is exercised without one. */
export type WorkbenchClient = {
  workbench(signal?: AbortSignal): Promise<WorkbenchState>;
  changeWorkbench(path: string, method: 'POST' | 'PATCH' | 'DELETE', input: { version: number }): Promise<WorkbenchState>;
};

/**
 * The one workbench of this page. The Host bumps a single version per write and refuses a stale one, so every pane
 * that renders a workbench must send and receive the same copy: kept apart, the panes refused each other's writes
 * and showed the conflict a reload had already settled. Another device's write still conflicts; the page reloads
 * and sends the same write once more before the refusal reaches the owner.
 */
let snapshot: WorkbenchState | null = null;
let queue: Promise<unknown> = Promise.resolve();
const readers = new Set<() => void>();

export function readWorkbench(): WorkbenchState | null { return snapshot; }

/** Takes `next` unless a newer one already arrived, then tells every pane. */
export function applyWorkbench(next: WorkbenchState): void {
  if (snapshot && snapshot.version > next.version) return;
  snapshot = next;
  for (const reader of readers) reader();
}

export function subscribeWorkbench(reader: () => void): () => void {
  readers.add(reader);
  return () => { readers.delete(reader); };
}

/** The snapshot every pane of this page shows; it changes when any pane's write or reload brings a newer one. */
export function useWorkbench(): WorkbenchState | null {
  return useSyncExternalStore(subscribeWorkbench, readWorkbench);
}

/** Runs `task` after every workbench write queued in this page, across panes; a refusal never holds the next one. */
export function enqueueWorkbench(task: () => Promise<void>): Promise<void> {
  const result = queue.catch(() => {}).then(task);
  queue = result;
  return result;
}

/**
 * Sends one write with the page's version. The Host refuses a version another device moved past; the page takes
 * the Host's state and sends the same write once more, so only a second refusal is the owner's to see.
 */
export async function changeWorkbench(client: WorkbenchClient, path: string, method: 'POST' | 'PATCH' | 'DELETE', fields: Record<string, unknown>): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    if (!snapshot) throw new Error('작업대를 아직 불러오지 못했습니다.');
    const version = snapshot.version;
    try {
      applyWorkbench(await client.changeWorkbench(path, method, { ...fields, version }));
      return;
    } catch (reason) {
      if (attempt > 0 || !(reason instanceof HostError && reason.code === 'conflict')) throw reason;
      try { applyWorkbench(await client.workbench()); } catch { /* Keep the original refusal visible. */ }
      if (!snapshot || snapshot.version <= version) throw reason;
    }
  }
}

/** Tests start from a page that has not loaded a workbench yet. */
export function resetWorkbench(): void {
  snapshot = null;
  queue = Promise.resolve();
  readers.clear();
}
