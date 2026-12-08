import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { OrchestrationConfig } from '@ghost/contract';
import { readRunState } from './run-state';
import { mockCodingSessions } from './coding-session-mock';

for (const width of [1440, 390]) {
  test.describe(`${width}px orchestration`, () => {
    test.use({ viewport: { width, height: width === 390 ? 844 : 900 }, isMobile: width === 390, hasTouch: width === 390 });
    test('edits the graph against the Host, persists positions, selectively imports a harness and shows session SSE activity', async ({ page, request }) => {
      const { baseUrl } = readRunState();
      const endpoint = `${baseUrl}/api/orchestration/config`;
      const { token } = JSON.parse(readFileSync(join(process.env.GHOST_VISUAL_RUN_ROOT!, 'primary/host/host.json'), 'utf8')) as { token: string };
      const headers = { Authorization: `Bearer ${token}` };
      const read = async () => (await (await request.get(endpoint, { headers })).json()).config as OrchestrationConfig;
      const original = await read();
      const write = (config: OrchestrationConfig) => request.put(endpoint, { data: config, headers });
      const seeded = structuredClone(original);
      seeded.enabled = true;
      seeded.limits.maxDepth = 3;
      seeded.modelRoles.code = { provider: 'faux', model: 'faux-coder', thinking: 'high' };
      seeded.modelRoles.backup = { provider: 'faux', model: 'faux-small', thinking: 'low' };
      seeded.fallbackChains.code = [{ role: 'backup' }, { role: 'session' }];
      seeded.agents.find(agent => agent.name === 'reviewer')!.canDelegateTo = ['scout'];
      const sessions = await mockCodingSessions(page);
      const active = { id: 'visible-scout', at: Date.now() - 6000, kind: 'subagent', role: 'scout', task: '흐름 확인', status: 'running', summary: '' } as const;
      // Fixture-only import: automated browser coverage never reads the developer's real harness files.
      const auditor = { name: 'omp-auditor', description: 'omp 검토', modelRole: 'code', instructions: 'OMP_AUDIT', tools: ['read' as const], readOnly: true, canDelegateTo: [] };
      const explorer = { name: 'codex-explorer', description: 'Codex 탐색', modelRole: 'code', instructions: 'CODEX_EXPLORE', tools: ['read' as const], readOnly: true, canDelegateTo: [] };
      const sources = { sources: [
        { source: 'omp', label: 'omp', available: true, agents: 2 },
        { source: 'claude', label: 'Claude Code', available: false, agents: 0 },
        { source: 'codex', label: 'Codex', available: true, agents: 1 },
      ] };
      const previewFor = (source: string) => source === 'codex'
        ? { config: { ...structuredClone(seeded), agents: [...structuredClone(seeded.agents), explorer] }, unmappable: [], issues: [] }
        : { config: { ...structuredClone(seeded), agents: [...structuredClone(seeded.agents), auditor],
            fallbackChains: { ...structuredClone(seeded.fallbackChains), code: [{ provider: 'faux', model: 'faux-tiny', thinking: null }] },
            limits: { maxConcurrency: 7, maxDepth: 5 } }, unmappable: ['retry.fallbackChains.legacy/*'], issues: [] };
      await page.route('**/api/orchestration/import', route => route.request().method() === 'GET'
        ? route.fulfill({ json: sources })
        : route.fulfill({ json: previewFor(route.request().postDataJSON().source as string) }));
      try {
        expect((await write(seeded)).ok()).toBe(true);
        await page.goto(`${baseUrl}/#/settings`);
        await page.getByRole(width === 390 ? 'button' : 'tab', { name: '오케스트레이션', exact: true }).click();
        await expect(page).toHaveURL(/#\/settings\/orchestration$/);
        await expect(page.getByRole('heading', { name: '오케스트레이션' })).toBeVisible();
        await page.getByRole('radio', { name: '지도' }).click();
        await sessions.patch({ state: 'working' });
        await sessions.item(active);
        const activeNode = page.locator('[data-agent="scout"]');
        await expect(activeNode).toContainText('실행 중');
        const captures = process.env.GHOST_ORCHESTRATION_EVIDENCE;
        if (captures) await page.screenshot({ path: join(captures, `orchestration-${width}.png`), animations: 'disabled' });
        await sessions.item({ ...active, status: 'done', summary: '흐름 확인 완료' });
        await expect(activeNode).toContainText('완료');
        await page.getByRole('button', { name: '에이전트 추가', exact: true }).click();
        await page.getByRole('textbox', { name: '이름', exact: true }).fill('display-reader');
        await page.getByRole('textbox', { name: '이름', exact: true }).press('Enter');
        await page.getByRole('textbox', { name: '설명' }).fill('로그 읽기');
        const added = page.locator('[data-agent="display-reader"]');
        if (width === 1440) {
          const node = page.locator('[data-agent="scout"]');
          await node.scrollIntoViewIfNeeded();
          const at = await node.boundingBox();
          expect(at).not.toBeNull();
          await page.mouse.move(at!.x + 20, at!.y + 20); await page.mouse.down();
          await page.mouse.move(at!.x + 50, at!.y + 39, { steps: 4 }); await page.mouse.up();
          const port = page.getByRole('button', { name: 'scout에서 위임 연결' });
          await port.dragTo(page.locator('[data-agent="worker"]'));
          await expect(page.locator('[data-edge="delegate"]')).toHaveCount(2);
          await page.getByRole('button', { name: 'code faux-coder' }).click();
          const grip = page.locator('.orchestration-grip').first();
          await grip.dragTo(page.locator('.orchestration-chain li').nth(1));
          await expect(page.locator('.orchestration-chain li').first()).toContainText('@session');
          if (captures) await page.screenshot({ path: join(captures, 'orchestration-fallback-order.png'), animations: 'disabled' });
        } else {
          expect(await page.locator('.orchestration').evaluate(el => el.scrollTop)).toBeGreaterThan(0);
          await added.focus(); await added.press('ArrowRight');
          expect(await page.locator('.orchestration').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
        }
        await page.getByRole('button', { name: '저장', exact: true }).click();
        await expect(page.getByText('저장됨')).toBeVisible();
        const persisted = await read();
        expect(persisted.agents.find(agent => agent.name === 'display-reader')?.description).toBe('로그 읽기');
        if (width === 1440) {
          expect(persisted.positions.agents.scout).toBeDefined();
          expect(persisted.agents.find(agent => agent.name === 'scout')?.canDelegateTo).toContain('worker');
        } else expect(persisted.positions.agents['display-reader']).toBeDefined();
        await page.getByRole('button', { name: '하네스 가져오기' }).click();
        const panel = page.getByRole('region', { name: '하네스 가져오기' });
        await expect(panel.getByRole('radio', { name: 'omp · 에이전트 2개' })).toBeChecked();
        await panel.getByRole('radio', { name: 'Codex · 에이전트 1개' }).check();
        await expect(panel.getByRole('checkbox', { name: '에이전트 codex-explorer' })).toBeVisible();
        await panel.getByRole('radio', { name: 'omp · 에이전트 2개' }).check();
        await panel.getByText('가져오기 확인 사항 (1)').click();
        await expect(panel).toContainText('retry.fallbackChains.legacy/*');
        await panel.getByRole('checkbox', { name: '실행 한도' }).uncheck();
        await panel.getByRole('checkbox', { name: '대체 모델 code' }).uncheck();
        await panel.getByRole('button', { name: '편집에 반영' }).click();
        await expect(panel).toBeHidden();
        await expect(page.locator('[data-agent="omp-auditor"]')).toBeVisible();
        expect((await read()).agents.find(agent => agent.name === 'omp-auditor')).toBeUndefined();
        await page.getByRole('button', { name: '저장', exact: true }).click();
        await expect(page.getByText('저장됨')).toBeVisible();
        const imported = await read();
        expect(imported.agents.find(agent => agent.name === 'omp-auditor')?.description).toBe('omp 검토');
        expect(imported.limits.maxDepth).toBe(3);
        // The unchecked chain keeps what the draft had before the import, including a reorder made above.
        expect(imported.fallbackChains.code).toEqual(persisted.fallbackChains.code);
        await page.getByRole('switch', { name: '위임 사용' }).uncheck();
        await page.getByRole('button', { name: '저장', exact: true }).click();
        await expect(page.getByText('저장됨')).toBeVisible();
        await page.reload();
        await expect(page.getByRole('switch', { name: '위임 사용' })).not.toBeChecked();
      } finally { await write(original); }
    });

    test('returns focus to the graph node when the selection detail closes or deletes it', async ({ page, request }) => {
      const { baseUrl } = readRunState();
      const endpoint = `${baseUrl}/api/orchestration/config`;
      const { token } = JSON.parse(readFileSync(join(process.env.GHOST_VISUAL_RUN_ROOT!, 'primary/host/host.json'), 'utf8')) as { token: string };
      const headers = { Authorization: `Bearer ${token}` };
      const original = (await (await request.get(endpoint, { headers })).json()).config as OrchestrationConfig;
      const seeded = structuredClone(original);
      seeded.enabled = true;
      seeded.agents = ['focus-scout', 'focus-worker'].map(name =>
        ({ name, description: '', modelRole: 'session', instructions: '', tools: ['read' as const], readOnly: true, canDelegateTo: [] }));
      try {
        expect((await request.put(endpoint, { data: seeded, headers })).ok()).toBe(true);
        await page.goto(`${baseUrl}/#/settings/orchestration`);
        const scout = page.locator('[data-agent="focus-scout"]');
        const worker = page.locator('[data-agent="focus-worker"]');
        const detail = page.getByRole('complementary', { name: '노드 설정' });
        await page.getByRole('radio', { name: '지도' }).click();
        await scout.click();
        await expect(detail.getByRole('heading', { name: 'focus-scout', exact: true })).toBeVisible();
        await expect(detail.getByText('에이전트', { exact: true })).toBeVisible();
        if (width === 390) {
          const graph = await page.locator('.orchestration-viewport').boundingBox();
          const panel = await page.locator('.orchestration-inspector-slot').boundingBox();
          const limits = await page.locator('.orchestration-limits').boundingBox();
          expect(panel!.y).toBeGreaterThan(graph!.y);
          expect(limits!.y).toBeLessThan(graph!.y);
        }
        await detail.getByRole('button', { name: '노드 설정 닫기' }).click();
        await expect(detail).toBeHidden();
        await expect(scout).toBeFocused();
        // Closing the detail frees the reserved right column instead of leaving it empty.
        const layoutWidth = await page.locator('.orchestration-layout').evaluate(el => el.clientWidth);
        const graphWidth = await page.locator('.orchestration-viewport').evaluate(el => el.clientWidth);
        expect(graphWidth).toBeGreaterThanOrEqual(layoutWidth - 2);
        await worker.click();
        await expect(detail.getByRole('heading', { name: 'focus-worker', exact: true })).toBeVisible();
        await detail.getByRole('button', { name: '에이전트 삭제' }).click();
        await expect(detail).toBeHidden();
        await expect(scout).toBeFocused();
      } finally { await request.put(endpoint, { data: original, headers }); }
    });

    test('edits from the readable roster and separates a draft from what is running', async ({ page, request }) => {
      const endpoint = `${readRunState().baseUrl}/api/orchestration/config`;
      const { token } = JSON.parse(readFileSync(join(process.env.GHOST_VISUAL_RUN_ROOT!, 'primary/host/host.json'), 'utf8')) as { token: string };
      const headers = { Authorization: `Bearer ${token}` };
      const read = async () => (await (await request.get(endpoint, { headers })).json()).config as OrchestrationConfig;
      const original = await read();
      const seeded = { ...original, enabled: true };
      try {
        expect((await request.put(endpoint, { data: seeded, headers })).ok()).toBe(true);
        await page.goto(`${readRunState().baseUrl}/#/settings`);
        await page.getByRole(width === 390 ? 'button' : 'tab', { name: '오케스트레이션', exact: true }).click();
        const list = page.getByRole('radio', { name: '목록' });
        if (width === 390) await expect(list).toBeChecked();
        else await list.click();
        const roster = page.getByRole('region', { name: '에이전트 목록' });
        const worker = roster.getByRole('button', { name: /^worker/ });
        await worker.click();
        const detail = page.getByRole('complementary', { name: '노드 설정' });
        await expect(detail.getByRole('heading', { name: 'worker', exact: true })).toBeVisible();
        if (width === 390) await expect(roster).toBeHidden();
        const description = detail.getByRole('textbox', { name: '설명' });
        await description.fill('검증할 변경 사항을 정리합니다.');
        await page.getByRole('switch', { name: '위임 사용' }).uncheck();
        await expect(page.getByText('현재 켜짐 · 저장하면 꺼짐')).toBeVisible();
        expect((await read()).enabled).toBe(true);
        await page.route('**/api/orchestration/config', route => route.request().method() === 'PUT' ? route.abort() : route.continue());
        const save = page.getByRole('button', { name: '저장', exact: true });
        await save.click();
        await expect(page.getByRole('alert')).toContainText('화면의 변경은 남아 있습니다.');
        await expect(description).toHaveValue('검증할 변경 사항을 정리합니다.');
        await page.unroute('**/api/orchestration/config');
        await save.click();
        await expect(page.getByText('저장됨')).toBeVisible();
        await expect(page.getByText('현재 꺼짐', { exact: true })).toBeVisible();
        expect((await read()).agents.find(agent => agent.name === 'worker')?.description).toBe('검증할 변경 사항을 정리합니다.');
        await detail.getByRole('button', { name: width === 390 ? '목록으로' : '노드 설정 닫기', exact: true }).click();
        await expect(worker).toBeFocused();
      } finally { await request.put(endpoint, { data: original, headers }); }
    });

    test('opens import from orchestration and keeps the import deep link', async ({ page }) => {
      const { baseUrl } = readRunState();
      const imported = { name: 'omp-auditor', description: 'omp 검토', modelRole: 'session', instructions: '', tools: ['read' as const], readOnly: true, canDelegateTo: [] };
      await page.route('**/api/orchestration/import', route => route.request().method() === 'GET'
        ? route.fulfill({ json: { sources: [{ source: 'omp', label: 'omp', available: true, agents: 2 }] } })
        : route.fulfill({ json: { config: {
            enabled: true, modelRoles: { session: { provider: null, model: null, thinking: null } }, fallbackChains: {},
            limits: { maxConcurrency: 4, maxDepth: 1 }, agents: [imported], positions: { agents: {}, roles: {} },
          }, unmappable: [], issues: [] } }));
      await page.goto(`${baseUrl}/#/settings`);
      const settingsRow = width === 390 ? 'button' : 'tab';
      await expect(page.getByRole(settingsRow, { name: '하네스 가져오기', exact: true })).toHaveCount(0);
      await page.getByRole(settingsRow, { name: '오케스트레이션', exact: true }).click();
      await page.getByRole('button', { name: '하네스 가져오기', exact: true }).click();
      const panel = page.getByRole('region', { name: '하네스 가져오기' });
      await expect(panel).toBeVisible();
      await expect(panel.getByRole('radio', { name: 'omp · 에이전트 2개' })).toBeChecked();
      await panel.getByRole('button', { name: '닫기' }).click();
      await expect(panel).toBeHidden();
      await page.goto(`${baseUrl}/#/settings/orchestration?import=1`);
      await expect(page).toHaveURL(/#\/settings\/orchestration$/);
      await expect(panel).toBeVisible();
      await panel.getByRole('button', { name: '닫기' }).click();
      await page.getByRole('link', { name: '설정으로', exact: true }).click();
      await expect(page).toHaveURL(/#\/settings$/);
      await page.goto(`${baseUrl}/#/coding/orchestration`);
      await expect(page.getByText('이 화면을 찾을 수 없습니다', { exact: true })).toBeVisible();
      await expect(page.getByRole('heading', { name: '오케스트레이션', exact: true })).toHaveCount(0);
    });
  });
}
