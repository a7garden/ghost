import { expect, test, type Page } from '@playwright/test';
import type { Command } from '@ghost/contract';
import { openScreen } from './visual';
import { projectMenu, projectTitle } from './project-title';

function command<T extends Record<string, unknown>>(page: Page, command: Command): Promise<T> {
  return page.evaluate(async command => {
    const response = await fetch('/api/commands', {
      method: 'POST', headers: { authorization: `Bearer ${window.__GHOST_TOKEN__}`, 'content-type': 'application/json' },
      body: JSON.stringify({ requestId: crypto.randomUUID(), command }),
    });
    const result = await response.json();
    if (!response.ok || !result.ok) throw new Error(`Project command failed: ${JSON.stringify(result.error)}`);
    return result.result as T;
  }, command);
}

function conversationList(page: Page) {
  return page.getByRole('dialog', { name: '대화 목록', exact: true });
}

async function openPaneMenu(page: Page, name: string | RegExp) {
  await page.getByRole('region', { name, exact: typeof name === 'string' }).click({ button: 'right', position: { x: 12, y: 12 } });
  return page.getByRole('menu', { name: '패널 메뉴', exact: true });
}

test('project panes split by context menu and keyboard, and restore per project', async ({ page }, info) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const state = await openScreen(page, { name: 'projects', route: seed => `/scopes/${seed.scopeId}?conversation=${seed.projectConversationId}`, waits: () => ['세 가지 요청'] }, 'light');
  const { scopeId } = await command<{ scopeId: string }>(page, { type: 'scope.create', name: '대화 배치 검증', paths: [] });
  const { scopeId: otherScopeId } = await command<{ scopeId: string }>(page, { type: 'scope.create', name: '다른 프로젝트', paths: [] });
  try {
    const { conversationId: primary } = await command<{ conversationId: string }>(page, { type: 'conversation.create', scopeId, ghostId: state.defaultGhostId, title: '첫 대화' });
    const { conversationId: secondary } = await command<{ conversationId: string }>(page, { type: 'conversation.create', scopeId, ghostId: state.scribeGhostId, title: '기록 검토' });
    const { conversationId: tertiary } = await command<{ conversationId: string }>(page, { type: 'conversation.create', scopeId, ghostId: state.researchGhostId, title: '자료 비교' });
    const path = `${state.baseUrl}/#/scopes/${scopeId}`;
    await page.goto(`${path}?conversation=${primary}`);
    const initialPane = '도우미 · 첫 대화';
    const first = page.getByRole('region', { name: /^도우미 · 첫 대화/ });
    const second = page.getByRole('region', { name: /^기록가 · 기록 검토/ });
    const third = page.getByRole('region', { name: /^연구원 · 자료 비교/ });
    const width = page.getByRole('separator', { name: '패널 너비' });
    const height = page.getByRole('separator', { name: '패널 높이' });

    const draft = first.getByRole('combobox', { name: '도우미에게 메시지' });
    await draft.fill('남겨 둔 초안');
    const menu = await openPaneMenu(page, initialPane);
    await menu.getByRole('menuitem', { name: /^오른쪽에 패널 열기/ }).click();
    const newPane = page.getByRole('region', { name: /^새 대화 · 패널 2/ });
    await expect(newPane.getByPlaceholder('새 에이전트에게 지시')).toBeVisible();
    await expect(newPane.getByRole('combobox', { name: '대화할 Ghost' })).toHaveCount(0);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page.getByRole('button', { name: '대화 목록', exact: true }).click();
    await conversationList(page).getByRole('button', { name: '기록가 · 기록 검토', exact: true }).click();
    await expect(width).toBeVisible();
    await expect(page).toHaveURL(`${path}?conversation=${secondary}`);
    await expect(first).toBeVisible();
    await expect(second).toBeVisible();
    await expect(draft).toHaveValue('남겨 둔 초안');
    await width.press('ArrowRight');
    await expect(width).toHaveAttribute('aria-valuenow', '53');

    await second.getByRole('combobox', { name: '기록가에게 메시지' }).press('ControlOrMeta+Alt+Shift+Backslash');
    await expect(height).toBeVisible();
    await page.getByRole('button', { name: '대화 목록', exact: true }).click();
    await conversationList(page).getByRole('button', { name: '연구원 · 자료 비교', exact: true }).click();
    await expect(height).toBeVisible();
    expect((await third.boundingBox())!.y).toBeGreaterThan((await second.boundingBox())!.y);
    await page.screenshot({ path: info.outputPath('nested-project-panels.png'), animations: 'disabled' });

    const sidebar = page.getByRole('navigation', { name: '작업실' });
    await sidebar.getByRole('button', { name: '다른 프로젝트', exact: true }).click();
    await expect(page.getByPlaceholder('새 에이전트에게 지시')).toBeVisible();
    await expect(width).toBeHidden();
    await page.goto(`${path}?conversation=${tertiary}`);
    await page.reload();
    await expect(width).toHaveAttribute('aria-valuenow', '53');
    await expect(height).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(third).toBeVisible();
    await expect(width).toBeHidden();
    const compact = await openPaneMenu(page, /^연구원 · 자료 비교/);
    await compact.getByRole('menuitem', { name: '전환: 도우미 · 첫 대화', exact: true }).click();
    await expect(first).toBeVisible();
    await expect(third).toBeHidden();
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(height).toBeVisible();
    const close = await openPaneMenu(page, /^연구원 · 자료 비교/);
    await close.getByRole('menuitem', { name: '패널 닫기', exact: true }).click();
    await expect(height).toBeHidden();
    await expect(width).toBeVisible();
    await page.getByRole('button', { name: '대화 목록', exact: true }).click();
    await conversationList(page).getByRole('button', { name: '연구원 · 자료 비교', exact: true }).click();
    await expect(third).toBeVisible();
    await expect(second).toBeHidden();
    await expect(width).toBeVisible();
  } finally {
    await command(page, { type: 'scope.delete', scopeId: otherScopeId });
    await command(page, { type: 'scope.delete', scopeId });
  }
});

