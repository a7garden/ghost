import { beforeEach, describe, expect, it } from 'vitest';
import type { WorkbenchState } from '@ghost/contract';
import { HostError } from '../host/client';
import { applyWorkbench, changeWorkbench, enqueueWorkbench, readWorkbench, resetWorkbench, subscribeWorkbench } from './workbenchStore';

const REFUSED = '다른 곳에서 작업대를 바꿨습니다. 바뀐 배치를 불러왔으니 다시 시도하세요.';

/** A Host that, like the real one, bumps one version per write and refuses any write sent with another version. */
function host(startingAt: number) {
  let version = startingAt;
  const sent: number[] = [];
  const state = (): WorkbenchState => ({ version, agents: [], focus: null });
  let reload: (() => Promise<WorkbenchState>) | null = null;
  return {
    sent,
    get version() { return version; },
    /** Another device wrote: the version moves without this page's doing. */
    elsewhere() { version++; },
    /** Another device writes right after this page's reload, before its retry. */
    elsewhereAfterReload() { reload = async () => { const current = state(); version++; return current; }; },
    failReload() { reload = () => Promise.reject(new Error('offline')); },
    staleReload() { reload = () => Promise.resolve({ version: 0, agents: [], focus: null }); },
    client: {
      workbench: () => (reload ?? (async () => state()))(),
      changeWorkbench: async (_path: string, _method: 'POST' | 'PATCH' | 'DELETE', input: { version: number }) => {
        sent.push(input.version);
        if (input.version !== version) throw new HostError('conflict', REFUSED);
        version++;
        return state();
      },
    },
  };
}

describe('the page workbench', () => {
  beforeEach(resetWorkbench);

  it('keeps one snapshot for every pane, tells them of a newer one and drops an older one that arrives late', () => {
    let told = 0;
    const unread = subscribeWorkbench(() => { told++; });
    subscribeWorkbench(() => { told++; });
    applyWorkbench({ version: 3, agents: [], focus: null });
    applyWorkbench({ version: 2, agents: [], focus: null });
    expect(readWorkbench()?.version).toBe(3);
    applyWorkbench({ version: 4, agents: [{ sessionId: 's', scopeId: null }], focus: null });
    expect(readWorkbench()).toEqual({ version: 4, agents: [{ sessionId: 's', scopeId: null }], focus: null });
    expect(told).toBe(4);
    unread();
    applyWorkbench({ version: 5, agents: [], focus: null });
    expect(told).toBe(5);
  });

  it('runs writes from separate panes one after another, and a refusal does not hold the next pane', async () => {
    const order: string[] = [];
    const first = enqueueWorkbench(async () => { order.push('a'); throw new Error('refused'); });
    const second = enqueueWorkbench(async () => { order.push('b'); });
    await expect(first).rejects.toThrow('refused');
    await second;
    expect(order).toEqual(['a', 'b']);
  });

  it('refuses to write before the page has loaded a workbench', async () => {
    const { client } = host(1);
    await expect(changeWorkbench(client, 'focus', 'POST', { scopeId: null })).rejects.toThrow('작업대를 아직 불러오지 못했습니다.');
  });

  it('sends the page’s version and keeps the Host’s answer', async () => {
    const { client, sent } = host(7);
    applyWorkbench(await client.workbench());
    await changeWorkbench(client, 'focus', 'POST', { scopeId: null, sessionId: 's' });
    expect(sent).toEqual([7]);
    expect(readWorkbench()?.version).toBe(8);
  });

  it('lets panes that mounted on the same version each write, where they used to refuse one another', async () => {
    const { client, sent } = host(5);
    applyWorkbench(await client.workbench());
    const focus = (sessionId: string) => enqueueWorkbench(() => changeWorkbench(client, 'focus', 'POST', { scopeId: 'p', sessionId }));
    await Promise.all([focus('left'), focus('middle'), focus('right')]);
    expect(sent).toEqual([5, 6, 7]);
    expect(readWorkbench()?.version).toBe(8);
  });

  it('reloads after another device’s write and sends the same write once more without telling the owner', async () => {
    const { client, sent, elsewhere } = host(2);
    applyWorkbench(await client.workbench());
    elsewhere();
    await changeWorkbench(client, 'agents', 'POST', { sessionId: 's', scopeId: 'p' });
    expect(sent).toEqual([2, 3]);
    expect(readWorkbench()?.version).toBe(4);
  });

  it('shows the refusal when the Host moves again before the retry, and sends nothing more', async () => {
    const { client, sent, elsewhere, elsewhereAfterReload } = host(2);
    applyWorkbench(await client.workbench());
    elsewhere();
    elsewhereAfterReload();
    await expect(changeWorkbench(client, 'agents', 'POST', { sessionId: 's', scopeId: 'p' })).rejects.toThrow(REFUSED);
    expect(sent).toEqual([2, 3]);
  });

  it('keeps the refusal when the reload fails or brings nothing newer', async () => {
    const offline = host(2);
    applyWorkbench(await offline.client.workbench());
    offline.elsewhere();
    offline.failReload();
    await expect(changeWorkbench(offline.client, 'focus', 'POST', { scopeId: null })).rejects.toThrow(REFUSED);
    expect(offline.sent).toEqual([2]);

    const stale = host(2);
    applyWorkbench(await stale.client.workbench());
    stale.elsewhere();
    stale.staleReload();
    await expect(changeWorkbench(stale.client, 'focus', 'POST', { scopeId: null })).rejects.toThrow(REFUSED);
    expect(stale.sent).toEqual([2]);
  });

  it('passes other failures straight through', async () => {
    const { client } = host(1);
    applyWorkbench(await client.workbench());
    await expect(changeWorkbench({ ...client, changeWorkbench: async () => { throw new HostError('not_found', '에이전트를 찾을 수 없습니다.'); } }, 'agents/none', 'DELETE', {}))
      .rejects.toThrow('에이전트를 찾을 수 없습니다.');
  });
});
