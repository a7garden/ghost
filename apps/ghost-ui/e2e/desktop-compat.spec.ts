import { expect, test } from '@playwright/test';
import { openScreen } from './visual';
import { mockRichConversation } from './iphone-fixtures';
import { readRunState } from './run-state';

test('a cold start replaces the loading surface with recovery, then the actual conversation', async ({ page }) => {
  const { baseUrl, defaultGhostId } = readRunState();
  const gate = Promise.withResolvers<void>();
  let available = false;
  await page.route('**/api/state', async route => {
    await gate.promise;
    if (available) await route.continue();
    else await route.fulfill({ status: 503, json: { error: 'unavailable' } });
  });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(`${baseUrl}/#/ghosts/${defaultGhostId}`);
  await expect(page.getByRole('status').filter({ hasText: '대화를 불러오는 중' })).toBeVisible();
  await expect(page.locator('[data-slot="skeleton"]').first()).toHaveCSS('animation-name', 'none');
  gate.resolve();
  await expect(page.getByRole('button', { name: '다시 연결' })).toBeVisible();
  await expect(page.locator('[data-slot="skeleton"]')).toHaveCount(0);
  available = true;
  await page.getByRole('button', { name: '다시 연결' }).click();
  await expect(page.getByRole('region', { name: '대화 기록' })).toBeVisible();
});

test('workspace route does not duplicate the desktop sidebar', async ({ page }) => {
  const state = await openScreen(page, { name: 'workspace', route: () => '/workspace', waits: () => [] }, 'light');
  await expect(page).toHaveURL(`${state.baseUrl}/#/conversations`);
  await expect(page.locator('.workspace-page')).toHaveCount(0);
  await expect(page.locator('.shell-sidebar')).toBeVisible();
});

test('the dock keeps its toggle at the window edge and shares the title bar canvas', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await openScreen(page, { name: 'work', route: () => '/work', waits: () => ['회의 메모 요약'] }, 'light');
  const toggle = page.getByRole('button', { name: '작업 화면', exact: true });
  const original = (await toggle.boundingBox())!;
  const portrait = page.locator('.shell-portrait');
  const actions = page.locator('.shell-actions');
  const before = (await actions.boundingBox())!;
  await toggle.click();
  const dock = page.locator('.browser-dock');
  await expect(dock).toBeVisible();
  const edge = (await dock.boundingBox())!.x;
  const group = (await actions.boundingBox())!;
  const icon = (await portrait.boundingBox())!;
  expect((await toggle.boundingBox())!.x).toBeCloseTo(original.x, 0);
  expect(edge - group.x - group.width).toBeCloseTo(1280 - before.x - before.width, 0);
  expect(icon.x + icon.width / 2).toBeCloseTo(edge / 2, 0);
  await expect(dock).toHaveCSS('background-color', await page.locator('.shell').evaluate(el => getComputedStyle(el).backgroundColor));
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(dock).toHaveAttribute('aria-label', '작업 화면');
  await expect(page.getByRole('button', { name: 'Ghost 활동', exact: true })).toHaveCount(0);
  await toggle.click();
  await expect(dock).toBeHidden();
  expect(await actions.boundingBox()).toEqual(before);
});

test('work screen follows Ghost until the owner starts browsing and keeps the draft on return', async ({ page }) => {
  const { baseUrl, defaultGhostId } = readRunState();
  await page.addInitScript(() => {
    const request = window.fetch.bind(window);
    window.fetch = (input, init) => {
      if (!String(input).endsWith('/activity')) return request(input, init);
      return Promise.resolve(new Response(new ReadableStream({
        start(controller) {
          const send = (event: unknown) => controller.enqueue(new TextEncoder().encode(JSON.stringify(event) + '\n'));
          send({ source: 'connected', browser: false });
          window.addEventListener('fixture:mac', () => send({ source: 'desktop', action: 'observe' }), { signal: init?.signal ?? undefined });
        },
      })));
    };
  });
  await page.goto(`${baseUrl}/#/ghosts/${defaultGhostId}`);
  const toggle = page.getByRole('button', { name: '작업 화면', exact: true });
  const address = page.getByRole('textbox', { name: '웹 주소' });
  const mac = () => page.evaluate(() => window.dispatchEvent(new Event('fixture:mac')));
  await toggle.click();
  await expect(address).toBeVisible();
  await mac();
  await expect(page.getByText(/Mac · 창 확인/)).toBeVisible();
  await page.getByRole('button', { name: '브라우저 열기', exact: true }).click();
  await expect(address).toBeVisible();
  await toggle.click();
  await toggle.click();
  await address.fill('example.test');
  await expect(address).toHaveValue('example.test');
  await mac();
  const follow = page.getByRole('button', { name: 'Ghost 활동 보기' });
  await expect(follow).toBeVisible();
  await expect(address).toBeFocused();
  await follow.click();
  await expect(page.getByText(/Mac · 창 확인/)).toBeVisible();
  await page.getByRole('button', { name: '브라우저 열기', exact: true }).click();
  await expect(address).toHaveValue('example.test');
});

