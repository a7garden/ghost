import { tmpdir } from 'node:os';
import { expect, test } from '@playwright/test';
import { openProjectView, projectTitle } from './project-title';
import type { Notification, State } from '@ghost/contract';
import { expectLatestOverlay, openScreen, screenshot, type Screen } from './visual';
import { mockBrowserLiveStream, mockIPhone, mockRichConversation, releaseBrowserFrame, showTranscriptElement } from './iphone-fixtures';
import { readRunState } from './run-state';
import { mockCodingSessions, sampleSession } from './coding-session-mock';
import { mockWorkbench } from './workbench-mock';

const screens: Screen[] = [
  { name: 'home', route: () => '/', waits: () => ['이번 주에는 세 가지 요청이 들어왔어요.'] },
  { name: 'main-chat', route: state => `/ghosts/${encodeURIComponent(state.defaultGhostId)}`, waits: () => [] },
  { name: 'inbox', route: () => '/inbox', waits: () => ['어떤 항목부터 조사할까요?'] },
  { name: 'work', route: () => '/work', waits: () => ['회의 메모 요약', '끝난 일'] },
  { name: 'workspace', route: () => '/workspace', waits: () => ['프로젝트'] },
  { name: 'settings', route: () => '/settings', waits: () => ['기기', '자동화'] },
  { name: 'devices', route: () => '/settings?tab=devices', waits: () => ['나의 iPhone', '확인 요청', '알림 허용'], prepare: mockIPhone },
];

test('a choice question appears once and its long explanation opens without choosing', async ({ page }) => {
  const question = '어떤 형식으로 받을까요?';
  const description = '브라우저에서 바로 읽을 수 있습니다.\n원본 편집 파일은 포함하지 않습니다.';
  await openScreen(page, {
    name: 'choice details', route: state => `/ghosts/${state.defaultGhostId}`, waits: () => [],
    prepare: page => mockRichConversation(page, { version: 'ghost-ui/1', title: question, blocks: [
      { type: 'choices', id: 'format', title: question, options: [
        { id: 'pdf', label: 'PDF로 받기', description }, { id: 'original', label: '원본 받기' },
      ] },
    ] }),
  }, 'light');
  const card = page.getByRole('group', { name: question, exact: true });
  await expect(card.getByRole('heading', { name: question, exact: true })).toHaveCount(1);
  const option = card.getByRole('radio', { name: 'PDF로 받기', exact: true });
  const detail = card.getByText('원본 편집 파일은 포함하지 않습니다.', { exact: false });
  await expect(option).toBeVisible();
  await expect(detail).toBeHidden();
  const toggle = card.locator('summary').filter({ hasText: '상세 설명' });
  await toggle.focus();
  await toggle.press('Enter');
  await expect(detail).toBeVisible();
  await expect(option).not.toBeChecked();
  await toggle.tap();
  await expect(detail).toBeHidden();
});

test('compact workspace menu aligns action labels with icons and shows the duty state', async ({ page }) => {
  await openScreen(page, { name: 'mobile chat', route: seed => `/ghosts/${seed.defaultGhostId}`, waits: () => [], prepare: mockIPhone }, 'light');
  await page.setViewportSize({ width: 320, height: 690 });
  await page.getByRole('button', { name: '더보기 메뉴', exact: true }).tap();
  const menu = page.getByRole('dialog', { name: '더보기 메뉴' });
  for (const label of ['근무 중', '모아보기', '명령 검색', '설정']) {
    const row = menu.getByRole('button', { name: label, exact: true });
    const text = row.getByText(label, { exact: true });
    await expect(text).toBeVisible();
    const [icon, title, button] = await Promise.all([row.locator('svg').boundingBox(), text.boundingBox(), row.boundingBox()]);
    expect(button!.height).toBeGreaterThanOrEqual(44);
    expect(icon!.x + icon!.width).toBeLessThan(title!.x);
    expect(Math.abs(icon!.y + icon!.height / 2 - title!.y - title!.height / 2)).toBeLessThan(2);
  }
  await menu.getByRole('button', { name: '명령 검색', exact: true }).tap();
  await expect(page.getByRole('combobox', { name: /맡긴 일, 확인 요청 검색/ })).toBeFocused();
});