test('a project pane layout detaches and returns without losing the split', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const state = await openScreen(page, { name: 'projects', route: seed => `/scopes/${seed.scopeId}?conversation=${seed.projectConversationId}`, waits: () => ['세 가지 요청'] }, 'light');
  const { scopeId } = await command<{ scopeId: string }>(page, { type: 'scope.create', name: '분리 창 검증', paths: [] });
  try {
    const { conversationId: primary } = await command<{ conversationId: string }>(page, { type: 'conversation.create', scopeId, ghostId: state.defaultGhostId, title: '처음' });
    await command(page, { type: 'conversation.create', scopeId, ghostId: state.scribeGhostId, title: '별도 기록' });
    const path = `${state.baseUrl}/#/scopes/${scopeId}`;
    await page.goto(`${path}?conversation=${primary}`);
    const menu = await openPaneMenu(page, '도우미 · 처음');
    await menu.getByRole('menuitem', { name: /^오른쪽에 패널 열기/ }).click();
    await page.getByRole('button', { name: '대화 목록', exact: true }).click();
    await conversationList(page).getByRole('button', { name: '기록가 · 별도 기록' }).click();
    const divider = (surface: Page) => surface.getByRole('separator', { name: '패널 너비' });
    await divider(page).press('ArrowRight');
    await expect(divider(page)).toHaveAttribute('aria-valuenow', '53');
    const detach = await openPaneMenu(page, /^기록가 · 별도 기록/);
    const opened = page.waitForEvent('popup');
    await detach.getByRole('menuitem', { name: '이 배치를 새 창으로 분리' }).click();
    const child = await opened;
    await child.setViewportSize({ width: 1100, height: 768 });
    await expect(divider(child)).toHaveAttribute('aria-valuenow', '53');
    await expect(page.getByText('이 배치는 다른 창에 있어요.')).toBeVisible();
    const back = await openPaneMenu(child, /^기록가 · 별도 기록/);
    const closed = child.waitForEvent('close');
    await back.getByRole('menuitem', { name: '원래 창으로 합치기' }).click();
    await closed;
    await expect(divider(page)).toHaveAttribute('aria-valuenow', '53');
    await page.evaluate(() => { window.open = () => null; });
    const blocked = await openPaneMenu(page, /^기록가 · 별도 기록/);
    await blocked.getByRole('menuitem', { name: '이 배치를 새 창으로 분리' }).click();
    await expect(page.getByRole('status').filter({ hasText: /팝업이 차단됐습니다/ })).toBeVisible();
    await expect(divider(page)).toHaveAttribute('aria-valuenow', '53');
  } finally {
    await command(page, { type: 'scope.delete', scopeId });
  }
});

