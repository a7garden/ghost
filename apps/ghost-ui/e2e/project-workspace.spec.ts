import { expect, test, type Page } from '@playwright/test';
import type { Command } from '@ghost/contract';
import { openScreen } from './visual';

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

async function nameNewTab(page: Page, name: string) {
  const strip = page.getByRole('group', { name: '대화 탭', exact: true });
  await strip.getByRole('button', { name: '새 탭', exact: true }).click();
  await expect(page.getByRole('button', { name: '대화 시작', exact: true })).toBeVisible();
  await strip.getByRole('button', { name: '새 대화 탭 메뉴', exact: true }).click();
  const menu = page.getByRole('dialog', { name: '새 대화 탭 메뉴', exact: true });
  await menu.getByRole('button', { name: '이름 바꾸기', exact: true }).click();
  await menu.getByRole('textbox', { name: '탭 이름' }).fill(name);
  await menu.getByRole('button', { name: '이름 바꾸기', exact: true }).click();
}

test('a project restores its own ordered tabs and nested conversation panels', async ({ page }, info) => {
  test.setTimeout(20_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  const state = await openScreen(page, { name: 'projects', route: seed => `/scopes/${seed.scopeId}`, waits: () => ['세 가지 요청'] }, 'light');
  const { scopeId } = await command<{ scopeId: string }>(page, { type: 'scope.create', name: '대화 배치 검증', paths: [] });
  const { scopeId: otherScopeId } = await command<{ scopeId: string }>(page, { type: 'scope.create', name: '다른 프로젝트', paths: [] });
  const seedName = '도우미 · 첫 대화';
  const firstName = '기록가 · 기록 검토';
  const secondName = '연구원 · 자료 비교';
  try {
    const { conversationId: primary } = await command<{ conversationId: string }>(page, { type: 'conversation.create', scopeId, ghostId: state.defaultGhostId, title: '첫 대화' });
    await command(page, { type: 'conversation.create', scopeId, ghostId: state.scribeGhostId, title: '기록 검토' });
    await command(page, { type: 'conversation.create', scopeId, ghostId: state.researchGhostId, title: '자료 비교' });
    await page.goto(`${state.baseUrl}/#/scopes/${scopeId}?conversation=${primary}`);
    const strip = page.getByRole('group', { name: '대화 탭', exact: true });
    const conversation = strip.getByRole('button', { name: '대화', exact: true });
    const review = strip.getByRole('button', { name: '검토', exact: true });
    const firstPath = `${state.baseUrl}/#/scopes/${scopeId}`;
    const secondPath = `${state.baseUrl}/#/scopes/${otherScopeId}`;

    await nameNewTab(page, '검토');
    await expect(review).toHaveAttribute('aria-current', 'page');
    await strip.getByRole('button', { name: '검토 탭 메뉴', exact: true }).click();
    await page.getByRole('button', { name: '왼쪽으로 이동', exact: true }).click();
    await expect(strip.getByRole('button', { name: /^(검토|대화)$/ })).toHaveText(['검토', '대화']);

    const firstPanel = page.getByRole('button', { name: /^패널 메뉴: 기록가 · 기록 검토/ });
    const otherPanel = page.getByRole('button', { name: /^패널 메뉴: 연구원 · 자료 비교/ });
    const firstMenu = page.getByRole('dialog', { name: /^패널 메뉴: 기록가 · 기록 검토/ });
    const otherMenu = page.getByRole('dialog', { name: /^패널 메뉴: 연구원 · 자료 비교/ });
    const openMenu = page.getByRole('dialog', { name: '패널 메뉴: 새 대화' });
    await page.getByRole('button', { name: '패널 메뉴: 새 대화' }).click();
    await openMenu.getByRole('button', { name: '대화 바꾸기', exact: true }).click();
    await openMenu.getByRole('button', { name: firstName, exact: true }).click();
    await firstPanel.click();
    await firstMenu.getByRole('button', { name: '오른쪽에 패널 열기', exact: true }).click();
    await firstMenu.getByRole('button', { name: secondName, exact: true }).click();
    await otherPanel.click();
    await otherMenu.getByRole('button', { name: '아래쪽에 패널 열기', exact: true }).click();
    await otherMenu.getByRole('button', { name: seedName, exact: true }).click();
    await expect(page.getByRole('button', { name: /^패널 메뉴:/ })).toHaveCount(3);
    await expect(page).toHaveURL(`${firstPath}?conversation=${primary}`);
    const width = page.getByRole('separator', { name: '패널 너비' });
    const height = page.getByRole('separator', { name: '패널 높이' });
    await expect(height).toBeVisible();
    const initial = (await width.boundingBox())!.x;
    const divider = (await width.boundingBox())!;
    await page.mouse.move(divider.x + divider.width / 2, divider.y + divider.height * 0.55);
    await page.mouse.down();
    await page.mouse.move(divider.x + divider.width / 2 + 100, divider.y + divider.height * 0.55, { steps: 5 });
    await page.mouse.up();
    await expect.poll(async () => (await width.boundingBox())!.x).toBeGreaterThan(initial + 50);
    await width.dblclick();
    await expect.poll(async () => Math.abs((await width.boundingBox())!.x - initial)).toBeLessThan(2);
    await page.screenshot({ path: info.outputPath('nested-project-panels.png'), animations: 'disabled' });

    await conversation.click();
    await expect(height).toBeHidden();
    await review.click();
    await expect(height).toBeVisible();
    const sidebar = page.getByRole('navigation', { name: '작업실' });
    await sidebar.getByRole('button', { name: '다른 프로젝트', exact: true }).click();
    await expect(page).toHaveURL(secondPath);
    await expect(conversation).toHaveAttribute('aria-current', 'page');
    await expect(review).toHaveCount(0);
    await sidebar.getByRole('button', { name: '대화 배치 검증', exact: true }).click();
    await expect(page).toHaveURL(firstPath);
    await page.reload();
    await expect(review).toHaveAttribute('aria-current', 'page');
    await expect(width).toBeVisible();
    await expect(height).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(width).toBeHidden();
    await expect(page.getByRole('button', { name: /^패널 메뉴:/ })).toHaveCount(1);
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(height).toBeVisible();

    const handle = (await otherPanel.boundingBox())!;
    const destination = (await conversation.boundingBox())!;
    await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
    await page.mouse.down();
    await page.mouse.move(destination.x + destination.width / 2, destination.y + destination.height / 2, { steps: 12 });
    await page.mouse.move(destination.x + destination.width / 2 + 1, destination.y + destination.height / 2);
    const preview = page.getByRole('region', { name: seedName, exact: true });
    await expect(preview).toBeVisible();
    const landing = (await preview.boundingBox())!;
    await page.mouse.move(landing.x + landing.width - 20, landing.y + landing.height / 2, { steps: 12 });
    await page.mouse.move(landing.x + landing.width - 21, landing.y + landing.height / 2);
    await page.mouse.up();
    await expect(conversation).toHaveAttribute('aria-current', 'page');
    await expect(otherPanel).toBeVisible();
    const tail = strip.locator('[data-workspace-tabs-tail]');
    await otherPanel.dragTo(tail);
    await expect(strip.getByRole('button', { name: secondName, exact: true })).toHaveAttribute('aria-current', 'page');
    await expect(otherPanel).toBeVisible();
  } finally {
    await command(page, { type: 'scope.delete', scopeId: otherScopeId });
    await command(page, { type: 'scope.delete', scopeId });
  }
});

test('a project tab opens in its own window and returns at the chosen slot', async ({ page }, info) => {
  test.setTimeout(20_000);
  const state = await openScreen(page, { name: 'projects', route: seed => `/scopes/${seed.scopeId}`, waits: () => ['세 가지 요청'] }, 'light');
  const { scopeId } = await command<{ scopeId: string }>(page, { type: 'scope.create', name: '분리 창 검증', paths: [] });
  try {
  const { conversationId: primary } = await command<{ conversationId: string }>(page, { type: 'conversation.create', scopeId, ghostId: state.defaultGhostId, title: '처음' });
  const { conversationId: secondary } = await command<{ conversationId: string }>(page, { type: 'conversation.create', scopeId, ghostId: state.scribeGhostId, title: '별도 기록' });
  await page.goto(`${state.baseUrl}/#/scopes/${scopeId}?conversation=${primary}`);
  const nav = page.getByRole('group', { name: '대화 탭', exact: true });
  const tab = (surface: Page, name: string) => surface.getByRole('group', { name: '대화 탭', exact: true }).getByRole('button', { name, exact: true });
  const divider = (surface: Page) => surface.getByRole('separator', { name: '패널 너비', exact: true });

  await nameNewTab(page, '별도 검토');
  const empty = page.getByRole('dialog', { name: '패널 메뉴: 새 대화' });
  await page.getByRole('button', { name: '패널 메뉴: 새 대화', exact: true }).click();
  await empty.getByRole('button', { name: '대화 바꾸기', exact: true }).click();
  await empty.getByRole('button', { name: '기록가 · 별도 기록', exact: true }).click();
  await page.getByRole('button', { name: '패널 메뉴: 기록가 · 별도 기록', exact: true }).click();
  const menu = page.getByRole('dialog', { name: /^패널 메뉴:/ });
  await menu.getByRole('button', { name: '오른쪽에 패널 열기', exact: true }).click();
  await menu.getByRole('button', { name: '도우미 · 처음', exact: true }).click();
  await divider(page).press('ArrowRight');
  const ratio = await divider(page).getAttribute('aria-valuenow');
  expect(Number(ratio)).toBeGreaterThan(50);

  async function detach(drag = false) {
    const opened = page.waitForEvent('popup');
    if (drag) {
      const source = (await tab(page, '별도 검토').boundingBox())!;
      const x = source.x + source.width / 2, y = source.y + source.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x, y + 15, { steps: 4 });
      const drop = page.getByRole('button', { name: '여기에 놓아 새 창으로 분리', exact: true });
      await expect(drop).toBeVisible();
      const target = (await drop.boundingBox())!;
      await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 8 });
      await page.mouse.move(target.x + target.width / 2 + 1, target.y + target.height / 2);
      await page.mouse.up();
    } else {
      await nav.getByRole('button', { name: '별도 검토 탭 메뉴', exact: true }).click();
      await page.getByRole('button', { name: '새 창으로 분리', exact: true }).click();
    }
    const window = await opened;
    await window.setViewportSize({ width: 1100, height: 768 });
    await expect(tab(window, '별도 검토')).toBeVisible();
    await expect(tab(page, '별도 검토')).toHaveCount(0);
    return window;
  }

  const child = await detach(true);
  await expect(child.getByRole('complementary', { name: '작업실 탐색' })).toHaveCount(0);
  await expect(divider(child)).toHaveAttribute('aria-valuenow', ratio!);
  await expect(child.getByRole('region', { name: '기록가와 대화', exact: true }).getByRole('link', { name: '분리 창 검증', exact: true }))
    .toHaveAttribute('href', `#/scopes/${scopeId}?conversation=${secondary}`);
  await child.screenshot({ path: info.outputPath('detached-project-tab.png'), animations: 'disabled' });
  // Each browser page owns its pointer. Transfer only the data its real dragstart produced.
  const transferred = await tab(child, '별도 검토').evaluate(button => {
    const data = new DataTransfer();
    button.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: data }));
    return data.getData('text/plain');
  });
  expect(transferred).not.toBe('');
  const returned = child.waitForEvent('close');
  await tab(page, '대화').evaluate((button, text) => {
    const data = new DataTransfer();
    data.setData('text/plain', text);
    const { left, width } = button.getBoundingClientRect();
    const event = { bubbles: true, cancelable: true, dataTransfer: data, clientX: left + width / 4 };
    button.dispatchEvent(new DragEvent('dragover', event));
    button.dispatchEvent(new DragEvent('drop', event));
  }, transferred);
  await returned;
  await expect(nav.getByRole('button', { name: /^(별도 검토|대화)$/ })).toHaveText(['별도 검토', '대화']);
  await expect(divider(page)).toHaveAttribute('aria-valuenow', ratio!);

  const again = await detach();
  await page.goto(`${state.baseUrl}/#/`);
  const closed = again.waitForEvent('close');
  await again.getByRole('button', { name: '별도 검토 탭 메뉴', exact: true }).click();
  await again.getByRole('button', { name: '원래 창으로 합치기', exact: true }).click();
  await closed;
  await expect(page).toHaveURL(`${state.baseUrl}/#/scopes/${scopeId}`);
  await expect(tab(page, '별도 검토')).toHaveAttribute('aria-current', 'page');
  await expect(divider(page)).toHaveAttribute('aria-valuenow', ratio!);

  await page.evaluate(() => { window.open = () => null; });
  await nav.getByRole('button', { name: '별도 검토 탭 메뉴', exact: true }).click();
  await page.getByRole('button', { name: '새 창으로 분리', exact: true }).click();
  await expect(page.getByRole('button', { name: /새 창을 열지 못했어요/ })).toHaveAttribute('title', /팝업이 차단됐습니다/);
  await expect(tab(page, '별도 검토')).toBeVisible();
  await expect(tab(page, '별도 검토')).toHaveAttribute('aria-current', 'page');
  await expect(divider(page)).toHaveAttribute('aria-valuenow', ratio!);
  } finally {
    await command(page, { type: 'scope.delete', scopeId });
  }
});