test('panel widths follow the dividers and survive reopening and reload', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 820 });
  await openScreen(page, { name: 'work', route: () => '/work', waits: () => ['회의 메모 요약'] }, 'light');
  const activity = page.getByRole('button', { name: '작업 화면', exact: true });
  await activity.click();
  const rail = page.getByRole('separator', { name: '사이드바 너비' });
  const dock = page.getByRole('separator', { name: '브라우저 및 활동 너비' });
  for (const [handle, dx] of [[rail, 48], [dock, -48]] as const) {
    const box = (await handle.boundingBox())!;
    await page.mouse.move(box.x + 4, box.y + 50);
    await page.mouse.down();
    await page.mouse.move(box.x + 4 + dx, box.y + 50, { steps: 5 });
    await page.mouse.up();
  }
  await expect(page.locator('.shell-navigation')).toHaveCSS('width', '296px');
  await activity.click();
  await activity.click();
  await expect(page.locator('.browser-dock')).toHaveCSS('width', '667px');
  await page.reload();
  await activity.click();
  await expect(page.locator('.shell-navigation')).toHaveCSS('width', '296px');
  await expect(page.locator('.browser-dock')).toHaveCSS('width', '667px');
  await dock.press('ArrowRight');
  await expect(page.locator('.browser-dock')).toHaveCSS('width', '651px');
  await page.setViewportSize({ width: 1000, height: 820 });
  await expect(page.locator('.shell-sheet')).toHaveCSS('width', '320px');
  await activity.click();
  await expect(page.locator('.browser-dock')).toBeHidden();
});

test('native browser uses a single title row for tabs, navigation and panel controls', async ({ page }) => {
  await page.route('**/api/browser/panel/state', r => r.fulfill({json:{tab:'blank'}}));
  await page.route('**/api/browser/sessions', route => route.fulfill({ json: { sessions: [] } }));
  await page.addInitScript(() => {
    Object.defineProperty(window, '__TAURI_INTERNALS__', { value: { invoke: async (command: string) =>
      command === 'browser_tab' ? { id: 'panel' } : command === 'companion_enabled' ? false : undefined } });
  });
  await openScreen(page, { name: 'work', route: () => '/work', waits: () => ['회의 메모 요약'] }, 'light');
  await page.getByRole('button', { name: '작업 화면', exact: true }).click();
  const dock = page.getByRole('complementary', { name: '작업 화면' });
  const add = dock.getByRole('button', { name: '새 탭 열기' });
  await add.click();
  const menu = dock.getByRole('button', { name: '탭 목록 2개' });
  await menu.click();
  await expect(page.getByRole('tab')).toHaveCount(2);
  await page.keyboard.press('Escape');
  const field = (await dock.getByRole('textbox', {name:'웹 주소'}).boundingBox())!;
  expect(field.y + field.height).toBeLessThanOrEqual(48);
  const close = dock.getByRole('button', { name: '작업 화면 닫기' });
  const a = (await add.boundingBox())!, b = (await close.boundingBox())!;
  expect(Math.abs(a.y + a.height / 2 - b.y - b.height / 2)).toBeLessThan(2);
  expect(a.x + a.width).toBeLessThan(b.x);
  await close.click();
  await expect(dock).toBeHidden();
});

test('the Mac browser shortcut opens a prepared tab without hiding it when navigation finishes', async ({ page }) => {
  await page.route('**/api/browser/sessions', route => route.fulfill({ json: { sessions: [] } }));
  await page.route('**/api/browser/panel/state', r => r.fulfill({json:{tab:'blank'}}));
  await page.addInitScript(() => {
    const actions: string[] = [];
    Object.assign(window, { testBrowserActions: actions, __TAURI_INTERNALS__: {
      invoke: async (command: string, args?: { action: string }) => {
        if (command !== 'browser_tab') return;
        actions.push(args!.action);
        if (args!.action === 'panel') return { id: 'panel' };
        if (args!.action === 'status') return { url: 'https://example.test/', title: '테스트', statusEvents: true };
      },
    } });
  });
  await openScreen(page, { name: 'work', route: () => '/work', waits: () => ['회의 메모 요약'] }, 'light');
  const events = () => page.evaluate(() => Reflect.get(window, 'testBrowserActions') as string[]);
  await page.keyboard.press('Meta+Shift+b');
  const address = page.getByRole('textbox', { name: '웹 주소' });
  await expect(address).toBeFocused();
  await expect(page.getByRole('checkbox', { name: /세션 쿠키/ })).toHaveCount(0);
  await address.fill('example.test');
  const request = page.waitForRequest('**/api/browser/sessions/*/open');
  let finish!: () => void;
  const gate = new Promise<void>(resolve => { finish = resolve; });
  await page.route('**/api/browser/sessions/*/open', async route => {
    await gate;
    await route.fulfill({ json: { ok: true } });
  });
  await address.press('Enter');
  try {
    expect((await request).postDataJSON()).toMatchObject({ resumeCookies: true, embedded: 'panel' });
    expect(await events()).toContain('prepare');
    expect(await events()).not.toContain('show');
  }
  finally { finish(); }
  await expect(address).toHaveValue('https://example.test/');
  await expect(page.getByRole('button', { name: '탭 목록 1개' })).toHaveAttribute('title', '테스트');
  await expect.poll(events).toContain('show');
  expect((await page.locator('.native-viewport').boundingBox())!.y).toBe(48);
  expect(await events()).not.toContain('hide');
  await address.fill('바꾼 주소');
  await address.press('Escape');
  await expect(address).toHaveValue('https://example.test/');
  await page.keyboard.press('Meta+Shift+b');
  await expect(address).toBeHidden();
  await page.keyboard.press('Meta+Shift+b');
  await expect(address).toHaveValue('https://example.test/');
});