test('project and Ghost links reopen one durable thread without changing its project or leaking sibling records', async ({ page }) => {
  const state = await openScreen(page, { name: 'projects', route: seed => `/scopes/${seed.scopeId}?conversation=${seed.projectConversationId}`, waits: () => ['세 가지 요청'] }, 'light');
  const projectName = '대화 귀속 검증';
  const { scopeId } = await command<{ scopeId: string }>(page, { type: 'scope.create', name: projectName, paths: [] });
  const projectPath = `${state.baseUrl}/#/scopes/${scopeId}`;
  const ghostPath = `${state.baseUrl}/#/`;
  const start = page.getByRole('button', { name: '대화 시작', exact: true });
  const receiver = page.getByRole('combobox', { name: '대화할 Ghost', exact: true });
  const chat = page.getByRole('region', { name: '도우미와 대화', exact: true });
  const draft = chat.getByLabel('도우미에게 메시지', { exact: true });
  const currentId = () => new URLSearchParams(new URL(page.url()).hash.split('?')[1]).get('conversation');
  const creations: Command[] = [];
  let workId: string | undefined;
  let first: string;
  page.on('request', request => {
    if (request.method() !== 'POST' || !request.url().endsWith('/api/commands')) return;
    const command = request.postDataJSON().command as Command;
    if (command.type === 'conversation.create') creations.push(command);
  });
  try {
    await page.goto(projectPath);
    await projectTitle(page).click();
    await projectMenu(page).getByRole('button', { name: '새 대화', exact: true }).click();
    await expect(page).toHaveURL(`${projectPath}?newChat=1`);
    await expect(receiver).toHaveCount(0);
    expect(creations).toHaveLength(0);
    await expect(chat).toHaveCount(0);
    await start.click();
    await expect(draft).toBeVisible();
    first = currentId()!;
    expect(creations).toEqual([{ type: 'conversation.create', scopeId }]);
    await draft.fill('MEDIC-QUESTION 첫 번째 대화의 검토 조건');
    const sending = page.waitForRequest(request => request.method() === 'POST' && request.url().endsWith('/api/commands')
      && request.postDataJSON().command.type === 'message.send');
    await chat.getByRole('button', { name: '메시지 보내기', exact: true }).click();
    expect((await sending).postDataJSON().command).toEqual({ type: 'message.send', conversationId: first, text: 'MEDIC-QUESTION 첫 번째 대화의 검토 조건' });
    await expect(chat.getByText('어떤 항목부터 조사할까요?', { exact: true }).first()).toBeVisible();
    // The answer remains in the project's reading column at desktop widths too.
    await page.setViewportSize({ width: 1800, height: 900 });
    const replyCard = chat.getByRole('article', { name: '어떤 항목부터 조사할까요?' });
    await expect(replyCard).toBeVisible();
    await expect.poll(async () => {
      const card = await replyCard.boundingBox();
      const composer = await draft.boundingBox();
      return Boolean(card && composer && card.y + card.height <= composer.y &&
        card.x <= composer.x && composer.x + composer.width <= card.x + card.width);
    }).toBe(true);
    await page.setViewportSize({ width: 1440, height: 900 });
    await projectTitle(page).click();
    await expect(projectMenu(page).getByRole('button', { name: '맡긴 일', exact: true })).toBeVisible();
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: '대화 목록', exact: true }).click();
    await conversationList(page).getByRole('button', { name: '새 대화', exact: true }).click();
    await expect(page.getByRole('button', { name: /어떤 항목부터 조사할까요/ })).toHaveCount(0);
    await page.getByRole('button', { name: '대화 목록', exact: true }).click();
    await conversationList(page).getByRole('region', { name: '프로젝트 대화' }).locator('button[data-choice]').click();
    await expect(chat.getByRole('button', { name: '속도 지표', exact: true })).toBeVisible();
    await expect(chat.getByText('어떤 항목부터 조사할까요?', { exact: true })).toHaveCount(1);

    ({ workId } = await command<{ workId: string }>(page, { type: 'work.create', scopeId, originConversationId: first,
      title: '첫 대화의 맡긴 일', brief: 'MEDIC-COMPLETE 작업의 출처를 확인합니다.' }));
    await expect(chat.getByText('첫 대화의 맡긴 일', { exact: true }).first()).toBeVisible();
    await draft.fill('이 대화에서 이어 쓸 글');
    await page.getByRole('button', { name: '대화 도구', exact: true }).click();
    await page.getByRole('link', { name: 'Ghost에서 이 대화 열기' }).click();
    await expect(page).toHaveURL(`${ghostPath}?conversation=${first}`);
    await expect(draft).toHaveValue('이 대화에서 이어 쓸 글');
    await chat.locator('[aria-label="이 대화의 프로젝트"]').getByRole('link', { name: projectName, exact: true }).click();
    await expect(page).toHaveURL(`${projectPath}?conversation=${first}`);
    await expect(draft).toHaveValue('이 대화에서 이어 쓸 글');

    await page.goto(ghostPath);
    await expect(draft).toBeVisible();
    await expect(chat.getByText('MEDIC-QUESTION 첫 번째 대화의 검토 조건', { exact: true })).toBeHidden();
    await page.getByRole('button', { name: '전체 대화 기록', exact: true }).click();
    await page.getByRole('list', { name: '대화 기록' }).locator(`a[href="#/?conversation=${first}"]`).click();
    await expect(page).toHaveURL(`${ghostPath}?conversation=${first}`);
    await expect(draft).toHaveValue('이 대화에서 이어 쓸 글');
    await page.getByRole('button', { name: '대화 목록', exact: true }).click();
    await conversationList(page).getByRole('button', { name: projectName, exact: true }).click();
    await expect(page).toHaveURL(`${projectPath}?newChat=1`);
    await expect(receiver).toHaveCount(0);
    expect(creations).toHaveLength(1);
    await start.click();
    await expect(draft).toBeVisible();
    const second = currentId()!;
    expect(second).not.toBe(first);
    expect(creations).toHaveLength(2);
    await expect(chat.getByText('어떤 항목부터 조사할까요?', { exact: true })).toBeHidden();
    await expect(chat.getByText('첫 대화의 맡긴 일', { exact: true })).toBeHidden();
    await page.goto(`${projectPath}?view=work`);
    await expect(page.locator('.project__page').getByText('첫 대화의 맡긴 일', { exact: true }).first()).toBeVisible();

    await page.goto(`${state.baseUrl}/#/scopes/${state.scopeId}?conversation=${first}`);
    await expect(page.getByText('이 프로젝트에서 해당 대화를 찾을 수 없습니다.')).toBeVisible();
    // An old actor URL must never expose another actor's thread. This fixture has just one live Ghost.
    await page.goto(`${state.baseUrl}/#/ghosts/missing-actor?conversation=${first}`);
    await expect(page.getByText('대화를 찾을 수 없습니다', { exact: true })).toBeVisible();
    await expect(chat).toHaveCount(0);

    await page.goto(`${projectPath}?conversation=${first}`);
    await page.reload();
    await expect(chat.getByText('MEDIC-QUESTION 첫 번째 대화의 검토 조건', { exact: true })).toBeVisible();
  } finally {
    // A pending review keeps the project live. Release it before testing the deleted transcript.
    if (workId) await command(page, { type: 'work.cancel', workId });
    await command(page, { type: 'scope.delete', scopeId });
  }
  await page.goto(`${ghostPath}?conversation=${first}`);
  await expect(chat.getByText('MEDIC-QUESTION 첫 번째 대화의 검토 조건', { exact: true })).toBeVisible();
  await expect(chat.getByText('삭제되었거나 열 수 없는 프로젝트의 대화입니다.')).toBeVisible();
  await expect(draft).toHaveCount(0);
});