test('project and Ghost links reopen one durable thread without changing its project or leaking sibling records', async ({ page }) => {
  const state = await openScreen(page, { name: 'projects', route: seed => `/scopes/${seed.scopeId}`, waits: () => ['세 가지 요청'] }, 'light');
  const projectName = '대화 귀속 검증';
  const { scopeId } = await command<{ scopeId: string }>(page, { type: 'scope.create', name: projectName, paths: [] });
  const projectPath = `${state.baseUrl}/#/scopes/${scopeId}`;
  const ghostPath = `${state.baseUrl}/#/ghosts/${state.scribeGhostId}`;
  const start = page.getByRole('button', { name: '대화 시작', exact: true });
  const receiver = page.getByRole('combobox', { name: '대화할 Ghost', exact: true });
  const chat = page.getByRole('region', { name: '기록가와 대화', exact: true });
  const draft = chat.getByLabel('기록가에게 메시지', { exact: true });
  const currentId = () => new URLSearchParams(new URL(page.url()).hash.split('?')[1]).get('conversation');
  const creations: Command[] = [];
  let removed = false;
  page.on('request', request => {
    if (request.method() !== 'POST' || !request.url().endsWith('/api/commands')) return;
    const command = request.postDataJSON().command as Command;
    if (command.type === 'conversation.create') creations.push(command);
  });
  try {
    await page.goto(projectPath);
    await expect(receiver).toHaveValue(state.defaultGhostId);
    expect(creations).toHaveLength(0);
    await expect(chat).toHaveCount(0);
    await receiver.selectOption(state.scribeGhostId);
    await page.getByRole('textbox', { name: '대화 제목', exact: true }).fill('첫 번째 검토');
    await start.click();
    await expect(draft).toBeVisible();
    const first = currentId()!;
    expect(creations).toEqual([{ type: 'conversation.create', ghostId: state.scribeGhostId, scopeId, title: '첫 번째 검토' }]);
    await draft.fill('MEDIC-QUESTION 첫 번째 대화의 검토 조건');
    const sending = page.waitForRequest(request => request.method() === 'POST' && request.url().endsWith('/api/commands')
      && request.postDataJSON().command.type === 'message.send');
    await chat.getByRole('button', { name: '메시지 보내기', exact: true }).click();
    expect((await sending).postDataJSON().command).toEqual({ type: 'message.send', conversationId: first, text: 'MEDIC-QUESTION 첫 번째 대화의 검토 조건' });
    await expect(chat.getByText('어떤 항목부터 조사할까요?', { exact: true }).first()).toBeVisible();

    await command(page, { type: 'work.create', scopeId, originConversationId: first, ghostId: state.scribeGhostId,
      title: '첫 대화의 맡긴 일', brief: 'MEDIC-COMPLETE 작업의 출처를 확인합니다.' });
    await expect(chat.getByText('첫 대화의 맡긴 일', { exact: true }).first()).toBeVisible();
    await draft.fill('이 대화에서 이어 쓸 글');
    await page.getByRole('link', { name: 'Ghost에서 이 대화 열기' }).click();
    await expect(page).toHaveURL(`${ghostPath}?conversation=${first}`);
    await expect(draft).toHaveValue('이 대화에서 이어 쓸 글');
    await chat.locator('[aria-label="이 대화의 프로젝트"]').getByRole('link', { name: projectName, exact: true }).click();
    await expect(page).toHaveURL(`${projectPath}?conversation=${first}`);
    await expect(draft).toHaveValue('이 대화에서 이어 쓸 글');

    await page.goto(ghostPath);
    await expect(draft).toBeVisible();
    await expect(chat.getByText('MEDIC-QUESTION 첫 번째 대화의 검토 조건', { exact: true })).toBeHidden();
    await page.getByRole('button', { name: '대화 목록', exact: true }).click();
    const list = page.getByRole('dialog', { name: '대화 목록', exact: true });
    await list.getByRole('button', { name: /첫 번째 검토/ }).click();
    await expect(page).toHaveURL(`${ghostPath}?conversation=${first}`);
    await expect(draft).toHaveValue('이 대화에서 이어 쓸 글');
    await page.getByRole('button', { name: '대화 목록', exact: true }).click();
    await list.getByRole('button', { name: projectName, exact: true }).click();
    await expect(page).toHaveURL(`${projectPath}?ghost=${state.scribeGhostId}&newChat=1`);
    await expect(receiver).toHaveValue(state.scribeGhostId);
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
    await page.goto(`${projectPath}?conversation=${first}&ghost=${state.defaultGhostId}`);
    await expect(page.getByText('이 프로젝트에서 해당 대화를 찾을 수 없습니다.')).toBeVisible();
    await page.goto(`${state.baseUrl}/#/ghosts/${state.defaultGhostId}?conversation=${first}`);
    await expect(page.getByText('이 Ghost의 대화를 찾을 수 없습니다')).toBeVisible();

    await page.goto(`${projectPath}?conversation=${first}`);
    await page.reload();
    await expect(chat.getByText('MEDIC-QUESTION 첫 번째 대화의 검토 조건', { exact: true })).toBeVisible();
    await command(page, { type: 'scope.delete', scopeId });
    removed = true;
    await page.goto(`${ghostPath}?conversation=${first}`);
    await expect(chat.getByText('MEDIC-QUESTION 첫 번째 대화의 검토 조건', { exact: true })).toBeVisible();
    await expect(chat.getByText('삭제되었거나 열 수 없는 프로젝트의 대화입니다.')).toBeVisible();
    await expect(draft).toHaveCount(0);
  } finally {
    if (!removed) await command(page, { type: 'scope.delete', scopeId });
  }
});