test('a narrow Tauri Mac window retains desktop chrome and the original menu', async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 900 });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'platform', { value: 'MacIntel' });
    Object.defineProperty(window, '__TAURI_INTERNALS__', { value: { invoke: async (command: string) => command === 'companion_enabled' ? false : undefined } });
  });
  await openScreen(page, { name: 'work', route: () => '/work', waits: () => ['회의 메모 요약'] }, 'light');
  await expect(page.locator('html')).toHaveAttribute('data-desktop-shell', '');
  await expect(page.getByRole('navigation', { name: '주요 화면' })).toHaveCount(0);
  const titleBar = page.locator('header[data-tauri-drag-region]');
  await expect(titleBar).toHaveCSS('height', '48px');
  expect(await titleBar.evaluate(element => getComputedStyle(element).getPropertyValue('--ghost-titlebar-macos-inset').trim())).toBe('80px');
  await expect(page.getByRole('heading', { name: '활동', level: 1 })).toBeVisible();
  await page.getByRole('button', { name: '전체 메뉴', exact: true }).click();
  await expect(page.getByRole('dialog', { name: '전체 메뉴' })).toBeVisible();
  await expect(page.locator('.ghost-sheet-handle')).toHaveCount(0);
  expect((await page.getByRole('dialog').boundingBox())!.width).toBeLessThan(400);
  await page.getByRole('dialog').getByRole('button', { name: '닫기', exact: true }).click();
  await page.evaluate(() => { location.hash = '/workspace'; });
  await expect(page).toHaveURL(/#\/conversations$/);
  await expect(page.locator('.workspace-page')).toHaveCount(0);
});

test('Tauri titlebar descendants drag without stealing control clicks', async ({ page }) => {
  await page.addInitScript(() => {
    const bridge = { drags: 0, invoke: async (command: string) => {
      if (command === 'drag_window') bridge.drags++;
      return command === 'companion_enabled' ? false : undefined;
    } };
    Object.defineProperty(window, '__TAURI_INTERNALS__', { value: bridge });
  });
  // Direct chat puts interactive controls in its title. Use a page with a visible drag label.
  await openScreen(page, { name: 'work', route: () => '/work', waits: () => ['회의 메모 요약'] }, 'light');
  const drags = () => page.evaluate(() => {
    const bridge = window.__TAURI_INTERNALS__;
    return bridge && 'drags' in bridge ? bridge.drags : null;
  });
  await page.locator('.title-nav [aria-current="page"]').click();
  expect(await drags()).toBe(1);

  await page.getByRole('button', { name: '명령 검색', exact: true }).locator('svg').click();
  await expect(page.getByRole('dialog', { name: '명령', exact: true })).toBeVisible();
  expect(await drags()).toBe(1);
  await page.keyboard.press('Escape');
  await page.locator('.title-nav__step').first().locator('svg').dispatchEvent('mousedown', { button: 0, detail: 1, bubbles: true });
  expect(await drags()).toBe(1);
  await page.getByRole('button', { name: '설정', exact: true }).click();
  await expect(page).toHaveURL(/#\/settings/);
  expect(await drags()).toBe(1);
});

test('desktop message menus offer copy link only for the clicked link', async ({ page }) => {
  await openScreen(page, { name: 'rich', route: state => `/ghosts/${state.defaultGhostId}`, waits: () => [], prepare: mockRichConversation }, 'light');
  const transcript = page.locator('.ghost-conversation__transcript');
  await transcript.dispatchEvent('wheel');
  const heading = page.getByRole('heading', { name: '비교 메모', exact: true });
  await heading.scrollIntoViewIfNeeded();
  await heading.click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: '메시지 복사', exact: true })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: '링크 복사', exact: true })).toHaveCount(0);
  await page.keyboard.press('Escape');
  const link = page.getByRole('link', { name: '참고 자료', exact: true });
  await link.click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: '링크 복사', exact: true })).toBeVisible();
});