test('keeps a handoff draft in its own chat and restores the mobile history search', async ({ page }) => {
  const state = await openScreen(page, { name: 'mobile conversations', route: () => '/', waits: () => [], prepare: mockIPhone }, 'light');
  const dock = page.getByRole('navigation', { name: '주요 화면' });
  const tab = dock.getByRole('button', { name: '대화', exact: true });
  const back = page.getByRole('navigation', { name: '위치' }).getByRole('button', { name: '뒤로', exact: true });
  await expect(page.getByLabel('도우미에게 메시지', { exact: true })).toBeVisible();
  await expect(tab).toHaveAttribute('aria-current', 'page');
  const workspace = dock.getByRole('button', { name: '모아보기', exact: true });
  const roster = page.getByRole('region', { name: '대화 기록', exact: true });
  await expect(page.getByText('어떤 항목부터 조사할까요?', { exact: false })).toHaveCount(0);
  await expect(page.getByText('이번 주에 들어온 요청을 정리해서 우선순위를 알려 줘.')).toBeVisible();
  await page.setViewportSize({ width: 320, height: 690 });
  const header = page.locator('.ghost-titlebar');
  await header.getByRole('button', { name: '도우미 프로필 열기' }).tap();
  await expect(page.getByRole('button', { name: '프로필 닫기' })).toBeVisible();
  await page.getByRole('button', { name: '프로필 닫기' }).tap();
  await header.getByRole('button', { name: /^스레드/ }).tap();
  await expect(page.getByRole('button', { name: '전체 활동' })).toBeVisible();
  await page.keyboard.press('Escape');
  const transcript = page.locator('.ghost-conversation__transcript');
  const bounds = (await header.boundingBox())!;
  expect((await transcript.boundingBox())!.y).toBeLessThanOrEqual(bounds.y + bounds.height + 1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  const tools = header.getByRole('button', { name: '더보기 메뉴', exact: true });
  await tools.tap();
  await page.getByRole('dialog', { name: '더보기 메뉴' }).getByRole('button', { name: '모아보기', exact: true }).tap();
  await expect(page).toHaveURL(`${state.baseUrl}/#/conversations`);
  await expect(workspace).toHaveAttribute('aria-current', 'page');
  const search = roster.getByRole('searchbox');
  await search.fill('방향 점 검');
  const research = roster.getByRole('link', { name: /방향 점검/ });
  await research.tap();
  await expect(page).toHaveURL(url => url.hash === `#/?conversation=${state.conversationB}`);
  await expect(page.getByRole('button', { name: /어떤 항목부터 조사할까요/ })).toBeVisible();
  await expect(page.getByText('이번 주에 들어온 요청을 정리해서 우선순위를 알려 줘.')).toHaveCount(0);
  await page.getByRole('button', { name: '일로 맡기기', exact: true }).tap();
  const draft = page.getByRole('combobox', { name: '도우미에게 일 맡기기' });
  const criteria = page.getByRole('textbox', { name: '완료 기준' });
  await draft.fill('출발 전 장보기');
  await criteria.fill('준비물과 금액');
  await back.tap();
  await expect(workspace).toHaveAttribute('aria-current', 'page');
  await expect(search).toHaveValue('방향 점 검');
  await expect(research).toBeFocused();
  expect(await page.evaluate(() => JSON.stringify(history.state))).not.toContain('방향 점 검');
  await tab.tap();
  await expect(page.getByText('이번 주에 들어온 요청을 정리해서 우선순위를 알려 줘.')).toBeVisible();
  await expect(draft).toHaveCount(0);
  await workspace.tap();
  await research.tap();
  await expect(draft).toHaveValue('출발 전 장보기');
  await expect(criteria).toHaveValue('준비물과 금액');

  const hitWidths = await dock.getByRole('button').evaluateAll(buttons => buttons.map(button => button.getBoundingClientRect().width));
  await expect(dock.getByRole('button', { name: /활동$/ })).toBeVisible();
  expect(hitWidths.every(width => width >= 44)).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});

test('activity, goals and mail highlight their own tabs and return focus to their entry', async ({ page }) => {
  const state = await openScreen(page, { name: 'mobile conversations', route: () => '/conversations', waits: () => ['비행 기록'] }, 'light');
  const dock = page.getByRole('navigation', { name: '주요 화면' });
  const roster = page.getByRole('navigation', { name: '모아보기 바로가기' });
  const back = page.getByRole('navigation', { name: '위치' }).getByRole('button', { name: '뒤로', exact: true });
  for (const [label, path] of [['활동', 'work'], ['목표', 'goals'], ['메일', 'mail']]) {
    const entry = roster.getByRole('link', { name: label, exact: true });
    await entry.tap();
    await expect(page).toHaveURL(`${state.baseUrl}/#/${path}`);
    await expect(dock.getByRole('button', { name: path === 'work' ? /활동$/ : /^모아보기$/ })).toHaveAttribute('aria-current', 'page');
    await back.tap();
    await expect(page).toHaveURL(`${state.baseUrl}/#/conversations`);
    await expect(entry).toBeFocused();
  }
});

test('opens an embedded coding session when the owner taps its native notification', async ({ page }) => {
  const id = `session:${sampleSession.id}:turn:1:waiting`;
  await openScreen(page, { name: 'coding session notification', route: () => '/', waits: () => [], prepare: async page => {
    await mockIPhone(page);
    const coding = await mockCodingSessions(page);
    await coding.patch({ repo: tmpdir(), cwd: tmpdir() });
    await mockWorkbench(page, coding.creates);
    await page.route('**/api/state', async route => {
      const response = await route.fetch();
      const state: State = await response.json();
      const seed = readRunState();
      const notification: Notification = {
        id, kind: 'message', ghostId: seed.defaultGhostId, conversationId: seed.conversationA, workId: null, decisionId: null,
        title: '코딩 세션에 입력이 필요합니다', body: sampleSession.title, createdAt: seed.fixedNow - 30_000, readAt: null,
      };
      await route.fulfill({ response, json: { ...state, notifications: [notification] } });
    });
    await page.route('**/api/commands', route => {
      const command = route.request().postDataJSON()?.command;
      if (command?.type !== 'notification.read') return route.fallback();
      return route.fulfill({ json: { ok: true, result: {} } });
    });
  } }, 'light');
  const read = page.waitForRequest(request => new URL(request.url()).pathname === '/api/commands' &&
    request.postDataJSON()?.command?.type === 'notification.read');
  await page.evaluate(notificationId => {
    window.dispatchEvent(new CustomEvent('ghost-shell', { detail: { type: 'notification.open', notificationId } }));
  }, id);
  expect((await read).postDataJSON().command.notificationIds).toEqual([id]);
  await expect(page).toHaveURL(url => url.hash === `#/coding/-?session=${sampleSession.id}`);
  await expect(page.getByRole('region', { name: `에이전트: ${sampleSession.title}`, exact: true })).toBeVisible();
});

test('opens decisions and completed Work from native notifications missing from the snapshot', async ({ page }) => {
  const seed = readRunState();
  let notices: Notification[] = [];
  await openScreen(page, { name: 'older notification taps', route: () => '/', waits: () => [], prepare: async page => {
    await mockIPhone(page);
    await page.route('**/api/state', async route => {
      const response = await route.fetch();
      const state: State = await response.json();
      notices = state.notifications;
      await route.fulfill({ response, json: { ...state, notifications: [] } });
    });
    await page.route('**/api/commands', route => route.request().postDataJSON()?.command?.type === 'notification.read'
      ? route.fulfill({ json: { ok: true, result: {} } }) : route.fallback());
  } }, 'light');
  const decision = notices.find(item => item.decisionId === seed.questionDecisionId)!;
  const done = notices.find(item => item.kind === 'work_done' && item.workId === seed.workDoneId)!;
  for (const [item, destination] of [[decision, `/inbox?decision=${seed.questionDecisionId}`], [done, `/work/${seed.workDoneId}`]] as const) {
    await page.evaluate(notificationId => {
      window.dispatchEvent(new CustomEvent('ghost-shell', { detail: { type: 'notification.open', notificationId } }));
    }, item.id);
    await expect(page).toHaveURL(url => url.hash === `#${destination}`);
  }
  await expect(page.getByRole('heading', { name: '주간 보고 초안', exact: true })).toBeVisible();
});

test('keeps direct coding outside project Work on iPhone and opens unscoped agents', async ({ page }) => {
  const coding = await mockCodingSessions(page);
  const { service } = await mockWorkbench(page, coding.creates);
  service.addAgent({ version: 0, sessionId: sampleSession.id, scopeId: null });
  const { scopeId } = await openScreen(page, { name: 'mobile project work', route: state => `/scopes/${state.scopeId}`, waits: () => ['비행 기록'] }, 'light');
  const dock = page.getByRole('navigation', { name: '주요 화면' });
  await expect(dock.getByRole('button', { name: '코딩', exact: true })).toHaveCount(0);
  await openProjectView(page, '맡긴 일');
  await expect(projectTitle(page)).toHaveAccessibleName('비행 기록 맡긴 일');
  await expect(page).toHaveURL(url => url.hash === `#/scopes/${scopeId}?view=work`);
  await expect(page.locator('.project__body').getByText(sampleSession.title, { exact: true })).toHaveCount(0);
  await expect(page.getByRole('link', { name: '에이전트에 지시' })).toHaveCount(0);
  const location = page.getByRole('navigation', { name: '위치' });
  await openProjectView(page, '대화');
  await expect(page).toHaveURL(url => url.hash.split('?')[0] === `#/scopes/${scopeId}`);
  await expect(projectTitle(page)).toHaveAccessibleName('비행 기록');
  await expect(page.getByPlaceholder('새 에이전트에게 지시')).toBeVisible();
  await location.getByRole('button', { name: '프로젝트', exact: true }).tap();
  await page.getByRole('link', { name: '프로젝트 없이 코딩' }).tap();
  const rail = page.getByRole('complementary', { name: '작업대 탐색' });
  await expect(page).toHaveURL(/#\/coding\/-$/);
  await expect(rail.getByTitle(sampleSession.title, { exact: true })).toBeVisible();
  await location.getByRole('button', { name: '뒤로', exact: true }).tap();
  await expect(page).toHaveURL(/#\/scopes$/);
  await expect(page.getByRole('link', { name: '프로젝트 없이 코딩' })).toBeInViewport({ ratio: 1 });
});

test('a bookmarked unscoped coding list can go up to Projects without history', async ({ page }) => {
  await openScreen(page, { name: 'unscoped coding bookmark', route: () => '/coding/-', waits: () => ['새 에이전트'] }, 'light');
  await page.getByRole('navigation', { name: '위치' }).getByRole('button', { name: '뒤로', exact: true }).tap();
  await expect(page).toHaveURL(/#\/scopes$/);
  await expect(page.getByRole('link', { name: '프로젝트 없이 코딩' })).toBeVisible();
});

test('keeps a first-turn draft when the keyboard takes over the empty screen', async ({ page }) => {
  await openScreen(page, { name: 'first Ghost message', route: state => `/?conversation=${state.emptyConversationId}`, waits: () => ['무엇부터 이야기할까요?'], prepare: mockIPhone }, 'light');
  const start = page.getByRole('heading', { name: '무엇부터 이야기할까요?' });
  const sample = page.getByRole('group', { name: '대화 시작 제안' }).getByRole('button').first();
  const text = await sample.innerText();
  await sample.tap();
  const draft = page.getByRole('combobox', { name: '도우미에게 메시지', exact: true });
  await expect(draft).toBeFocused();
  await expect(draft).toHaveValue(text);
  await page.evaluate(() => {
    Object.defineProperty(window.visualViewport!, 'height', { configurable: true, value: 460 });
    window.visualViewport!.dispatchEvent(new Event('resize'));
  });
  await expect(page.locator('html')).toHaveAttribute('data-keyboard', 'open');
  await expect(start).toBeHidden();
  await expect(draft).toHaveValue(text);
  const send = page.getByRole('button', { name: '메시지 보내기', exact: true });
  await expect(send).toBeInViewport({ ratio: 1 });
  expect((await send.boundingBox())!.y + (await send.boundingBox())!.height).toBeLessThanOrEqual(460);
});

test('keeps the long chat draft and its actions within the keyboard viewport', async ({ page }) => {
  await openScreen(page, { name: 'conversation', route: state => `/ghosts/${state.researchGhostId}?conversation=${state.conversationB}`, waits: () => [], prepare: mockIPhone }, 'light');
  const composer = page.locator('#message-input');
  const draft = '검토한 내용을 다시 읽습니다.\n'.repeat(30);
  await composer.fill(draft);
  await page.evaluate(() => {
    Object.defineProperty(window.visualViewport!, 'height', { configurable: true, value: 500 });
    window.visualViewport!.dispatchEvent(new Event('resize'));
  });
  await expect(page.locator('html')).toHaveAttribute('data-keyboard', 'open');
  const dock = page.locator('.ghost-conversation__dock');
  await dock.getByRole('button', { name: '더하기', exact: true }).tap();
  const menu = dock.getByRole('menu', { name: '더하기' });
  await expect(menu).toBeVisible();
  const bounds = (await menu.boundingBox())!;
  const title = (await page.locator('.ghost-titlebar').boundingBox())!;
  expect(bounds.y).toBeGreaterThanOrEqual(title.y + title.height);
  expect(bounds.y + bounds.height).toBeLessThanOrEqual(500);
  await page.keyboard.press('Escape');
  await dock.getByRole('button', { name: /확인 필요 1건/ }).tap();
  await expect(dock.locator('.decision')).toBeVisible();
  expect(await dock.getByRole('button', { name: '메시지 보내기', exact: true }).evaluate(button => button.getBoundingClientRect().bottom)).toBeLessThanOrEqual(500);
  await expect(composer).toHaveValue(draft);
});

test('keeps the Home composer and its send button above the touch keyboard', async ({ page }) => {
  await openScreen(page, { name: 'home with keyboard', route: () => '/', waits: () => ['이번 주에는 세 가지 요청이 들어왔어요.'], prepare: mockIPhone }, 'light');
  const input = page.getByRole('combobox', { name: '도우미에게 메시지' });
  const draft = '홈에 남겨 둔 메시지입니다.\n'.repeat(24);
  await input.fill(draft);
  const keyboardHeight = 440;
  await page.evaluate(height => {
    Object.defineProperty(window.visualViewport!, 'height', { configurable: true, value: height });
    window.visualViewport!.dispatchEvent(new Event('resize'));
  }, keyboardHeight);
  await expect(page.locator('html')).toHaveAttribute('data-keyboard', 'open');
  const dock = page.getByRole('navigation', { name: '주요 화면' });
  await expect(dock).toBeHidden();
  const send = page.getByRole('button', { name: '메시지 보내기' });
  await expect(send).toBeInViewport({ ratio: 1 });
  expect((await send.boundingBox())!.y + (await send.boundingBox())!.height).toBeLessThanOrEqual(keyboardHeight);
  await input.blur();
  await page.evaluate(() => {
    Object.defineProperty(window.visualViewport!, 'height', { configurable: true, value: 844 });
    window.visualViewport!.dispatchEvent(new Event('resize'));
  });
  await expect(dock).toBeVisible();
  await expect(input).toHaveValue(draft);
});

for (const theme of ['light', 'dark'] as const) {
  test.describe(theme, () => {
    test.use({ colorScheme: theme });
    test('bookmarked history distinguishes an actionable chat from a project conversation', async ({ page }) => {
      const state = await openScreen(page, { name: 'history', route: () => '/conversations', waits: () => ['비행 기록'], prepare: mockIPhone }, theme);
      const history = page.getByRole('list', { name: '대화 기록', exact: true });
      await expect(history.getByRole('link', { name: /방향 점검.*확인 필요/ })).toHaveAttribute('href', `#/?conversation=${state.conversationB}`);
      await expect(history.getByRole('link', { name: /^비행 기록 대화/ })).toHaveAttribute('href', `#/?conversation=${state.projectConversationId}`);
      await screenshot(page, `conversations-${theme}-iphone.png`);
      const search = page.getByRole('searchbox');
      await search.fill('비행기록');
      const project = history.getByRole('link', { name: /프로젝트에서 .* 열기/ });
      await expect(project).toHaveAttribute('href', `#/scopes/${state.scopeId}?conversation=${state.projectConversationId}`);
      await project.tap();
      await expect(projectTitle(page)).toBeVisible();
      await page.goBack();
      await expect(search).toHaveValue('비행기록');
      await expect(project).toBeFocused();
    });
    for (const screen of screens) test(screen.name, async ({ page }) => {
      await openScreen(page, screen, theme);
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
      const back = screen.name === 'devices' || screen.name === 'settings'
        ? page.getByRole('button', { name: '설정 목록으로' })
        : page.getByRole('navigation', { name: '위치' }).getByRole('button', { name: '뒤로', exact: true });
      if (screen.name === 'devices' || screen.name === 'work') {
        await expect(back).toBeEnabled();
        await expect(page.getByRole('button', { name: '‹ 설정', exact: true })).toHaveCount(0);
      } else await expect(back).toHaveCount(0);
      if (screen.name === 'settings') await expect(page.locator('.compact-settings-list h1')).toHaveCount(0);
      if (screen.name === 'work') {
        await expect(page.locator('.compact-dock__badge')).toHaveCount(0);
        await expect(page.getByRole('link', { name: '확인 요청 2건 작업 관련 1건 · 그 외 1건' })).toBeVisible();
        const assign = page.getByRole('button', { name: '일 맡기기', exact: true });
        await expect(assign).toBeVisible();
        const picker = page.getByRole('button', { name: /^활동 상태:/ });
        const sheet = page.getByRole('dialog', { name: '활동 상태' });
        await picker.tap();
        await expect(sheet.getByRole('button', { name: '전체 2' })).toHaveAttribute('aria-pressed', 'true');
        await sheet.getByRole('button', { name: '끝난 일 1' }).tap();
        await expect(picker).toHaveAccessibleName('활동 상태: 끝난 일');
        const search = page.getByRole('searchbox');
        await search.fill('주간보고');
        const report = page.getByRole('button', { name: /주간 보고 초안/ });
        await report.tap();
        await expect(page.getByRole('link', { name: '원래 대화' })).toHaveAttribute('href', '#/');
        await back.tap();
        await expect(report).toBeFocused();
        await expect(search).toHaveValue('주간보고');
        await expect(picker).toHaveAccessibleName('활동 상태: 끝난 일');
        await page.getByRole('button', { name: '검색어 지우기' }).tap();
        await picker.tap();
        await sheet.getByRole('button', { name: '전체 2' }).tap();
        await expect(page.locator('.work-board').getByText('회의 메모 요약', { exact: true })).toBeVisible();
        await expect(page.getByRole('link', { name: '성과와 비용', exact: true })).toBeVisible();
        await assign.tap();
        const dispatch = page.getByRole('form', { name: '일 맡기기', exact: true });
        await expect(dispatch.getByRole('combobox', { name: '맡길 Ghost', exact: true })).toHaveCount(0);
        await expect(page.getByRole('dialog', { name: '일 맡기기', exact: true })).toHaveCount(0);
        const dispatchBounds = (await dispatch.boundingBox())!;
        expect(dispatchBounds.x).toBeGreaterThanOrEqual(0);
        expect(dispatchBounds.x + dispatchBounds.width).toBeLessThanOrEqual(390);
        await screenshot(page, `work-dispatch-${theme}-iphone.png`);
        await dispatch.getByRole('button', { name: '취소', exact: true }).tap();
        await expect(dispatch).toHaveCount(0);
        await expect(assign).toBeFocused();
      }
      await screenshot(page, `${screen.name}-${theme}-iphone.png`);
      if (screen.name === 'settings') {
        await page.setViewportSize({ width: 320, height: 640 });
        await page.getByRole('searchbox', { name: '설정 찾기' }).fill('승인 규칙');
        await expect(page.locator('.settings-index-row')).toHaveCount(1);
        await page.getByRole('button', { name: '승인 규칙', exact: true }).tap();
        await expect(page.getByRole('heading', { level: 2, name: '승인', exact: true })).toBeVisible();
        await expect(page.getByRole('link', { name: '승인 규칙', exact: true })).toHaveAttribute('aria-current', 'page');
        await back.tap();
        const search = page.getByRole('searchbox', { name: '설정 찾기' });
        await expect(search).toHaveValue('승인 규칙');
        await expect(page.getByRole('button', { name: '승인 규칙', exact: true })).toBeFocused();
        await search.fill('Ghost');
        await page.getByRole('button', { name: 'Ghost', exact: true }).tap();
        const profile = page.getByRole('region', { name: 'Ghost 설정' });
        await expect(profile.getByRole('textbox', { name: '이름', exact: true })).toHaveValue('도우미');
        const memory = profile.getByRole('link', { name: /^기억/ });
        await memory.tap();
        await expect(page).toHaveURL(/\/settings\?tab=team&detail=memory$/);
        await expect(profile.getByRole('heading', { name: '기억', exact: true })).toBeVisible();
        await back.tap();
        await expect(page).toHaveURL(/\/settings\?tab=team$/);
        await expect(memory).toBeFocused();
      }
      if (screen.name === 'workspace') {
        await expect(page).toHaveURL(/#\/conversations$/);
        const roster = page.getByRole('region', { name: '대화 기록', exact: true });
        await roster.getByRole('link', { name: '메일', exact: true }).tap();
        await expect(page).toHaveURL(/#\/mail$/);
        await back.tap();
        await expect(roster).toBeVisible();
      }
      if (screen.name === 'devices') {
        await back.click();
        await expect(page.getByRole('navigation', { name: '위치' }).getByRole('button', { name: '뒤로', exact: true })).toHaveCount(0);
        await expect(page.locator('.compact-settings-list')).toBeVisible();
      }
    });
    test('per-Ghost alerts unfold on the device row', async ({ page }) => {
      await openScreen(page, screens.find(screen => screen.name === 'devices')!, theme);
      const disclosure = page.getByRole('button', { name: 'Ghost별 알림', exact: true });
      const roster = page.getByRole('region', { name: 'Ghost별 알림', exact: true });
      await expect(disclosure).toHaveAttribute('aria-expanded', 'false');
      await disclosure.tap();
      await expect(disclosure).toHaveAttribute('aria-expanded', 'true');
      await expect(roster).toBeVisible();
      await expect(page.getByRole('dialog')).toHaveCount(0);
      const row = (await disclosure.boundingBox())!;
      const bounds = (await roster.boundingBox())!;
      expect(bounds.y).toBeGreaterThanOrEqual(row.y + row.height - 1);
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(390);
      const search = roster.getByRole('textbox', { name: 'Ghost 검색' });
      await disclosure.press('Tab');
      await expect(search).toBeFocused();
      await search.fill('없는 Ghost');
      await expect(roster.getByText('검색 결과 없음')).toBeVisible();
      await search.fill('');
      await search.press('Enter');
      await expect(search).not.toBeFocused();
      const mutedRow = roster.getByRole('button', { name: '기록가', exact: true });
      const write = page.waitForRequest(request => request.url().endsWith('/api/commands') && request.postDataJSON()?.command?.type === 'device.alerts_update');
      await mutedRow.tap();
      expect((await write).postDataJSON().command.alerts.mutedGhostIds).toContain(readRunState().scribeGhostId);
      await expect(mutedRow).toHaveAttribute('aria-pressed', 'false');
      await expect(mutedRow.locator('.dot-avatar')).toHaveCSS('opacity', '0.4');
      await expect(mutedRow.locator('.lucide-bell-off')).toBeVisible();
      await expect(disclosure).toHaveAccessibleDescription('1 끔');
      await screenshot(page, `ghost-alerts-inline-${theme}-iphone.png`);
      await disclosure.tap();
      await expect(roster).not.toBeVisible();
      await expect(disclosure).toHaveAttribute('aria-expanded', 'false');
    });
    test('conversation and touch composer', async ({ page }) => {
      await openScreen(page, { name: 'conversation', route: state => `/ghosts/${state.researchGhostId}?conversation=${state.conversationB}`, waits: () => [], prepare: mockIPhone }, theme);
      await expect(page.getByRole('navigation', { name: '주요 화면' })).not.toBeVisible();
      const composer = page.locator('#message-input');
      await composer.fill('함께 확인할 내용');
      await composer.press('Enter');
      await expect(composer).toHaveValue('함께 확인할 내용\n');
      await expect(composer).toBeFocused();
      const decisionRow = page.getByRole('button', { name: /확인 필요 1건/ });
      const surface = page.locator('.ghost-conversation__dock .ghost-composer__surface');
      const decisionBounds = (await decisionRow.boundingBox())!;
      expect((await surface.boundingBox())!.y - decisionBounds.y - decisionBounds.height).toBeGreaterThanOrEqual(8);
      await screenshot(page, `composer-focused-${theme}-iphone.png`);
      await page.evaluate(() => {
        Object.defineProperty(window.visualViewport!, 'height', { configurable: true, value: 500 });
        window.visualViewport!.dispatchEvent(new Event('resize'));
      });
      await expect(page.locator('html')).toHaveAttribute('data-keyboard', 'open');
      const composerBounds = (await composer.boundingBox())!;
      expect(composerBounds.y + composerBounds.height).toBeLessThanOrEqual(500);
      await screenshot(page, `composer-keyboard-${theme}-iphone.png`);
      expect(await surface.evaluate(element => element.getBoundingClientRect().bottom)).toBeLessThanOrEqual(500);
      await page.evaluate(() => {
        Object.defineProperty(window.visualViewport!, 'height', { configurable: true, value: 844 });
        window.visualViewport!.dispatchEvent(new Event('resize'));
      });
      await page.getByRole('button', { name: '모델 ', exact: false }).click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await screenshot(page, `model-sheet-${theme}-iphone.png`);
    });
    test('rich conversation fits the phone without losing two-dimensional content', async ({ page }) => {
      await openScreen(page, { name: 'rich', route: state => `/ghosts/${state.defaultGhostId}`, waits: () => [], prepare: mockRichConversation }, theme);
      await expect(page.getByRole('heading', { name: '주간 조사', exact: true })).toBeAttached();
      const transcript = page.locator('.ghost-conversation__transcript');
      await transcript.dispatchEvent('touchmove');
      await transcript.evaluate(element => { element.scrollTop = 0; });
      const heading = page.getByRole('heading', { name: '주간 조사', exact: true });
      await expect(heading).toBeVisible();
      const agenda = (await page.getByRole('button', { name: '예약', exact: true }).boundingBox())!;
      expect((await heading.boundingBox())!.y).toBeGreaterThanOrEqual(agenda.y + agenda.height);
      const jump = page.getByRole('button', { name: '최신 메시지', exact: true });
      await expectLatestOverlay(transcript, jump);
      await screenshot(page, `rich-chart-${theme}-iphone.png`);
      const chart = page.locator('.ghost-ui-block').filter({ has: page.getByRole('heading', { name: '처리량', exact: false }) });
      await chart.getByRole('radio', { name: '데이터', exact: true }).click();
      await expect(chart.getByRole('cell', { name: '23', exact: true })).toBeVisible();
      await screenshot(page, `chart-data-${theme}-iphone.png`);
      await chart.getByRole('radio', { name: '차트', exact: true }).click();
      expect(await chart.locator('.ghost-ui-scroll').evaluate(element => element.scrollWidth > element.clientWidth)).toBe(true);
      for (const [name, title] of [['comparison', '접근 방식 비교'], ['choices', '다음 조사'], ['form', '조사 범위'], ['html', '보고서 미리보기'], ['markdown', '비교 메모']]) {
        await showTranscriptElement(page.getByRole('heading', { name: title, exact: true }));
        await screenshot(page, `rich-${name}-${theme}-iphone.png`);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
      expect(await transcript.evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
      const message = page.locator('.touch-context').filter({ has: page.locator('.message-body') });
      await expect(message.locator('.ghost-conversation-message__actions button')).toHaveCount(1);
      await message.getByRole('button', { name: '더 보기', exact: true }).click();
      await expect(page.getByRole('dialog').getByRole('button', { name: '메시지 복사', exact: true })).toBeVisible();
      await expect(page.getByRole('button', { name: '인용해서 답장' })).toBeVisible();
      await expect(page.getByRole('button', { name: '링크 복사' })).toBeVisible();
      await screenshot(page, `message-actions-${theme}-iphone.png`);
      await page.getByRole('dialog').getByRole('button', { name: '닫기', exact: true }).last().click();
      for (const [name, file] of [['image', '자료.svg'], ['markdown', '기록.md'], ['pdf', '자료.pdf']]) {
        await page.getByRole('button', { name: file, exact: false }).click();
        const sheet = page.getByRole('dialog');
        await expect(sheet.getByText('파일을 읽는 중…')).not.toBeVisible();
        if (name === 'image') await expect(sheet.getByRole('img', { name: file })).toBeVisible();
        if (name === 'markdown') await expect(sheet.getByRole('heading', { name: '조사 기록' })).toBeVisible();
        if (name === 'pdf') {
          const viewer = sheet.getByTitle(file, { exact: true });
          await expect(viewer).toBeVisible();
          // Chrome may paint an empty PDF viewer before its document pixels arrive.
          await expect.poll(async () => {
            const bytes = await viewer.screenshot({ scale: 'css' });
            return page.evaluate(async encoded => {
              const png = Uint8Array.from(atob(encoded), byte => byte.charCodeAt(0));
              const bitmap = await createImageBitmap(new Blob([png], { type: 'image/png' }));
              const context = new OffscreenCanvas(1, 1).getContext('2d')!;
              context.drawImage(bitmap, Math.floor(bitmap.width / 2), Math.floor(bitmap.height / 2), 1, 1, 0, 0, 1, 1);
              bitmap.close();
              return context.getImageData(0, 0, 1, 1).data.slice(0, 3).every(channel => channel >= 245);
            }, bytes.toString('base64'));
          }, { message: 'The white PDF page has painted' }).toBe(true);
        }
        await screenshot(page, `file-${name}-${theme}-iphone.png`);
        await sheet.getByRole('button', { name: '파일 닫기' }).click();
      }
      const comparison = page.locator('.ghost-ui-scroll[aria-label="접근 방식 비교"]');
      await comparison.scrollIntoViewIfNeeded();
      const row = comparison.locator('tbody th').first();
      const left = (await row.boundingBox())!.x;
      await comparison.evaluate(element => { element.scrollLeft = element.scrollWidth; });
      expect(Math.abs((await row.boundingBox())!.x - left)).toBeLessThanOrEqual(1);
      await screenshot(page, `comparison-scrolled-${theme}-iphone.png`);
      const htmlBlock = page.locator('.ghost-ui-block').filter({ has: page.getByRole('heading', { name: '보고서 미리보기', exact: true }) });
      await htmlBlock.getByRole('button', { name: '보고서 미리보기 전체 화면' }).click();
      const full = page.getByRole('dialog', { name: '보고서 미리보기', exact: true });
      await expect(full).toBeVisible();
      expect((await full.boundingBox())!.height).toBe(844);
      await expect(full.locator('iframe')).toHaveAttribute('sandbox', '');
      await expect(full.locator('iframe')).toHaveCSS('resize', 'none');
      await screenshot(page, `html-fullscreen-${theme}-iphone.png`);
      await full.getByRole('button', { name: '닫기', exact: true }).click();
    });
    test('interactive inputs send ordinary owner messages and retain editing state', async ({ page }) => {
      const state = await openScreen(page, { name: 'submit', route: () => '/', waits: () => [], prepare: mockRichConversation }, theme);
      await expect(page.locator('.home')).toBeVisible();
      const send = (command: Record<string, unknown>) => page.evaluate(async command => {
        const response = await fetch('/api/commands', { method: 'POST', headers: { authorization: `Bearer ${window.__GHOST_TOKEN__}`, 'content-type': 'application/json' },
          body: JSON.stringify({ requestId: crypto.randomUUID(), command }) });
        const body = await response.json();
        if (!response.ok || !body.ok) throw new Error(JSON.stringify(body));
        return body.result;
      }, command);
      const { ghostId } = await send({ type: 'ghost.create', name: '입력 확인', persona: '합성 UI 응답 검증용 Ghost입니다.',
        look: { avatarId: null, body: '#5b7fd4', face: 'bars', mark: 'halo' } });
      try {
        await page.goto(`${state.baseUrl}/#/ghosts/${ghostId}`);
        const choices = page.locator('.ghost-ui-block').filter({ has: page.getByRole('heading', { name: '다음 조사', exact: true }) });
        await choices.getByLabel('속도 지표', { exact: false }).check();
        const option = choices.locator('.ghost-ui-choice').first();
        expect((await option.boundingBox())!.height).toBeGreaterThanOrEqual(44);
        expect((await option.boundingBox())!.width).toBeGreaterThan(300);
        const posted = page.waitForRequest(request => request.url().endsWith('/api/commands') && request.postDataJSON()?.command?.type === 'message.send');
        await choices.getByRole('button', { name: '선택 보내기' }).click();
        expect((await posted).postDataJSON().command.text).toBe(['UI 응답 · 주간 조사', '다음 조사', '속도 지표', '주요 경로의 처리 시간을 살펴봅니다.'].join('\n'));
        await expect(choices.getByRole('status')).toHaveText('메시지로 보냈습니다.');
        await expect(page.locator('[data-role="user"]').getByText('UI 응답 · 주간 조사', { exact: false })).toBeVisible();
        await choices.scrollIntoViewIfNeeded();
        await screenshot(page, `choices-sent-${theme}-iphone.png`);
        await choices.getByRole('button', { name: '응답 수정' }).click();
        await expect(choices.getByLabel('속도 지표', { exact: false })).toBeChecked();
        await expect(choices.getByLabel('오류 패턴', { exact: true })).toBeEnabled();
        await screenshot(page, `choices-editing-${theme}-iphone.png`);
        const form = page.locator('.ghost-ui-block').filter({ has: page.getByRole('heading', { name: '조사 범위', exact: true }) });
        await form.getByRole('textbox', { name: '주제' }).fill('모바일 사용성');
        await expect(form.getByRole('spinbutton', { name: '자료 수' })).toHaveAttribute('inputmode', 'decimal');
        await form.getByRole('spinbutton', { name: '자료 수' }).fill('7');
        // WKWebView's layout viewport stays tall while the software keyboard reduces visualViewport.
        await page.evaluate(() => {
          Object.defineProperty(window.visualViewport!, 'height', { configurable: true, value: 500 });
          window.visualViewport!.dispatchEvent(new Event('resize'));
        });
        await expect(page.locator('html')).toHaveAttribute('data-keyboard', 'open');
        await showTranscriptElement(form.getByText('자료 수', { exact: true }));
        await form.getByRole('button', { name: '범위 보내기' }).scrollIntoViewIfNeeded();
        expect((await form.getByRole('button', { name: '범위 보내기' }).boundingBox())!.y + 44).toBeLessThanOrEqual(500);
        const numberBounds = (await form.getByRole('spinbutton', { name: '자료 수' }).boundingBox())!;
        const submitBounds = (await form.getByRole('button', { name: '범위 보내기' }).boundingBox())!;
        expect(numberBounds.y + numberBounds.height).toBeLessThanOrEqual(submitBounds.y);
        await screenshot(page, `form-keyboard-${theme}-iphone.png`);
        await form.getByRole('button', { name: '범위 보내기' }).click();
        await expect(form.getByRole('status')).toHaveText('메시지로 보냈습니다.');
        await expect(page.locator('[data-role="user"]').getByText('- 주제: "모바일 사용성"', { exact: false })).toBeVisible();
        await page.evaluate(() => {
          Object.defineProperty(window.visualViewport!, 'height', { configurable: true, value: 844 });
          window.visualViewport!.dispatchEvent(new Event('resize'));
        });
        await form.scrollIntoViewIfNeeded();
        await screenshot(page, `form-sent-${theme}-iphone.png`);
        await page.reload();
        await expect(form.getByRole('button', { name: '응답 수정' })).toBeAttached();
        await expect(form.getByRole('textbox', { name: '주제' })).toHaveValue('모바일 사용성');
      } finally {
        await send({ type: 'ghost.update', ghostId, state: 'retired' });
        await send({ type: 'ghost.delete', ghostId });
      }
    });
  });
}

test('live browser preserves the focused touch draft until matching viewport pixels decode and recovers after rejected input', async ({ page }) => {
  const { conversationA, defaultGhostId } = readRunState();
  const inputs: { type: string; width?: number; height?: number; text?: string }[] = [];
  let rejectNavigation = true;
  await openScreen(page, {
    name: 'live browser touch readiness', route: () => `/ghosts/${defaultGhostId}`, waits: () => [],
    prepare: async page => {
      await page.route('**/api/state', async route => {
        const response = await route.fetch();
        const state = await response.json();
        state.ghosts = state.ghosts.map((ghost: { id: string; tools: string[] }) => ghost.id === defaultGhostId
          ? { ...ghost, tools: [...ghost.tools, 'browser_snapshot'] } : ghost);
        await route.fulfill({ response, json: state });
      });
      await page.route('**/api/browser/sessions', route => route.fulfill({ json: { ok: true, sessions: [{
        conversationId: conversationA, ghostId: defaultGhostId, engine: 'chrome', headed: false, handoffDecisionId: null,
      }] } }));
      await page.route('**/api/browser/sessions/*/input', async route => {
        const input = route.request().postDataJSON();
        inputs.push(input);
        if (input.type === 'navigate' && rejectNavigation) {
          rejectNavigation = false;
          await route.fulfill({ status: 409, json: { error: { code: 'conflict', message: 'The browser runtime changed.' } } });
        } else await route.fulfill({ json: { ok: true } });
      });
      await mockBrowserLiveStream(page, conversationA);
    },
  }, 'light');
  await page.getByRole('button', { name: '작업 화면', exact: true }).tap();
  const live = page.locator('.browser-live');
  const screen = live.locator('.browser-live__screen');
  const field = live.getByRole('textbox', { name: '브라우저에 입력할 내용', exact: true });
  const send = live.getByRole('button', { name: '글자 보내기', exact: true });
  const toolbar = page.getByRole('complementary', { name: '작업 화면' }).locator('.browser-live__bar');
  const macWindow = toolbar.getByRole('button', { name: 'Mac 창으로 열기', exact: true });
  await expect.poll(() => page.evaluate(() => '__releaseBrowserFrame' in window)).toBe(true);
  const initial = await screen.evaluate(element => ({ width: element.clientWidth, height: element.clientHeight }));
  await releaseBrowserFrame(page, initial);
  await expect(send).toBeEnabled();
  await screen.locator('canvas').tap();
  await expect(field).toBeFocused();
  const draft = '계속 입력한 초안';
  await page.keyboard.insertText(draft);
  await expect(field).toBeFocused();

  // The app sizes its phone shell from visualViewport, just as an iPhone keyboard does.
  await page.evaluate(() => {
    Object.defineProperty(window.visualViewport!, 'height', { configurable: true, value: 500 });
    window.visualViewport!.dispatchEvent(new Event('resize'));
  });
  await expect.poll(() => inputs.some(input => input.type === 'viewport' && input.height !== initial.height)).toBe(true);
  const pending = inputs.findLast(input => input.type === 'viewport' && input.height !== initial.height)!;
  await expect(field).toBeEnabled();
  await expect(field).toBeFocused();
  await expect(field).toHaveValue(draft);
  await expect(send).toBeDisabled();
  await expect(live.getByRole('button', { name: 'Enter', exact: true })).toBeDisabled();
  await expect(macWindow).toBeEnabled();
  await field.press('Enter');
  await send.dispatchEvent('click');
  // Also exercise implicit form submission rather than relying only on disabled-button behavior.
  await live.locator('form').evaluate(form => (form as HTMLFormElement).requestSubmit());
  await expect(field).toHaveValue(draft);
  await expect(field).toBeFocused();
  expect(inputs.filter(input => input.type === 'text')).toEqual([]);

  await releaseBrowserFrame(page, { width: pending.width!, height: pending.height! });
  await expect(live.locator('.browser-live__placeholder')).toHaveCount(0);
  await expect(send).toBeEnabled();
  await expect(field).toBeFocused();
  await expect(field).toHaveValue(draft);
  expect(await live.locator('canvas').evaluate(canvas => {
    const pixels = canvas.getContext('2d')!;
    return { width: canvas.width, height: canvas.height,
      left: pixels.getImageData(1, 1, 1, 1).data[0],
      right: pixels.getImageData(canvas.width - 2, 1, 1, 1).data[0] };
  })).toMatchObject({ width: pending.width, height: pending.height, right: 255 });
  // A late promotion/input rejection revokes readiness even if this stream already painted.
  // No new damage is forthcoming: only a fresh subscription can recover the invalidated frame.
  await toolbar.getByRole('button', { name: '뒤로', exact: true }).dispatchEvent('click');
  await expect.poll(() => page.evaluate(() =>
    '__browserStreamCount' in window ? window.__browserStreamCount : 0)).toBe(2);
  await expect(field).toBeEnabled();
  await expect(field).toBeFocused();
  await expect(field).toHaveValue(draft);
  await expect(send).toBeDisabled();
  await expect(macWindow).toBeEnabled();
  await expect(live.locator('.browser-live__placeholder')).toBeVisible();
  expect(inputs.filter(input => input.type === 'navigate')).toHaveLength(1);
  expect(inputs.filter(input => input.type === 'text')).toEqual([]);
  const recovered = await screen.evaluate(element => ({
    width: Math.max(320, Math.min(2560, element.clientWidth)),
    height: Math.max(240, Math.min(1600, element.clientHeight)),
  }));
  await releaseBrowserFrame(page, recovered);
  await expect(live.locator('.browser-live__placeholder')).toHaveCount(0);
  await expect(send).toBeEnabled();
  await expect(field).toBeFocused();
  await expect(field).toHaveValue(draft);
  expect(inputs.filter(input => input.type === 'navigate')).toHaveLength(1);
  await send.tap();
  await expect.poll(() => inputs.filter(input => input.type === 'text')).toEqual([{ type: 'text', text: draft }]);
  await expect(field).toHaveValue('');
});
