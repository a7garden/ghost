import { expect, test, type Page } from '@playwright/test';
import { expectLatestOverlay, openScreen, screenshot, type Theme } from './visual';
import { mockConversationActivity, mockIPhone, mockMessageNotification, mockRichConversation, showTranscriptElement } from './iphone-fixtures';
import { mockShadeApi, mockStateDecisions, mockVaultApi, visualHandoffDecisionId, visualSecureDecisionId } from './mocks';
import type { Decision, MemoryView, ProviderQuota, State } from '@ghost/contract';
import { readRunState } from './run-state';

async function capture(page: Page, name: string, theme: Theme, device: string, maxDiffPixels?: number) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);
  await screenshot(page, `${name}-${theme}-${device}.png`, maxDiffPixels);
}

test('Ghost chat drafts a suggested next message without sending it', async ({ page }) => {
  const { conversationA } = readRunState();
  const suggestions = ['보고서 초안을 보여 주세요.', '우선순위를 다시 정리해 주세요.'];
  const messages: unknown[] = [];
  await page.route('**/api/commands', async route => {
    const request = route.request();
    const command = request.postDataJSON()?.command;
    if (command?.type !== 'message.send') return route.fallback();
    messages.push(command);
    await route.abort();
  });
  const requested = page.waitForRequest(request => new URL(request.url()).pathname === '/api/suggestions');
  await openScreen(page, { name: 'conversation', route: state => `/ghosts/${state.defaultGhostId}`, waits: () => ['맡긴 일에서 볼 수 있어요'], prepare: async page => {
    await page.route('**/api/suggestions?*', route => route.fulfill({ json: {
      suggestions: new URL(route.request().url()).searchParams.get('conversation') === conversationA ? suggestions : [],
    } }));
  } }, 'light');
  expect(new URL((await requested).url()).searchParams.get('conversation')).toBe(conversationA);
  const list = page.getByRole('list', { name: '다음 메시지 제안', exact: true });
  await expect(list.locator('[data-active]')).toHaveText(suggestions[0]!);
  const field = page.getByRole('combobox', { name: '도우미에게 메시지', exact: true });
  await expect(field).toHaveValue('');
  const more = page.getByRole('button', { name: '다른 제안', exact: true });
  await expect(more).toHaveText('1/2');
  await field.press('ArrowDown');
  await expect(list.locator('[data-active]')).toHaveText(suggestions[1]!);
  await expect(more).toHaveText('2/2');
  await more.click();
  await expect(list.locator('[data-active]')).toHaveText(suggestions[0]!);
  await field.press('ArrowDown');
  await field.press('Tab');
  await expect(field).toHaveValue(suggestions[1]!);
  await expect(field).toBeFocused();
  await expect(list).toHaveCount(0);
  expect(messages).toEqual([]);
});

test('an empty conversation previews the exact draft without sending it', async ({ page }) => {
  const sends: string[] = [];
  await page.route('**/api/commands', async route => {
    const command = route.request().postDataJSON()?.command;
    if (command?.type !== 'message.send') return route.fallback();
    sends.push(command.text);
    await route.abort();
  });
  await openScreen(page, { name: 'first conversation', route: state => `/?conversation=${state.emptyConversationId}`, waits: () => ['무엇부터 이야기할까요?'] }, 'light');
  const brief = page.getByRole('navigation', { name: '최근 소식과 요청' });
  await expect(brief.getByRole('link', { name: '확인 요청 2건' })).toHaveAttribute('href', '#/inbox');
  const row = page.getByRole('group', { name: '대화 시작 제안' }).getByRole('button').first();
  const prompt = await row.innerText();
  await row.click();
  await expect(brief).toHaveCount(0);
  const draft = page.getByRole('combobox', { name: '도우미에게 메시지', exact: true });
  await expect(draft).toBeFocused();
  await expect(draft).toHaveValue(prompt);
  await expect(row).toBeDisabled();
  await draft.fill('작성 중인 내 메시지');
  await expect(row).toBeDisabled();
  await draft.clear();
  await expect(row).toBeEnabled();
  expect(sends).toEqual([]);
});

test('model settings expose the next-message switch and model', async ({ page }) => {
  await openScreen(page, { name: 'models', route: () => '/settings?tab=models', waits: () => [], prepare: page =>
    page.route('**/api/providers/quota*', route => route.fulfill({ json: [] })) }, 'light');
  const models = page.getByRole('region', { name: '모델 설정', exact: true });
  await expect(models.getByRole('heading').first()).toHaveText('모델 경로');
  const enabled = page.getByRole('switch', { name: '다음 메시지 제안', exact: true });
  const model = page.getByRole('combobox', { name: '제안 모델', exact: true });
  await expect(enabled).toBeChecked();
  await expect(model).toBeEnabled();
  try {
    const saved = page.waitForResponse(response => response.url().endsWith('/api/commands') &&
      response.request().postDataJSON()?.command?.type === 'settings.update');
    await enabled.click();
    const response = await saved;
    expect(response.ok()).toBe(true);
    expect(response.request().postDataJSON().command).toEqual({ type: 'settings.update', nextMessageSuggestions: false });
    await expect(enabled).not.toBeChecked();
    await expect(model).toHaveCount(0);
  } finally {
    if (!await enabled.isChecked()) await enabled.click();
    await expect(enabled).toBeChecked();
    await expect(model).toBeEnabled();
  }
});

