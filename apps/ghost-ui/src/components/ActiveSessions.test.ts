import { expect, it } from 'vitest';
import type { CodingSession } from '@ghost/contract';
import { liveSessions } from './ActiveSessions';
import { STALE_MS } from '../features/workbenchFold';

it('keeps active turns and resumable agents in creation order, not message or history order', () => {
  const now = STALE_MS * 3;
  const row = (id: string, state: CodingSession['state'], createdAt: number, updatedAt = now) =>
    ({ id, state, createdAt, updatedAt } as CodingSession);
  const sessions = [
    row('old', 'idle', 1, now - STALE_MS - 1), row('typing', 'idle', 4),
    row('wait', 'waiting', 3, 3), row('busy', 'working', 2),
    row('gone', 'closed', 7), row('failed', 'failed', 6), row('history', 'idle', 5),
  ];
  const agents = ['old', 'typing', 'gone', 'failed'].map(sessionId => ({ sessionId, scopeId: null }));
  const ids = (selected: string | null) => liveSessions(sessions, agents, selected, now).map(session => session.id);
  expect(ids(null)).toEqual(['typing', 'wait', 'busy']);
  expect(ids('old')).toEqual(['typing', 'wait', 'busy', 'old']);
  expect(ids('gone')).toEqual(ids(null));
  sessions.reverse();
  expect(ids('busy')).toEqual(['typing', 'wait', 'busy']);
});
