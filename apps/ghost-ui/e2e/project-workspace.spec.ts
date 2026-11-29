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