test('activity search preserves composition and resets empty status intersections', async ({ page }, info) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openScreen(page, { name: 'activity filters', route: () => '/work', waits: () => ['회의 메모 요약'] }, 'dark');
  const search = page.getByRole('searchbox');
  if (info.project.name === 'iphone') {
    await page.setViewportSize({ width: 320, height: 690 });
    const trigger = page.getByRole('button', { name: '활동 상태: 전체' });
    await trigger.tap();
    await page.keyboard.press('Escape');
    await expect(trigger).toBeFocused();
    await trigger.tap();
  }
  await page.getByRole('button', { name: '내 응답 대기 1', exact: true }).click();
  await search.fill('주간보고');
  await expect(page.getByText('검색어와 일치하는 일이 없습니다.')).toBeVisible();
  await search.dispatchEvent('keydown', { key: 'Escape', isComposing: true });
  await expect(search).toHaveValue('주간보고');
  await page.getByRole('button', { name: '전체 보기', exact: true }).click();
  await expect(search).toBeFocused();
  await expect(search).toHaveValue('');
  await expect(page.getByText('회의 메모 요약', { exact: true })).toBeVisible();
  await expect(page.getByText('주간 보고 초안', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('settings rail search narrows tabs without leaving the open section', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'the search field rides the wide settings rail');
  await openScreen(page, { name: 'rail-search', route: () => '/settings?tab=team', waits: () => [] }, 'light');
  const search = page.getByRole('searchbox', { name: '설정 찾기' });
  await search.fill('모델');
  await expect(page.getByRole('tab', { name: '모델', exact: true })).toBeVisible();
  await expect(page.getByRole('tab', { name: '모델 조합', exact: true })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Ghost', exact: true })).toBeHidden();
  // Typing never moves the selection: the open Ghost page stays on screen.
  await expect(page.getByRole('region', { name: 'Ghost 설정' })).toBeVisible();
  await expect(page.getByRole('textbox', { name: '이름', exact: true })).toHaveValue('도우미');
  await search.press('Escape');
  await expect(page.getByRole('tab', { name: 'Ghost', exact: true })).toBeVisible();
  await search.press('Escape');
  await expect(page.getByRole('tab', { name: 'Ghost', exact: true })).toBeFocused();
  // Search reaches nested pages; clearing it restores the selected parent row.
  await search.fill('규칙');
  await page.getByRole('tab', { name: '승인 규칙', exact: true }).click();
  await expect(page).toHaveURL(/\/settings\?tab=rules$/);
  await search.fill('');
  await expect(page.getByRole('tab', { name: '승인', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('tab', { name: '승인 규칙', exact: true })).toHaveCount(0);
  await expect(page.getByRole('link', { name: '승인 규칙', exact: true })).toHaveAttribute('aria-current', 'page');
  await search.fill('MCP');
  await expect(page.getByRole('tab', { name: '외부 도구 서버', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '검색어 지우기' }).click();
  await expect(search).toBeFocused();
  await expect(search).toHaveValue('');
});

test('settings group automation, approvals and model combinations without losing deep links', async ({ page }, info) => {
  const { baseUrl } = readRunState();
  await page.goto(`${baseUrl}/#/settings`);
  const directory = page.getByRole(info.project.name === 'iphone' ? 'region' : 'navigation', { name: '설정 항목', exact: true });
  const row = info.project.name === 'iphone' ? 'button' : 'tab';
  const automation = directory.getByRole(row, { name: '자동화', exact: true });
  await expect(automation).toBeVisible();
  for (const name of ['근무 시간', '대화 예약', '승인 규칙', '모델 조합', '음성', '연결 상태', '성과와 비용', '하네스 가져오기']) {
    await expect(directory.getByRole(row, { name, exact: true })).toHaveCount(0);
  }
  await automation.click();
  const parts = page.getByRole('navigation', { name: '자동화 세부 설정' });
  await expect(parts.getByRole('link', { name: '자동 활동', exact: true })).toHaveAttribute('aria-current', 'page');
  await parts.getByRole('link', { name: '대화 예약', exact: true }).click();
  await expect(page.getByRole('button', { name: '예약 추가', exact: true })).toBeVisible();
  await parts.getByRole('link', { name: '근무 시간', exact: true }).click();
  await expect(page.getByRole('switch', { name: '시간표 사용' })).toBeVisible();
  await expect(page.getByRole('button', { name: '퇴근하기', exact: true })).toHaveCount(0);
  await parts.getByRole('link', { name: '대화 예약', exact: true }).click();
  await expect(parts.getByRole('link', { name: '대화 예약', exact: true })).toHaveAttribute('aria-current', 'page');
  await page.goto(`${baseUrl}/#/settings?tab=appearance`);
  await expect(page.getByRole('radiogroup', { name: '테마' })).toBeVisible();
  await expect(page.getByRole('combobox', { name: '받아 볼 언어' })).toBeVisible();
  const voice = page.getByRole('navigation', { name: '일반 세부 설정' }).getByRole('link', { name: '음성', exact: true });
  await voice.click();
  await expect(page).toHaveURL(/tab=voice$/);
  await expect(voice).toHaveAttribute('aria-current', 'page');
  await page.goto(`${baseUrl}/#/settings?tab=approvals`);
  await expect(page.getByRole('combobox', { name: '받아 볼 언어' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: '승인 규칙', exact: true })).toBeVisible();
  await page.goto(`${baseUrl}/#/settings?tab=slots`);
  await expect(page.getByRole('link', { name: '모델 조합', exact: true })).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('button', { name: '조합 추가' })).toBeVisible();
});

test('moves global metrics to Work and keeps the former settings link', async ({ page }) => {
  const { baseUrl } = readRunState();
  await page.goto(`${baseUrl}/#/work`);
  await page.getByRole('link', { name: '성과와 비용', exact: true }).click();
  await expect(page).toHaveURL(/#\/work\?view=metrics$/);
  await expect(page.getByRole('region', { name: '성과와 비용', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '뒤로', exact: true }).click();
  await expect(page.getByRole('link', { name: '성과와 비용', exact: true })).toBeVisible();
  await page.goto(`${baseUrl}/#/settings?tab=metrics`);
  await expect(page).toHaveURL(/#\/work\?view=metrics$/);
});

test('connection diagnostics can open without a cached Host state', async ({ page }) => {
  const { baseUrl } = readRunState();
  await page.route('**/api/state', route => route.abort());
  await page.goto(`${baseUrl}/#/work`);
  const diagnostics = page.getByRole('link', { name: '연결 상태', exact: true });
  await diagnostics.click();
  await expect(page.getByRole('region', { name: '연결 상태', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '다시 연결', exact: true })).toHaveCount(1);
  await page.unroute('**/api/state');
  await page.getByRole('button', { name: '다시 연결', exact: true }).click();
  await expect(page.getByRole('region', { name: '연결 상태', exact: true }).getByText('연결됨', { exact: true })).toBeVisible();
});

test('model settings lead to provider setup when no model can be selected', async ({ page }) => {
  await openScreen(page, { name: 'unconfigured models', route: () => '/settings?tab=models', waits: () => [], prepare: page =>
    page.route('**/api/state', async route => {
      const response = await route.fetch();
      const state: State = await response.json();
      await route.fulfill({ response, json: { ...state, settings: { ...state.settings, providers: [], defaultModel: null } } });
    }) }, 'light');
  const models = page.getByRole('region', { name: '모델 설정', exact: true });
  await models.getByRole('link', { name: '제공자 설정', exact: true }).click();
  const providers = page.getByRole('region', { name: '제공자 설정', exact: true });
  await providers.getByRole('button', { name: '제공자 추가', exact: true }).click();
  await expect(providers.getByRole('textbox', { name: '제공자 검색' })).toBeVisible();
});

test('the roster shows the lone main Ghost unbadged with Ghost 추가 beside it', async ({ page }, info) => {
  await openScreen(page, { name: 'single Ghost roster', route: () => info.project.name === 'iphone' ? '/workspace' : '/', waits: () => ['비행 기록'], prepare: async page => {
    await page.route('**/api/state', async route => {
      const response = await route.fetch();
      const state: State = await response.json();
      await route.fulfill({ response, json: { ...state, ghosts: state.ghosts.filter(ghost => ghost.isDefault) } });
    });
  } }, 'light');
  const phone = info.project.name === 'iphone';
  const roster = phone ? page.getByRole('region', { name: '대화', exact: true })
    : page.getByRole('navigation', { name: '작업실', exact: true }).filter({ visible: true });
  const main = roster.locator(phone ? 'button.roster-row' : '.presence-row__main').filter({ hasText: '도우미' });
  await expect(main).toBeVisible();
  await expect(main.locator('.presence-row__main-mark')).toHaveCount(0);
  const height = (await main.boundingBox())!.height;
  expect(height).toBeGreaterThanOrEqual(phone ? 44 : 32);
  expect(height).toBeLessThan(phone ? 56 : 44);
  await expect(roster.getByRole(phone ? 'link' : 'button', { name: 'Ghost 추가', exact: true })).toBeVisible();
  await page.screenshot({ path: info.outputPath('single-main-sidebar.png'), animations: 'disabled', caret: 'hide' });
  if (info.project.name === 'desktop') {
    await main.click({ button: 'right' });
    const menu = page.getByRole('menu', { name: '도우미 메뉴', exact: true });
    await expect(menu.getByRole('menuitem', { name: '대화 열기', exact: true })).toBeVisible();
    await expect(menu.getByRole('menuitem', { name: '맡긴 일', exact: true })).toBeVisible();
  }
});

test('sidebar actions reveal by location and focus without shifting the project row', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'the sidebar is desktop-only');
  const state = await openScreen(page, { name: 'sidebar actions', route: () => '/', waits: () => ['비행 기록'] }, 'light');
  const sidebar = page.locator('.shell-sidebar .ghost-sidebar');
  const project = sidebar.locator('.sidebar-project').filter({ hasText: '비행 기록' });
  const add = sidebar.getByRole('button', { name: '새 프로젝트', exact: true });
  const more = sidebar.getByRole('button', { name: '비행 기록 메뉴', exact: true });
  const box = await project.boundingBox();
  await expect(add).toHaveCSS('opacity', '0');
  await expect(more).toHaveCSS('opacity', '0');
  await sidebar.getByRole('link', { name: '프로젝트', exact: true }).hover();
  await expect(add).toHaveCSS('opacity', '1');
  await expect(more).toHaveCSS('opacity', '0');
  await project.hover();
  await expect(more).toHaveCSS('opacity', '1');
  expect(await project.boundingBox()).toEqual(box);
  await more.click();
  await expect(page.getByRole('menu', { name: '비행 기록 메뉴' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(more).toBeFocused();
  await page.mouse.move(600, 240);
  await expect(more).toHaveCSS('opacity', '1');
  await page.keyboard.press('Shift+Tab');
  await expect(project).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(add).toBeFocused();
  await expect(add).toHaveCSS('opacity', '1');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(`${state.baseUrl}/#/scopes?new=1`);
});

for (const theme of ['light', 'dark'] as const) test(`project status stays aligned at rest (${theme})`, async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'the sidebar is desktop-only');
  const longName = '비행 기록 — 드론 운영 계획 및 측정 검토 프로젝트';
  const state = await openScreen(page, { name: 'project status', route: () => '/', waits: () => [longName], prepare: async page => {
    await page.route('**/api/state', async route => {
      const response = await route.fetch();
      const state: State = await response.json();
      const scopeId = state.scopes[0].id;
      await route.fulfill({ response, json: { ...state,
        scopes: [{ ...state.scopes[0], name: longName, state: 'paused' }],
        works: state.works.map(work => ({ ...work, scopeId })),
      } });
    });
  } }, theme);
  const sidebar = page.locator('.shell-sidebar .ghost-sidebar');
  const project = sidebar.locator('.sidebar-project').filter({ hasText: longName });
  const pending = project.locator('.sidebar-count[data-tone="amber"]');
  const inbox = sidebar.getByRole('button', { name: /확인 요청/ }).locator('.sidebar-count');
  await expect(project.getByText('일시 중지')).toBeVisible();
  await expect(pending).toHaveText('확인 필요 1');
  await expect(project.locator('.sidebar-count:not([data-tone])')).toHaveText('맡긴 일 진행 중 1');
  await expect(sidebar.getByRole('button', { name: `${longName} 메뉴` })).toHaveCSS('opacity', '0');
  const [row, label, badge, globalBadge] = await Promise.all([project.boundingBox(), project.getByText(longName).boundingBox(), pending.boundingBox(), inbox.boundingBox()]);
  expect(label!.x + label!.width).toBeLessThan(badge!.x);
  // Only project rows carry a separate menu column.
  expect(globalBadge!.x + globalBadge!.width - badge!.x - badge!.width).toBe(28);
  expect(badge!.y + badge!.height / 2).toBeCloseTo(row!.y + row!.height / 2, 1);
  await sidebar.screenshot({ path: info.outputPath('project-status.png'), animations: 'disabled' });
  await project.click();
  await expect(page).toHaveURL(`${state.baseUrl}/#/scopes/${state.scopeId}`);
  await expect(project).toHaveAttribute('aria-current', 'page');
});

test.describe('coarse-pointer desktop shell', () => {
  test.use({ hasTouch: true, viewport: { width: 620, height: 840 } });
  test('the narrow sidebar keeps actions visible and opens the new project screen', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'uses a narrow desktop shell with touch input');
    await page.addInitScript(() => {
      Object.defineProperty(window, '__TAURI_INTERNALS__', { value: { invoke: async () => undefined } });
    });
    const state = await openScreen(page, { name: 'touch sidebar', route: () => '/', waits: () => ['비행 기록'] }, 'dark');
    await page.getByRole('button', { name: '전체 메뉴' }).tap();
    const sidebar = page.getByRole('dialog', { name: '전체 메뉴' });
    const more = sidebar.getByRole('button', { name: '비행 기록 메뉴', exact: true });
    const add = sidebar.getByRole('button', { name: '새 프로젝트', exact: true });
    await expect(more).toHaveCSS('opacity', '1');
    await expect(more).toHaveCSS('width', '44px');
    await expect(add).toHaveCSS('opacity', '1');
    await expect(add).toHaveCSS('height', '44px');
    await add.tap();
    await expect(sidebar).toBeHidden();
    await expect(page).toHaveURL(`${state.baseUrl}/#/scopes?new=1`);
  });
});

test('sidebar previews stay on the current page and context actions return focus or open the chosen project', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'the sidebar is desktop-only');
  const state = await openScreen(page, { name: 'contextual sidebar', route: () => '/work', waits: () => ['회의 메모 요약'] }, 'light');
  const unchanged = `${state.baseUrl}/#/work`;
  const sidebar = page.locator('.shell-sidebar .ghost-sidebar');
  const project = sidebar.locator('button.sidebar-project').filter({ hasText: '비행 기록' });
  const ghost = sidebar.locator('button.presence-row__main').filter({ hasText: '도우미' });
  const tooltip = page.getByRole('tooltip');
  await project.hover();
  await expect(tooltip).toContainText('맡긴 일이 없습니다');
  await expect(page).toHaveURL(unchanged);
  await page.keyboard.press('Escape');
  await expect(tooltip).toBeHidden();

  await ghost.press('Tab');
  await ghost.focus();
  await expect(tooltip).toContainText('회의 메모 요약');
  await expect(ghost).toBeFocused();
  await ghost.press('Shift+F10');
  const ghostMenu = page.getByRole('menu', { name: '도우미 메뉴', exact: true });
  await expect(ghostMenu.getByRole('menuitem', { name: '대화 열기', exact: true })).toBeVisible();
  await expect(tooltip).toBeHidden();
  await expect(page).toHaveURL(unchanged);
  await page.keyboard.press('Escape');
  await expect(ghostMenu).toBeHidden();
  await expect(ghost).toBeFocused();

  await sidebar.getByRole('button', { name: '비행 기록 메뉴', exact: true }).press('Enter');
  const projectMenu = page.getByRole('menu', { name: '비행 기록 메뉴', exact: true });
  await expect(projectMenu).toBeVisible();
  await expect(page).toHaveURL(unchanged);
  await projectMenu.getByRole('menuitem', { name: '프로젝트 설정', exact: true }).press('Enter');
  await expect(page).toHaveURL(`${state.baseUrl}/#/scopes/${state.scopeId}?view=settings`);
});

test('the touch roster opens one contextual sheet before following a project action', async ({ page }, info) => {
  test.skip(info.project.name !== 'iphone', 'the touch roster is phone-only');
  const state = await openScreen(page, { name: 'contextual roster', route: () => '/conversations', waits: () => ['비행 기록'] }, 'light');
  const roster = page.getByRole('region', { name: '대화', exact: true });
  const more = roster.getByRole('button', { name: '비행 기록 메뉴', exact: true });
  await more.tap();
  const sheet = page.getByRole('dialog', { name: '비행 기록 메뉴', exact: true });
  await expect(sheet.getByText('맡긴 일이 없습니다')).toBeVisible();
  await expect(page).toHaveURL(`${state.baseUrl}/#/conversations`);
  await sheet.getByRole('button', { name: '닫기', exact: true }).tap();
  await expect(sheet).toBeHidden();
  await more.tap();
  await sheet.getByRole('button', { name: '맡긴 일', exact: true }).tap();
  await expect(page).toHaveURL(`${state.baseUrl}/#/scopes/${state.scopeId}?view=work`);
  await page.getByRole('navigation', { name: '위치' }).getByRole('button', { name: '뒤로', exact: true }).tap();
  await expect(roster.getByRole('link', { name: '비행 기록', exact: true })).toBeFocused();
});

test('a wide reply exposes copy in the gutter without adding transcript height', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop pointer and width');
  await openScreen(page, { name: 'reply tools', route: seed => `/ghosts/${seed.defaultGhostId}`, waits: () => ['이번 주에는 세 가지 요청이 들어왔어요. 보고서 초안과 메모 요약부터 진행하고, 나머지는 다음 주로 미뤘어요.'] }, 'light');
  const reply = page.locator('.ghost-conversation__messages article[data-role="assistant"]').first();
  const copy = reply.getByRole('button', { name: '메시지 복사' });
  const before = (await reply.boundingBox())!;
  await expect(copy.locator('..')).toHaveCSS('opacity', '0');
  await reply.hover();
  await expect(copy.locator('..')).toHaveCSS('opacity', '1');
  expect((await copy.boundingBox())!.x).toBeGreaterThanOrEqual(before.x + before.width);
  expect(await reply.boundingBox()).toEqual(before);
  await copy.focus();
  await page.mouse.move(800, 20);
  await expect(copy).toBeFocused();
  await expect(copy.locator('..')).toHaveCSS('opacity', '1');
});

test('command search opens the completed work result by title', async ({ page }) => {
  const state = await openScreen(page, { name: 'project', route: seed => `/scopes/${seed.scopeId}`, waits: () => ['비행 기록'] }, 'light');
  await page.getByRole('button', { name: '명령 검색', exact: true }).click();
  const search = page.getByRole('combobox', { name: /맡긴 일, 확인 요청 검색/ });
  await search.fill('주간 보고 초안');
  await expect(page.getByRole('option', { name: '주간 보고 초안', exact: true })).toBeVisible();
  await search.press('Enter');
  await expect(page).toHaveURL(`${state.baseUrl}/#/work/${state.workDoneId}`);
  await expect(page.getByRole('heading', { name: '작업 결과', exact: true })).toBeVisible();
});

for (const theme of ['light', 'dark'] as const) {
  test.describe(theme, () => {
    test.use({ colorScheme: theme });
    test('wide Tauri Mac frame', async ({ page }, info) => {
      test.skip(info.project.name !== 'desktop', 'Mac window chrome is desktop-only');
      await page.addInitScript(() => {
        Object.defineProperty(navigator, 'platform', { value: 'MacIntel' });
        Object.defineProperty(window, '__TAURI_INTERNALS__', { value: { invoke: async (command: string) => command === 'companion_enabled' ? false : undefined } });
      });
      await openScreen(page, { name: 'tauri', route: () => '/', waits: () => [] }, theme);
      await expect(page.locator('html')).toHaveAttribute('data-desktop-shell', '');
      expect(await page.locator('header[data-tauri-drag-region]').evaluate(element => getComputedStyle(element).getPropertyValue('--ghost-titlebar-macos-inset').trim())).toBe('80px');
      await capture(page, 'tauri-home', theme, info.project.name);
    });
    for (const tab of ['team', 'models', 'providers', 'vault', 'devices', 'schedules', 'activities', 'connections', 'host', 'coding', 'appearance']) {
      test(`settings ${tab}`, async ({ page }, info) => {
        await openScreen(page, { name: tab, route: () => `/settings?tab=${tab}`, waits: () => [], prepare: async page => {
          await mockIPhone(page);
          if (tab === 'vault') await mockVaultApi(page);
          if (tab === 'host') {
            await page.route('**/api/state', async route => {
              const response = await route.fetch();
              const state = await response.json() as State;
              await route.fulfill({ response, json: { ...state, runtime: { ...state.runtime, version: '0.0.0' } } });
            });
          }
          if (tab === 'connections') {
            // Never turn this Mac's GitHub CLI sign-in into a visual baseline.
            await page.route('**/api/connect/local', route => route.fulfill({ json: { accounts: [
              { source: 'gh', serviceId: 'github', login: 'ghost-owner', scopes: ['gist', 'repo'], connectionId: null },
            ] } }));
          }
          if (tab === 'providers') {
            // Never turn the Mac account's live quota into a visual baseline.
            const { fixedNow } = readRunState();
            const hour = 60 * 60 * 1000;
            const quota = { id: 'claude-code', name: 'Claude', plan: 'Max 5x', error: null, fetchedAt: fixedNow, windows: [
              { label: '5시간', usedPercent: 14, resetsAt: fixedNow + 3 * hour },
              { label: '주간', usedPercent: 60, resetsAt: fixedNow + 72 * hour },
            ] } satisfies ProviderQuota;
            const providerQuota = { ...quota, id: 'visual_mock', name: 'Visual Mock', plan: null,
              windows: [{ label: '월간', usedPercent: 92, resetsAt: fixedNow + 72 * hour }],
            } satisfies ProviderQuota;
            await page.route('**/api/providers/quota*', route => route.fulfill({ json: info.project.name === 'desktop' ? [quota, providerQuota] : [providerQuota] }));
          }
          if (tab === 'team') {
            const { defaultGhostId, fixedNow } = readRunState();
            await page.route(`**/api/memory/${defaultGhostId}`, route => route.fulfill({ json: {
              files: [{ path: '/me/MEMORY.md', content: '보고는 요약부터 시작합니다.', hash: 'visual-memory', revision: 1,
                updatedAt: fixedNow - 60_000, author: '도우미', trust: 'untrusted', reads: 0, lastReadAt: null, sources: [] }],
              runs: [],
            } satisfies MemoryView }));
          }
        } }, theme);
        await expect(page.locator('.ghost-settings__content-inner')).not.toBeEmpty();
        if (tab === 'providers') {
          const provider = page.getByRole('listitem').filter({ hasText: 'Visual Mock' });
          await expect(provider.getByRole('meter', { name: '월간 사용량' })).toHaveAttribute('aria-valuenow', '92');
          if (info.project.name === 'desktop') {
            await expect(page.getByRole('meter', { name: '5시간 사용량' })).toHaveAttribute('aria-valuenow', '14');
            await expect(page.getByRole('meter', { name: '주간 사용량' })).toHaveAttribute('aria-valuenow', '60');
          }
        }
        if (tab === 'coding') await expect(page.getByRole('heading', { name: '내장 코딩 기본값' })).toBeVisible();
        await capture(page, `settings-${tab}`, theme, info.project.name);
        if (tab === 'devices') {
          const conversation = page.getByRole('group', { name: '받을 알림' }).getByRole('button', { name: '대화', exact: true });
          await expect(conversation).toHaveAttribute('aria-pressed', 'true');
          const request = page.waitForRequest(request => request.url().endsWith('/api/commands') && request.postDataJSON()?.command?.type === 'device.alerts_update');
          await conversation.click();
          expect((await request).postDataJSON().command.alerts.mutedKinds).toContain('message');
          await expect(conversation).toHaveAttribute('aria-pressed', 'false');
          await conversation.click();
          await expect(conversation).toHaveAttribute('aria-pressed', 'true');
        }
        if (tab === 'models' && info.project.name === 'iphone') {
          const options = await page.getByRole('radiogroup', { name: '생각 수준' }).getByRole('radio').evaluateAll(elements =>
            elements.map(element => ({ width: element.clientWidth, height: element.clientHeight })));
          expect(options.every(option => option.width >= 44 && option.height >= 44)).toBe(true);
        }
        if (tab === 'appearance' && info.project.name === 'iphone') {
          const toggle = page.getByRole('switch');
          expect((await toggle.boundingBox())!.height).toBeGreaterThanOrEqual(44);
          expect((await toggle.boundingBox())!.width).toBeGreaterThanOrEqual(44);
          expect(await toggle.evaluate(element => getComputedStyle(element, '::before').height)).toBe('22px');
        }
        if (tab === 'team') {
          const roster = page.getByRole('list', { name: '설정할 Ghost' });
          if (info.project.name === 'iphone') await roster.getByRole('button', { name: '도우미', exact: true }).tap();
          else await expect(roster.getByRole('button', { name: '도우미', exact: true })).toHaveAttribute('aria-pressed', 'true');
          await capture(page, 'ghost-페르소나', theme, info.project.name);
          const sheet = page.getByRole('region', { name: 'Ghost 설정' });
          await sheet.getByRole('link', { name: /^도구와 스킬/ }).click();
          await expect(sheet.getByRole('heading', { name: '도구와 스킬' })).toBeFocused();
          await capture(page, 'ghost-도구', theme, info.project.name);
          await sheet.getByRole('link', { name: '개요', exact: true }).click();
          await sheet.getByRole('link', { name: /^기억 파일명/ }).click();
          await expect(sheet.getByRole('button', { name: 'MEMORY 열기', exact: true })).toBeVisible();
          await capture(page, 'ghost-기억', theme, info.project.name);
          await sheet.getByRole('link', { name: '개요', exact: true }).click();
          await page.getByRole('button', { name: '도우미 꾸미기', exact: true }).click();
          await expect(page.getByRole('dialog', { name: '도우미 꾸미기' })).toBeVisible();
          if (info.project.name === 'iphone') {
            const swatches = await page.locator('.look-swatch').evaluateAll(elements => elements.map(element => ({ width: element.clientWidth, height: element.clientHeight })));
            expect(swatches.every(swatch => swatch.width >= 44 && swatch.width === swatch.height)).toBe(true);
          }
          await capture(page, 'ghost-design-dialog', theme, info.project.name);
          await page.getByRole('dialog').getByRole('button', { name: '닫기', exact: true }).last().click();
        }
        const trigger = { schedules: '예약 추가', activities: '활동 만들기' }[tab];
        if (trigger) {
          if (tab === 'schedules') await page.clock.setFixedTime(new Date('2026-11-09T09:00:00.000Z'));
          await page.getByRole('button', { name: trigger, exact: true }).click();
          const editor = page.getByRole('form', { name: trigger, exact: true });
          await expect(editor).toBeVisible();
          await expect(page.getByRole('dialog')).toHaveCount(0);
          if (tab === 'schedules') await editor.getByRole('combobox', { name: '실행 방식' }).selectOption('every');
          await capture(page, `${tab}-inline`, theme, info.project.name);
          await editor.getByRole('button', { name: '취소', exact: true }).click();
        }
        if (tab === 'connections') {
          await page.getByRole('textbox', { name: '서비스 추가', exact: true }).fill('iCloud');
          await page.getByRole('button', { name: 'iCloud 연결', exact: true }).click();
          const setup = page.getByRole('region', { name: '이메일 연결', exact: true });
          await expect(setup).toBeVisible();
          await capture(page, 'connection-mail-inline', theme, info.project.name);
          await setup.getByRole('button', { name: '취소', exact: true }).click();
        }
      });
    }
    test('project editor and command palette', async ({ page }, info) => {
      await openScreen(page, { name: 'project', route: state => `/scopes/${state.scopeId}?view=documents`, waits: () => ['비행 기록 노트', '회의 정리'] }, theme);
      await capture(page, 'project', theme, info.project.name);
      const documentRow = page.getByRole('button', { name: /비행 기록 노트/ });
      await documentRow.click();
      // The document opens on its own page beside the index on wide screens and in the list's place on narrow ones.
      const editor = page.getByRole('region', { name: '비행 기록 노트' });
      await expect(editor.getByRole('textbox', { name: '제목', exact: true })).toHaveValue('비행 기록 노트');
      await expect(editor.locator('.cm-editor')).toBeVisible();
      await capture(page, 'document-editor', theme, info.project.name);
      if (info.project.name === 'iphone') await editor.getByRole('button', { name: '문서 목록', exact: true }).click();
      else await editor.press('Escape');
      await expect(documentRow).toBeFocused();
      await page.getByRole('button', { name: '명령 검색', exact: true }).click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await capture(page, 'command-palette', theme, info.project.name);
    });
    test('proactive conversation notifications', async ({ page }, info) => {
      const state = await openScreen(page, { name: 'message', route: () => '/inbox?news=1', waits: () => ['소식'], prepare: mockMessageNotification }, theme);
      await expect(page.getByRole('heading', { name: '소식', exact: true })).toBeFocused();
      await expect(page.getByText('아침에 확인한 자료를 정리했어요.', { exact: false })).toBeVisible();
      await capture(page, 'message-inbox', theme, info.project.name);
      await page.getByRole('button', { name: /도우미 아침에 확인한 자료를 정리했어요/ }).click();
      await expect(page).toHaveURL(`${state.baseUrl}/#/ghosts/${state.defaultGhostId}?conversation=${state.conversationA}`);
    });
    test('live reply tool trail and thread', async ({ page }, info) => {
      const state = await openScreen(page, { name: 'live', route: state => `/ghosts/${state.defaultGhostId}`, waits: () => [], prepare: mockConversationActivity }, theme);
      await expect(page.getByText('자료를 비교하고 있어요.', { exact: false })).toBeVisible();
      const transcript = page.locator('.ghost-conversation__transcript');
      const head = page.locator('.chat-head');
      if (info.project.name === 'iphone') {
        await expect(head).toHaveCount(0);
        await expect(page.locator('.chat-title-tools .chat-tools')).toBeVisible();
      } else {
        const identity = page.getByRole('button', { name: '도우미 프로필 열기' });
        await expect(identity).toBeVisible();
        const headBounds = (await identity.boundingBox())!;
        expect(headBounds.y + headBounds.height).toBeLessThanOrEqual((await transcript.boundingBox())!.y);
      }
      await capture(page, 'conversation-live', theme, info.project.name);
      const reasoning = transcript.locator('.chat-live .reasoning');
      await reasoning.locator('summary').press('Enter');
      await expect(reasoning.getByText('자료의 날짜와 출처를 비교했습니다.')).toBeVisible();
      await expect(reasoning.locator('.reasoning__body')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
      await reasoning.locator('summary').press('Space');
      await expect(reasoning.getByText('자료의 날짜와 출처를 비교했습니다.')).toBeHidden();
      const activity = transcript.locator('.transcript-activity').filter({ hasText: '세 가지 자료를 읽고 중요한 차이를 정리했습니다.' });
      await expect(activity).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
      const trail = activity.locator('.trail');
      await trail.locator('.trail__summary').click();
      await trail.locator('summary.trail__step').first().click();
      await expect(trail.locator('pre:visible').first()).toBeInViewport();
      if (info.project.name === 'iphone') {
        // Frame the expanded trail, independent of how far the preceding click scrolled it.
        await transcript.dispatchEvent('touchmove');
        await showTranscriptElement(trail.locator('.trail__summary'));
      }
      // Touch scroll can rasterize the diagonal check stroke a fraction of a pixel differently.
      await capture(page, 'tool-trail', theme, info.project.name, info.project.name === 'iphone' ? 8 : undefined);
      // The compact desktop transcript can fit this fixture at full height.
      // Exercise the jump in a shorter window, where there is history to scroll.
      const viewport = page.viewportSize()!;
      if (info.project.name === 'desktop') await page.setViewportSize({ ...viewport, height: 520 });
      await expect.poll(() => transcript.evaluate(element => element.scrollHeight - element.clientHeight)).toBeGreaterThan(48);
      const jump = page.getByRole('button', { name: '최신 메시지', exact: true });
      await expect(async () => {
        await transcript.dispatchEvent('touchmove');
        await transcript.evaluate(element => { element.scrollTop = 0; });
        await expect(jump).toBeVisible({ timeout: 500 });
      }).toPass({ timeout: 3000 });
      await expectLatestOverlay(transcript, jump);
      await jump.click();
      await expect(jump).toBeHidden();
      await expect.poll(() => transcript.evaluate(view => view.style.getPropertyValue('--fade-bottom'))).toBe('0px');
      if (info.project.name === 'desktop') await page.setViewportSize(viewport);
      await page.goto(`${state.baseUrl}/#/ghosts/${state.defaultGhostId}?thread=${state.workLiveId}`);
      await expect(page.locator('.thread-panel')).toBeVisible();
      await expect(page.locator('.thread-panel .chat-live__text')).toHaveText('자료를 비교하고 있어요. 확인이 필요한 차이부터 정리해서 전해드릴게요.');
      await page.locator('.thread-panel').evaluate(async panel => {
        await Promise.all([panel, ...panel.children].flatMap(element => element.getAnimations().map(animation => animation.finished)));
      });
      if (info.project.name === 'desktop') {
        await page.mouse.move(0, 0);
        // Opening the side panel reflows the conversation. Capture the latest turn consistently.
        await expect(async () => {
          await transcript.evaluate(element => { element.scrollTop = element.scrollHeight; });
          await expect(jump).toBeHidden({ timeout: 500 });
          await expect.poll(() => transcript.evaluate(element => element.scrollHeight - element.clientHeight - element.scrollTop), { timeout: 500 }).toBeLessThan(2);
        }).toPass({ timeout: 3000 });
      }
      await capture(page, 'conversation-thread', theme, info.project.name);
    });
    test('decision kinds and detail', async ({ page }, info) => {
      const state = await openScreen(page, { name: 'decisions', route: () => '/inbox', waits: () => ['어떤 항목부터 조사할까요?'], prepare: mockStateDecisions }, theme);
      for (const [name, id] of [['question', state.questionDecisionId], ['secure', visualSecureDecisionId], ['handoff', visualHandoffDecisionId]]) {
        await page.goto(`${state.baseUrl}/#/inbox?decision=${id}`);
        await expect(page.locator('.inbox__evidence .decision')).toBeInViewport({ ratio: 1 });
        await capture(page, `decision-${name}`, theme, info.project.name);
      }
      await page.goto(`${state.baseUrl}/#/work/${state.workLiveId}`);
      await expect(page.locator('.decision')).toBeVisible();
      await capture(page, 'work-review', theme, info.project.name);
      await page.goto(`${state.baseUrl}/#/work/${state.workDoneId}`);
      await expect(page.getByRole('heading', { name: '주간 보고 초안', exact: true })).toBeVisible();
      await capture(page, 'work-done-detail', theme, info.project.name);
    });
    test('approval document and reconciliation decisions', async ({ page }, info) => {
      const ids = ['approve_effect', 'document_review', 'reconcile_effect'] as const;
      const state = await openScreen(page, { name: 'decision-kinds', route: () => '/inbox?decision=audit-approve_effect', waits: () => ['자료 발행 승인'], prepare: async page => {
        await page.route('**/api/state', async route => {
          const response = await route.fetch();
          const state = await response.json();
          const base = { ghostId: state.ghosts[0].id, conversationId: state.ghosts[0].directConversationId, workId: null, effectId: null, options: [], state: 'pending', answer: null, resolvedAt: null, createdAt: 1 };
          const decisions: Decision[] = [
            { ...base, id: 'audit-approve_effect', kind: 'approve_effect', title: '자료 발행 승인', detail: '검토한 내용을 공유합니다.', proposal: { command: 'publish report --visibility team', cwd: '/workspace/reports', reason: '검토한 내용을 팀에 공유합니다.' } },
            { ...base, id: 'audit-document_review', kind: 'document_review', title: '조사 기록 저장', detail: '프로젝트 문서에 정리한 내용을 저장합니다.', proposal: { title: '이번 주 조사 기록', body: '# 관찰\n\n처리 시간과 오류 기록을 비교했습니다.\n\n- 자료의 날짜 확인\n- 출처 비교\n- 다음 확인 항목 정리' } },
            { ...base, id: 'audit-reconcile_effect', kind: 'reconcile_effect', title: '중단된 알림 전송 확인', detail: '전송 중 연결이 끊겨 결과를 확인해야 합니다.', proposal: { recipient: 'team@example.com', subject: '조사 결과 안내', body: '이번 주 조사 결과를 공유합니다.' } },
          ];
          await route.fulfill({ response, json: { ...state, decisions } });
        });
      } }, theme);
      for (const kind of ids) {
        await page.goto(`${state.baseUrl}/#/inbox?decision=audit-${kind}`);
        await expect(page.locator(`.inbox__evidence [data-decision-kind="${kind}"]`)).toBeInViewport({ ratio: 1 });
        await capture(page, `decision-${kind}`, theme, info.project.name);
      }
    });
    test('vault loading and error remain distinct from empty', async ({ page }, info) => {
      const { promise: pending, resolve: release } = Promise.withResolvers<void>();
      await openScreen(page, { name: 'vault-loading', route: () => '/settings?tab=vault', waits: () => [], prepare: async page => {
        await mockShadeApi(page, 'unavailable');
        await page.route('**/api/vault/items', async route => {
          await pending;
          await route.fulfill({ status: 503, json: { ok: false, error: { code: 'internal', message: '금고를 읽지 못했습니다.' } } });
        });
      } }, theme);
      await expect(page.locator('.ghost-settings__content-inner').getByRole('status')).toHaveText('금고를 불러오는 중…');
      await capture(page, 'vault-loading', theme, info.project.name);
      release();
      await expect(page.getByRole('alert')).toContainText('금고를 읽지 못했습니다.');
      await expect(page.getByText('금고 항목 없음', { exact: true })).toHaveCount(0);
      await capture(page, 'vault-error', theme, info.project.name);
    });
    test('interactive presentation desktop and phone', async ({ page }, info) => {
      await openScreen(page, { name: 'interactive', route: state => `/ghosts/${state.defaultGhostId}`, waits: () => [], prepare: mockRichConversation }, theme);
      const transcript = page.locator('.ghost-conversation__transcript');
      await expect(page.getByRole('heading', { name: '주간 조사', exact: true })).toBeAttached();
      await transcript.dispatchEvent('touchmove');
      await transcript.evaluate(element => { element.scrollTop = 0; });
      await capture(page, 'interactive-chart', theme, info.project.name);
      for (const [name, title] of [['comparison', '접근 방식 비교'], ['choices', '다음 조사'], ['form', '조사 범위'], ['html', '보고서 미리보기']]) {
        await showTranscriptElement(page.getByRole('heading', { name: title, exact: true }));
        await capture(page, `interactive-${name}`, theme, info.project.name);
      }
    });
  });
}
