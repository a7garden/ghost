import { expect, test, type Page } from '@playwright/test';
import type { Command } from '@ghost/contract';
import { openScreen } from './visual';

function command(page: Page, command: Command) {
  return page.evaluate(async command => {
    const response = await fetch('/api/commands', {
      method: 'POST', headers: { authorization: `Bearer ${window.__GHOST_TOKEN__}`, 'content-type': 'application/json' },
      body: JSON.stringify({ requestId: crypto.randomUUID(), command }),
    });
    const result = await response.json();
    if (!response.ok || !result.ok) throw new Error(`Project command failed: ${JSON.stringify(result.error)}`);
    return result.result as { scopeId: string };
  }, command);
}

test('a project restores its own ordered tabs and nested conversation panels', async ({ page }, info) => {
  test.setTimeout(20_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  const state = await openScreen(page, { name: 'projects', route: seed => `/scopes/${seed.scopeId}`, waits: () => ['세 가지 요청'] }, 'light');
  const secondName = '패널 분할 검증';
  const { scopeId: secondId } = await command(page, { type: 'scope.create', name: secondName, paths: [], ghostId: state.scribeGhostId });
  try {
    const nav = page.getByRole('navigation', { name: '프로젝트 내용' });
    const conversation = nav.getByRole('button', { name: '대화', exact: true });
    const review = nav.getByRole('button', { name: '검토', exact: true });
    const firstPath = `${state.baseUrl}/#/scopes/${state.scopeId}`;
    const secondPath = `${state.baseUrl}/#/scopes/${secondId}`;

    await nav.getByRole('button', { name: '새 탭', exact: true }).click();
    await page.getByRole('textbox', { name: '탭 이름' }).fill('검토');
    await page.getByRole('button', { name: '탭 만들기', exact: true }).click();
    await expect(review).toHaveAttribute('aria-current', 'page');
    await nav.getByRole('button', { name: '검토 탭 메뉴', exact: true }).click();
    await page.getByRole('button', { name: '왼쪽으로 이동', exact: true }).click();
    await expect(nav.getByRole('button', { name: /^(검토|대화)$/ })).toHaveText(['검토', '대화']);

    const firstPanel = page.getByRole('button', { name: /^패널 메뉴: 비행 기록/ });
    const otherPanel = page.getByRole('button', { name: /^패널 메뉴: 패널 분할 검증/ });
    const firstMenu = page.getByRole('dialog', { name: /^패널 메뉴: 비행 기록/ });
    const otherMenu = page.getByRole('dialog', { name: /^패널 메뉴: 패널 분할 검증/ });
    await firstPanel.click();
    await firstMenu.getByRole('button', { name: '오른쪽에 패널 열기', exact: true }).click();
    await firstMenu.getByRole('button', { name: secondName, exact: true }).click();
    await otherPanel.click();
    await otherMenu.getByRole('button', { name: '아래쪽에 패널 열기', exact: true }).click();
    await otherMenu.getByRole('button', { name: '비행 기록', exact: true }).click();
    await expect(firstPanel).toHaveCount(2);
    await expect(page).toHaveURL(firstPath);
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
    await sidebar.getByRole('button', { name: secondName, exact: true }).click();
    await expect(page).toHaveURL(secondPath);
    await expect(conversation).toHaveAttribute('aria-current', 'page');
    await expect(review).toHaveCount(0);
    await sidebar.getByRole('button', { name: '비행 기록', exact: true }).click();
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
    const preview = page.getByRole('region', { name: '비행 기록', exact: true });
    await expect(preview).toBeVisible();
    const landing = (await preview.boundingBox())!;
    await page.mouse.move(landing.x + landing.width - 20, landing.y + landing.height / 2, { steps: 12 });
    await page.mouse.move(landing.x + landing.width - 21, landing.y + landing.height / 2);
    await page.mouse.up();
    await expect(conversation).toHaveAttribute('aria-current', 'page');
    await expect(otherPanel).toBeVisible();
    const strip = nav.getByRole('group', { name: '대화 탭', exact: true });
    const tail = (await strip.boundingBox())!;
    await otherPanel.dragTo(strip, { targetPosition: { x: tail.width - 20, y: tail.height / 2 } });
    await expect(nav.getByRole('button', { name: secondName, exact: true })).toHaveAttribute('aria-current', 'page');
    await expect(otherPanel).toBeVisible();
  } finally {
    await command(page, { type: 'scope.delete', scopeId: secondId });
  }
});

test('a project tab opens in its own window and returns at the chosen slot', async ({ page }, info) => {
  test.setTimeout(20_000);
  const state = await openScreen(page, { name: 'projects', route: seed => `/scopes/${seed.scopeId}`, waits: () => ['세 가지 요청'] }, 'light');
  const nav = page.getByRole('navigation', { name: '프로젝트 내용' });
  const tab = (surface: Page, name: string) => surface.getByRole('group', { name: '대화 탭', exact: true }).getByRole('button', { name, exact: true });
  const divider = (surface: Page) => surface.getByRole('separator', { name: '패널 너비', exact: true });

  await nav.getByRole('button', { name: '새 탭', exact: true }).click();
  await page.getByRole('textbox', { name: '탭 이름' }).fill('별도 검토');
  await page.getByRole('button', { name: '탭 만들기', exact: true }).click();
  await page.getByRole('button', { name: '패널 메뉴: 비행 기록', exact: true }).click();
  const menu = page.getByRole('dialog', { name: /^패널 메뉴:/ });
  await menu.getByRole('button', { name: '오른쪽에 패널 열기', exact: true }).click();
  await menu.getByRole('button', { name: '비행 기록', exact: true }).click();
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
  await expect(page).toHaveURL(`${state.baseUrl}/#/scopes/${state.scopeId}`);
  await expect(tab(page, '별도 검토')).toHaveAttribute('aria-current', 'page');
  await expect(divider(page)).toHaveAttribute('aria-valuenow', ratio!);

  await page.evaluate(() => { window.open = () => null; });
  await nav.getByRole('button', { name: '별도 검토 탭 메뉴', exact: true }).click();
  await page.getByRole('button', { name: '새 창으로 분리', exact: true }).click();
  await expect(page.getByRole('button', { name: /새 창을 열지 못했어요/ })).toHaveAttribute('title', /팝업이 차단됐습니다/);
  await expect(tab(page, '별도 검토')).toBeVisible();
  await expect(tab(page, '별도 검토')).toHaveAttribute('aria-current', 'page');
  await expect(divider(page)).toHaveAttribute('aria-valuenow', ratio!);
});
