import { expect, it } from 'vitest';
import type { WorkbenchState } from '@ghost/contract';
import { resolveSessionLink } from './workbenchSessionLink';

const session = { id: 'coding-abc', ghostId: null, workId: null };
const state: WorkbenchState = {
  version: 1,
  agents: [{ sessionId: 'other', scopeId: 'one' }, { sessionId: session.id, scopeId: 'two' }],
  focus: { scopeId: 'one', sessionId: 'other' },
};

it('focuses a listed agent in its own project instead of listing it twice', () => {
  const fields = { scopeId: 'two', sessionId: session.id };
  expect(resolveSessionLink(state, session, 'one')).toEqual({ path: 'focus', fields });
  expect(resolveSessionLink({ ...state, focus: fields }, session, 'two')).toBeNull();
});

it('lists an owner session under the project that holds its folder', () => {
  expect(resolveSessionLink({ ...state, agents: state.agents.slice(0, 1) }, session, 'two'))
    .toEqual({ path: 'agents', fields: { sessionId: session.id, scopeId: 'two' } });
});

it('opens in the Work’s project even when a legacy pin and focus point elsewhere', () => {
  const bound = { ...session, ghostId: 'ghost-1', workId: 'work-1' };
  const pinned = { ...state, focus: { scopeId: 'two', sessionId: session.id } };
  expect(resolveSessionLink(pinned, bound, 'one')).toEqual({ path: 'focus', fields: { scopeId: 'one', sessionId: session.id } });
});
