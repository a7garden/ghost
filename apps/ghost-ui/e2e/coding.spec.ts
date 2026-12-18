import { mkdir, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import type { CodingRun, State, WorkDetail } from '@ghost/contract';
import { mockCodingSessions, sampleSession } from './coding-session-mock';
import { openScreen } from './visual';
import { readRunState } from './run-state';
import { mockWorkbench } from './workbench-mock';
import { openProjectView, projectMenu, projectTitle } from './project-title';

for (const width of [1440, 390]) {
  test(`starts and resumes a coding conversation without a project at ${width}px`, async ({ page }) => {
    const phone = width === 390;
    await page.setViewportSize({ width, height: 900 });
    const coding = await mockCodingSessions(page);
    const { service } = await mockWorkbench(page, coding.creates);
    await page.route('**/api/state', async route => {
      const response = await route.fetch();
      await route.fulfill({ response, json: { ...await response.json(), scopes: [] } });
    });
    await openScreen(page, { name: 'unscoped coding entry', route: () => '/', waits: () => [] }, 'light');
    const dock = page.getByRole('navigation', { name: '주요 화면' });
    if (phone) await dock.getByRole('button', { name: '대화', exact: true }).click();
    const nav = page.getByRole('navigation', { name: '작업실', exact: true });
    await expect(nav.getByText('코딩', { exact: true })).toHaveCount(0);
    await nav.getByRole('link', { name: '프로젝트', exact: true }).click();
    await expect(page).toHaveURL(/#\/scopes$/);
    const codingEntry = page.getByRole('link', { name: '프로젝트 없이 코딩', exact: true });
    await expect(codingEntry).toBeInViewport({ ratio: 1 });
    await codingEntry.press('Enter');
    await expect(page).toHaveURL(/#\/coding\/-$/);
    const rail = page.getByRole('complementary', { name: '작업대 탐색' });
    if (phone) {
      await expect(dock.getByRole('button', { name: '대화', exact: true })).toHaveAttribute('aria-current', 'page');
      await rail.getByRole('button', { name: '새 에이전트', exact: true }).click();
    }
    const titleNav = page.getByRole('navigation', { name: '위치' });
    if (!phone) await expect(titleNav.getByRole('button', { name: '프로젝트', exact: true })).toBeVisible();
    const launch = page.getByRole('region', { name: '새 에이전트', exact: true });
    await expect(launch.getByRole('button', { name: '작업 폴더: 샌드박스' })).toBeVisible();
    const draft = launch.getByRole('textbox', { name: '코딩 지시' });
    const starters = launch.getByRole('group', { name: '대화 시작 제안' });
    const example = '이 코드의 동작을 설명해 줘.';
    await starters.getByRole('button', { name: example, exact: true }).click();
    await expect(draft).toHaveValue(example);
    await expect(draft).toBeFocused();
    await expect(starters.getByRole('button').last()).toBeDisabled();
    expect(coding.creates).toEqual([]);
    expect(coding.prompts).toEqual([]);
    const prompt = `${example} 특히 입력 검증 부분을 봐 줘.`;
    await draft.fill(prompt);
    await launch.getByRole('button', { name: '지시 보내기' }).click();
    const transcript = page.getByRole('region', { name: '에이전트: 새 작업 트리', exact: true });
    await expect(transcript.getByText(prompt, { exact: true })).toBeVisible();
    await expect(transcript.getByRole('group', { name: '대화 시작 제안' })).toHaveCount(0);
    expect(coding.creates).toEqual([{}]);
    expect(service.read().agents).toEqual([{ sessionId: 'new-1', scopeId: null }]);
    if (phone) {
      await titleNav.getByRole('button', { name: '뒤로', exact: true }).click();
      await expect(page).toHaveURL(/#\/coding\/-$/);
      await titleNav.getByRole('button', { name: '뒤로', exact: true }).click();
    } else await titleNav.getByRole('button', { name: '프로젝트', exact: true }).click();
    await expect(page).toHaveURL(/#\/scopes$/);
    await codingEntry.click();
    await rail.getByTitle('새 작업 트리', { exact: true }).click();
    await expect(transcript.getByText(prompt, { exact: true })).toBeVisible();
    expect(coding.prompts).toHaveLength(1);
  });
}

test('command search names the unscoped destination instead of promising all coding', async ({ page }) => {
  await openScreen(page, { name: 'coding search', route: () => '/', waits: () => [] }, 'light');
  await page.getByRole('button', { name: '명령 검색', exact: true }).press('Enter');
  const palette = page.getByRole('dialog');
  await palette.getByRole('combobox').fill('샌드박스');
  await palette.getByRole('option', { name: '프로젝트 없이 코딩', exact: true }).click();
  await expect(page).toHaveURL(/#\/coding\/-$/);
});

test('project connection errors align with the tabs and can be retried', async ({ page }, info) => {
  const coding = await mockCodingSessions(page);
  await mockWorkbench(page, coding.creates);
  const unavailable = /\/api\/workbench(?:[/?]|$)/;
  await page.route(unavailable, route => route.abort());
  await openScreen(page, {
    name: 'project connection error', route: state => `/scopes/${state.scopeId}`, waits: () => ['다시 불러오기'],
  }, 'dark');
  const retry = page.getByRole('button', { name: '다시 불러오기' });
  const alert = page.getByRole('alert').filter({ has: retry });
  await expect(alert).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  for (const width of [1663, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(async () => {
      const body = (await page.locator('.project__body').boundingBox())!;
      const row = (await alert.boundingBox())!;
      expect(row.x + row.width / 2).toBeCloseTo(body.x + body.width / 2, 0);
      expect(row.width).toBeLessThanOrEqual(body.width);
    }).toPass({ timeout: 5000 });
    await page.screenshot({ path: info.outputPath(`project-error-${width}.png`) });
  }
  await page.unroute(unavailable);
  await retry.click();
  await expect(page.getByPlaceholder('새 에이전트에게 지시')).toBeVisible();
  await expect(alert).toBeHidden();
});

test('a project opens a coding agent prompt without choosing a Ghost', async ({ page }) => {
  const coding = await mockCodingSessions(page);
  await mockWorkbench(page, coding.creates);
  // The mock Workbench does not know the seeded project's real registered paths.
  await page.route('**/api/workbench/folders?*', route => route.continue());
  await openScreen(page, {
    name: 'project coding conversation', route: state => `/scopes/${state.scopeId}`, waits: () => ['비행 기록'],
  }, 'light');
  await expect(page.getByPlaceholder('새 에이전트에게 지시')).toBeVisible();
  await expect(page.getByRole('combobox', { name: '대화할 Ghost' })).toHaveCount(0);
  await page.locator('[data-workspace-pane]').click({ button: 'right', position: { x: 12, y: 12 } });
  await page.getByRole('menuitem', { name: /^아래쪽에 패널 열기/ }).click();
  await expect(page.getByRole('separator', { name: '패널 높이' })).toBeVisible();
  await expect(page.getByPlaceholder('새 에이전트에게 지시')).toHaveCount(2);
  // Each coding pane names its session in its own head; the workspace adds no title row above it.
  await expect(page.locator('.project-workspace__pane-head')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: '새 에이전트', exact: true })).toHaveCount(0);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const folders = page.getByRole('region', { name: '기본 정보' });
  await openProjectView(page, '프로젝트 설정');
  await expect(folders).toBeVisible();
  await expect(folders.getByText('프로젝트 작업 폴더', { exact: true })).toBeVisible();
  await openProjectView(page, '대화');
  await expect(page.getByPlaceholder('새 에이전트에게 지시')).toHaveCount(2);
  const active = page.locator('[data-workspace-pane][data-focused]');
  const inactive = page.locator('[data-workspace-pane]:not([data-focused])');
  await active.getByPlaceholder('새 에이전트에게 지시').fill('보내지 않은 지시');
  const title = page.locator('.ghost-titlebar__slot--center').getByRole('button', { name: '비행 기록', exact: true });
  await title.press('Enter');
  const menu = projectMenu(page);
  await menu.getByRole('button', { name: '빈 폴더', exact: true }).click();
  await expect(active.locator('.agent-launch__folder-caption')).toHaveText('빈 폴더');
  await expect(inactive.locator('.agent-launch__folder-caption')).not.toHaveText('빈 폴더');
  await menu.getByRole('button', { name: '폴더 추가', exact: true }).click();
  await expect(menu.getByRole('group', { name: '등록할 폴더 선택', exact: true })).toBeVisible();
  await menu.getByRole('button', { name: '폴더 선택 취소' }).click();
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(title).toBeFocused();
  await expect(active.getByPlaceholder('새 에이전트에게 지시')).toHaveValue('보내지 않은 지시');
  await expect(page).not.toHaveURL(/view=settings/);
  await expect(page.getByRole('separator', { name: '패널 높이' })).toBeVisible();
  await expect(page.getByRole('combobox', { name: '대화할 Ghost' })).toHaveCount(0);
  await active.getByRole('button', { name: '지시 보내기' }).click();
  await expect.poll(() => coding.creates).toEqual([{}]); // No cwd or repo: the title menu selected the sandbox.
  await expect.poll(() => coding.prompts.at(-1)?.text).toBe('보내지 않은 지시');
});

for (const width of [1440, 390]) {
  test.describe(`project launch at ${width}px`, () => {
    const phone = width === 390;
    test.use({ viewport: { width, height: phone ? 844 : 900 }, isMobile: phone, hasTouch: phone });

    test('opens Work from the title and hands off without a project toolbar', async ({ page }, info) => {
      const state = await openScreen(page, { name: 'projects', route: () => '/scopes', waits: () => ['비행 기록'] }, 'dark');
      await page.locator('.project-directory').getByRole('button', { name: '비행 기록', exact: true }).click();
      const draft = page.getByPlaceholder('새 에이전트에게 지시');
      await draft.fill('보내지 않은 지시');
      const titlebar = page.locator('.ghost-titlebar');
      const pane = page.locator('[data-workspace-pane]');
      await expect.poll(async () => {
        const top = (await pane.boundingBox())!.y;
        const bar = (await titlebar.boundingBox())!;
        return top - (bar.y + bar.height);
      }).toBeLessThanOrEqual(1);
      await page.screenshot({ path: info.outputPath(`project-launch-${width}.png`), animations: 'disabled' });
      const title = projectTitle(page);
      if (phone) await title.tap(); else await title.press('Enter');
      const menu = projectMenu(page);
      const views = menu.getByRole('navigation', { name: '프로젝트 화면' });
      await expect(views.getByRole('button', { name: '대화' })).toHaveAttribute('aria-current', 'page');
      await expect(menu).toBeInViewport();
      await page.screenshot({ path: info.outputPath(`project-menu-${width}.png`), animations: 'disabled' });
      const work = views.getByRole('button', { name: '맡긴 일', exact: true });
      if (phone) await work.tap(); else await work.press('Enter');
      await expect(menu).toBeHidden();
      await expect(title).toContainText('맡긴 일');
      const assign = page.getByRole('button', { name: '일 맡기기', exact: true });
      await expect(assign).toBeInViewport();
      await expect(page.getByRole('button', { name: '대화 도구', exact: true })).toHaveCount(0);
      await page.screenshot({ path: info.outputPath(`project-work-${width}.png`), animations: 'disabled' });
      if (phone) await assign.tap(); else await assign.press('Enter');
      const form = page.getByRole('form', { name: '일 맡기기', exact: true });
      const recipient = form.getByRole('combobox', { name: '맡길 Ghost' });
      await expect(recipient).toBeFocused();
      await expect(recipient).toHaveValue(state.defaultGhostId);
      await expect(form.getByRole('button', { name: '프로젝트 연결' })).toHaveCount(0);
      await page.screenshot({ path: info.outputPath(`project-work-dispatch-${width}.png`), animations: 'disabled' });
      if (phone) await form.getByRole('button', { name: '취소' }).tap(); else await page.keyboard.press('Escape');
      await expect(form).toHaveCount(0);
      await expect(assign).toBeFocused();
      await page.goBack();
      await expect(draft).toHaveValue('보내지 않은 지시');

      await openProjectView(page, '맡긴 일');
      await assign.click();
      const [researcher] = await recipient.selectOption({ label: '연구원' });
      await form.getByRole('textbox', { name: '제목', exact: true }).fill('비행 기록 검토');
      await form.getByRole('combobox', { name: '할 일', exact: true }).fill('누락된 기록을 찾아 줘');
      const commands: unknown[] = [];
      const originConversationId = 'new-project-work-origin';
      await page.route('**/api/commands', route => {
        const { command } = route.request().postDataJSON();
        if (!['conversation.create', 'work.create'].includes(command.type)) return route.fallback();
        commands.push(command);
        return route.fulfill({ json: { ok: true, result: command.type === 'conversation.create'
          ? { conversationId: originConversationId } : { workId: state.workDoneId } } });
      });
      await form.getByRole('button', { name: '일 맡기기', exact: true }).click();
      await expect(page).toHaveURL(`${state.baseUrl}/#/work/${state.workDoneId}`);
      expect(commands).toMatchObject([
        { type: 'conversation.create', scopeId: state.scopeId, ghostId: researcher, title: '비행 기록 검토' },
        { type: 'work.create', scopeId: state.scopeId, ghostId: researcher, originConversationId, title: '비행 기록 검토', brief: '누락된 기록을 찾아 줘' },
      ]);
    });

    test('edits registered folders from the project title without leaving the draft', async ({ page }, info) => {
      const root = await realpath(join(process.env.GHOST_VISUAL_RUN_ROOT!, 'primary', 'projects'));
      const added = join(root, phone ? '휴대폰 검증 폴더' : '데스크톱 검증 폴더');
      await mkdir(added, { recursive: true });
      const state = await openScreen(page, { name: 'project folders', route: seed => `/scopes/${seed.scopeId}`, waits: () => ['비행 기록'] }, 'dark');
      const title = page.locator('.ghost-titlebar__slot--center').getByRole('button', { name: '비행 기록', exact: true });
      const draft = page.getByPlaceholder('새 에이전트에게 지시');
      await draft.fill('초안 유지');
      if (phone) await title.tap(); else await title.click();
      const popover = projectMenu(page);
      const registered = popover.getByRole('region', { name: '등록된 프로젝트 폴더' });
      await expect(registered).toBeVisible();
      await expect(popover).toBeInViewport();
      await page.screenshot({ path: info.outputPath(`project-title-folders-${width}.png`), animations: 'disabled' });
      await registered.getByRole('button', { name: '폴더 추가' }).click();
      const picker = registered.getByRole('group', { name: '등록할 폴더 선택' });
      await picker.getByRole('button', { name: phone ? '휴대폰 검증 폴더' : '데스크톱 검증 폴더' }).click();
      await picker.getByRole('button', { name: '이 폴더 선택' }).click();
      const remove = registered.getByRole('button', { name: `${added} 제거`, exact: true });
      await expect(remove).toBeEnabled();
      await expect(popover.getByRole('region', { name: '이번 에이전트 작업 폴더' }).getByRole('button', { name: added, exact: true })).toBeVisible();
      await remove.click();
      await expect(remove).toHaveCount(0);
      if (phone) await popover.getByRole('button', { name: '닫기', exact: true }).tap();
      else await page.keyboard.press('Escape');
      await expect(popover).toBeHidden();
      await expect(page).toHaveURL(`${state.baseUrl}/#/scopes/${state.scopeId}`);
      await expect(draft).toHaveValue('초안 유지');
    });

    test('renders Nerd Font symbols in the project terminal and returns to the draft', async ({ page, browserName }, info) => {
      await openScreen(page, { name: 'projects', route: () => '/scopes', waits: () => ['비행 기록'] }, 'dark');
      await page.locator('.project-directory').getByRole('button', { name: '비행 기록', exact: true }).click();
      const pane = page.locator('[data-workspace-pane]');
      const draft = pane.getByPlaceholder('새 에이전트에게 지시');
      const terminal = pane.getByRole('region', { name: '터미널', exact: true });
      const toggle = pane.locator('.ghost-composer').getByRole('button', { name: '터미널', exact: true });
      const hide = terminal.getByRole('button', { name: '터미널 숨기기' });
      await expect(draft).toBeVisible();
      await expect(pane.getByRole('heading', { name: '새 에이전트', exact: true })).toHaveCount(0);
      await expect(terminal).toHaveCount(0);
      await expect(toggle).toBeInViewport({ ratio: 1 });
      await page.screenshot({ path: info.outputPath(`project-launch-${width}.png`), animations: 'disabled' });
      await draft.fill('보내지 않은 지시');
      if (phone) {
        const box = (await toggle.boundingBox())!;
        expect(box.width).toBeGreaterThanOrEqual(44);
        expect(box.height).toBeGreaterThanOrEqual(44);
        await toggle.tap();
        await expect(draft).toBeHidden();
        await expect(hide).toBeFocused();
      } else {
        await toggle.press('Enter');
        await expect(toggle).toHaveAttribute('aria-pressed', 'true');
        await expect(draft).toBeVisible();
      }
      const input = terminal.getByRole('textbox', { name: '터미널 입력' });
      await expect(input).toBeVisible();
      await expect(async () => {
        await input.focus();
        await page.keyboard.type("printf '\\356\\202\\240 \\363\\260\\211\\213 AW\\n'\n");
        await expect(terminal.locator('.xterm-rows')).toContainText('\uE0A0 \u{F024B} AW', { timeout: 2500 });
      }).toPass({ timeout: 30_000 });
      const sample = terminal.locator('.xterm-rows > div').filter({ hasText: '\uE0A0 \u{F024B} AW' }).last();
      await expect(sample).toHaveCSS('font-family', /Ghost Terminal Symbols/);
      if (browserName === 'chromium') {
        // Chrome can identify the actual glyph sources, not just the font-family string.
        await sample.evaluate(node => node.setAttribute('data-nerd-font-probe', ''));
        const cdp = await page.context().newCDPSession(page);
        try {
          await cdp.send('DOM.enable');
          await cdp.send('CSS.enable');
          const { root } = await cdp.send('DOM.getDocument');
          const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector: '[data-nerd-font-probe]' });
          const { fonts } = await cdp.send('CSS.getPlatformFontsForNode', { nodeId });
          expect(fonts).toEqual(expect.arrayContaining([
            expect.objectContaining({ familyName: 'Symbols Nerd Font Mono', isCustomFont: true, glyphCount: 2 }),
            expect.objectContaining({ familyName: 'JetBrains Mono', isCustomFont: true }),
          ]));
        } finally { await cdp.detach(); }
      }
      await page.screenshot({ path: info.outputPath(`project-terminal-symbols-${width}.png`), animations: 'disabled' });
      if (phone) await hide.tap();
      else await hide.press('Enter');
      await expect(terminal).toHaveCount(0);
      await expect(toggle).toBeFocused();
      await expect(draft).toHaveValue('보내지 않은 지시');
    });
  });
}

for (const width of [1664, 390]) {
  test.describe(`project session at ${width}px`, () => {
    const phone = width === 390;
    test.use({ viewport: { width, height: phone ? 844 : 900 }, isMobile: phone, hasTouch: phone });

    test('shares the reading column and keeps session tools in reach', async ({ page }, info) => {
      const title = '모바일에서 코딩 목록과 입력창의 배치를 확인하고 정리하기';
      const coding = await mockCodingSessions(page);
      await coding.patch({ title, state: 'idle', cwd: join(process.env.GHOST_VISUAL_RUN_ROOT!, 'primary', 'projects') });
      const { service } = await mockWorkbench(page, coding.creates);
      service.addAgent({ version: 0, sessionId: sampleSession.id, scopeId: readRunState().scopeId });
      await openScreen(page, { name: 'projects', route: () => '/scopes', waits: () => ['비행 기록'] }, 'dark');
      await page.locator('.project-directory').getByRole('button', { name: '비행 기록', exact: true }).click();
      await page.getByRole('region', { name: '이전 세션' }).getByRole('button', { name: new RegExp(title) }).click();
      const pane = page.getByRole('region', { name: `에이전트: ${title}`, exact: true });
      const name = page.getByRole('button', { name: `에이전트 이름: ${title}`, exact: true });
      const header = page.locator('.workbench-pane__head');
      const transcript = pane.locator('.ghost-conversation__transcript-content');
      const composer = pane.locator('.ghost-conversation__dock > .ghost-conversation__column');
      await expect(name).toBeVisible();
      await expect(pane.getByText('로그인 흐름을 확인하고 있습니다.')).toBeVisible();
      await page.screenshot({ path: info.outputPath(`project-session-${width}.png`), animations: 'disabled' });
      await expect(header).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
      await expect(header).toHaveCSS('border-bottom-width', '0px');
      await expect(async () => {
        const head = (await header.boundingBox())!;
        for (const peer of [transcript, composer]) {
          const column = (await peer.boundingBox())!;
          expect(head.x).toBeCloseTo(column.x, 0);
          expect(head.width).toBeCloseTo(column.width, 0);
        }
      }).toPass({ timeout: 5000 });
      await expect(header.getByText(sampleSession.branch!)).toBeVisible();

      const changes = header.getByRole('button', { name: '작업 변경' });
      await expect(changes).toHaveText('');
      await expect(header.getByRole('button', { name: '터미널', exact: true })).toHaveText('');
      await expect(page.locator('.ghost-composer').getByRole('button', { name: /^(브라우저 열기|대화에서 찾기)$/ })).toHaveCount(0);
      if (phone) {
        for (const control of [changes, header.getByRole('button', { name: '터미널', exact: true }), header.getByRole('button', { name: '에이전트 메뉴' })]) {
          await expect(control).toBeInViewport({ ratio: 1 });
          const box = (await control.boundingBox())!;
          expect(box.width).toBeGreaterThanOrEqual(44);
          expect(box.height).toBeGreaterThanOrEqual(44);
        }
        await changes.tap();
      } else await changes.press('Enter');
      const sheet = page.getByRole('dialog', { name: '작업 변경' });
      await expect(sheet.getByRole('list', { name: '변경된 파일' })).toContainText('src/login.ts');
      await sheet.getByRole('button', { name: '닫기' }).click();
      await expect(changes).toBeFocused();
      await header.getByRole('button', { name: '에이전트 메뉴' }).click();
      await page.getByRole('dialog', { name: '에이전트 메뉴' }).getByRole('button', { name: '이름 바꾸기' }).click();
      const field = header.getByRole('textbox', { name: '에이전트 이름' });
      await expect(field).toBeFocused();
      await field.press('Escape');
      await expect(name).toBeVisible();

      const toggle = header.getByRole('button', { name: '터미널', exact: true });
      if (phone) await toggle.tap();
      else await toggle.press('Enter');
      const terminal = page.getByRole('region', { name: '터미널', exact: true });
      await expect(terminal.getByRole('textbox', { name: '터미널 입력' })).toBeVisible();
      if (phone) await expect(terminal.getByRole('button', { name: '터미널 숨기기' })).toBeFocused();
      await terminal.getByRole('button', { name: '터미널 종료' }).click();
      await expect(terminal).toHaveCount(0);
      await expect(toggle).toBeFocused();

      if (phone) {
        await page.locator('.workbench-pane__actions').getByRole('button', { name: '패널 더 보기' }).tap();
        await page.getByRole('dialog', { name: '패널 메뉴' }).getByRole('button', { name: /^오른쪽에 패널 열기/ }).tap();
        await expect(name).toBeHidden();
        await expect(page.getByPlaceholder('새 에이전트에게 지시')).toBeVisible();
        await page.getByRole('button', { name: '패널 더 보기' }).tap();
        await page.getByRole('dialog', { name: '패널 메뉴' }).getByRole('button', { name: '패널 닫기' }).tap();
        await expect(name).toBeVisible();
      } else {
        await page.locator('[data-workspace-pane]').click({ button: 'right', position: { x: 12, y: 12 } });
        await page.getByRole('menu', { name: '패널 메뉴' }).getByRole('menuitem', { name: /^오른쪽에 패널 열기/ }).click();
        await expect(page.getByRole('separator', { name: '패널 너비' })).toBeVisible();
        await expect(page.locator('.project-workspace__pane-head')).toHaveCount(0);
        await expect(name).toBeVisible();
        await expect(page.getByPlaceholder('새 에이전트에게 지시')).toBeVisible();
      }
    });
  });
}

test('opens the project agent from its Ghost’s Work without duplicating it or moving its scope', async ({ page }) => {
  const seed = readRunState();
  const coding = await mockCodingSessions(page);
  await coding.patch({ repo: tmpdir(), cwd: tmpdir(), workId: seed.workDoneId, ghostId: seed.defaultGhostId });
  const { service } = await mockWorkbench(page, coding.creates);
  service.addAgent({ version: 0, sessionId: sampleSession.id, scopeId: null });
  await openScreen(page, {
    name: 'project work agent', route: state => `/scopes/${state.scopeId}?view=work`, waits: () => ['주간 보고 초안'],
    prepare: async page => {
      await page.route('**/api/state', async route => {
        const response = await route.fetch();
        const state: State = await response.json();
        await route.fulfill({ response, json: { ...state, works: state.works.map(work => work.id === seed.workDoneId ? { ...work, scopeId: seed.scopeId } : work) } });
      });
      const state = readRunState();
      await page.route(`**/api/works/${state.workDoneId}`, async route => {
        const response = await route.fetch();
        const detail: WorkDetail = await response.json();
        const old: CodingRun = {
          id: 'old-run', workId: state.workDoneId, session: 'default', pane: 'w79:pA', terminalId: 'term-1', agent: 'omp',
          checkout: '/test/repos/ghost', branch: 'fix/login', base: null, turn: 1, deliveredTurn: 1, state: 'settled',
          startedAt: state.fixedNow - 60_000, updatedAt: state.fixedNow, seenWorking: true, prompt: '로그인 확인', report: null, stopPending: false,
        };
        const current: CodingRun = {
          ...old, id: 'embedded-run', agent: 'ghost', session: `ghost:${sampleSession.id}`, pane: null, terminalId: null, state: 'working',
        };
        await route.fulfill({ response, json: { ...detail, work: { ...detail.work, scopeId: state.scopeId }, codingRuns: [old, current] } });
      });
    },
  }, 'light');
  await expect(page.getByRole('heading', { name: '작업 기록' })).toBeVisible();
  await expect(page.getByRole('link', { name: new RegExp(sampleSession.title) })).toHaveCount(0);
  await page.getByRole('button', { name: /주간 보고 초안/ }).click();
  const runs = page.getByRole('region', { name: '에이전트 실행' });
  const old = runs.getByRole('listitem').filter({ has: page.getByText('omp · fix/login', { exact: true }) });
  await expect(old).toBeVisible();
  await expect(old).toContainText('완료');
  await expect(old.getByRole('link')).toHaveCount(0);
  await runs.getByRole('link', { name: '에이전트 열기', exact: true }).click();
  await expect(page).toHaveURL(url => url.hash === `#/coding/${seed.scopeId}?session=${sampleSession.id}`);
  const agent = page.getByRole('region', { name: `에이전트: ${sampleSession.title}`, exact: true });
  await expect(agent).toBeVisible();
  await expect(page.getByRole('complementary', { name: '작업대 탐색' })).toHaveCount(0);
  await expect.poll(() => service.read().focus).toEqual({ scopeId: seed.scopeId, sessionId: sampleSession.id });
  await page.goBack();
  await expect(runs.getByRole('link', { name: '에이전트 열기' })).toBeVisible();
});

test('reviews staged and unstaged changes under the selected file without losing the file list', async ({ page }) => {
  const paths = ['src/header.ts', 'src/footer.ts'];
  await openScreen(page, { name: 'project changes', route: state => `/scopes/${state.scopeId}?view=work`, waits: () => ['git 변경'], prepare: async page => {
    await page.route('**/api/workbench/changes?*', route => {
      const path = new URL(route.request().url()).searchParams.get('path');
      return route.fulfill({ json: path ? { path, staged: `+staged ${path}`, unstaged: `+local ${path}`, truncated: false } :
        { branch: 'main', files: paths.map(path => ({ path, status: 'modified', additions: 2, deletions: 0 })), truncated: false } });
    });
  } }, 'light');
  await page.getByRole('button', { name: 'git 변경' }).click();
  const sheet = page.getByRole('dialog', { name: 'git 변경' });
  for (const path of paths) {
    const row = sheet.getByRole('listitem').filter({ has: page.getByRole('button', { name: new RegExp(path) }) });
    await row.getByRole('button').click();
    await expect(row.getByRole('region', { name: '스테이징된 변경' })).toContainText(`+staged ${path}`);
    await expect(row.getByRole('region', { name: '작업 폴더 변경' })).toContainText(`+local ${path}`);
    await expect(sheet.getByRole('article')).toHaveCount(1);
  }
  const last = sheet.getByRole('button', { name: /src\/footer\.ts/ });
  await last.click();
  await expect(last).toBeFocused();
  await expect(sheet.getByRole('article')).toHaveCount(0);
});
