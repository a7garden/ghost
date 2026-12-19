import { expect, test } from '@playwright/test';
import { readRunState } from './run-state';

test('project geometry arrives from the Host and survives reload', async ({ page }) => {
  await page.goto(readRunState().baseUrl);
  const icon = page.getByRole('button', { name: '비행 기록', exact: true }).locator('svg.project-art');
  await expect(icon.locator('path')).toHaveCount(3);
  await page.reload();
  await expect(icon.locator('path').first()).toHaveAttribute('d', 'M5 30 L58 6 L41 57 L26 41 Z');
});

test('settings overlay preserves the conversation node, draft, scroll and opener across tab changes', async ({ page }) => {
  await page.goto(readRunState().baseUrl);
  const draft = page.getByRole('combobox', { name: '도우미에게 메시지' });
  await draft.fill('설정을 보고 이어서 작성');
  const input = await draft.elementHandle();
  const transcript = page.locator('.ghost-conversation__transcript').first();
  const position = await transcript.evaluate(el => (el.scrollTop = 0, el.scrollTop));
  const open = page.getByRole('button', { name: '설정', exact: true });
  await open.click();
  const modal = page.getByRole('dialog', { name: '설정', exact: true });
  await expect(modal).toBeFocused();
  await expect(modal).toHaveCSS('width', '740px');
  const rail = modal.getByRole('navigation', { name: '설정 항목' });
  await expect(rail).toHaveCSS('width', '190px');
  await expect(rail.getByRole('tab')).toHaveCount(7);
  await rail.getByRole('button', { name: '고급' }).click();
  await expect(rail.getByRole('tab', { name: '업데이트' })).toBeVisible();
  await expect(rail).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  for (const name of ['일반', '모델', '승인', '기기']) {
    await expect(rail.getByRole('tab', { name, exact: true })).toHaveText(name);
  }
  await modal.getByRole('tab', { name: '일반', exact: true }).click();
  await expect(modal.getByRole('radiogroup', { name: '테마' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(modal).toHaveCount(0);
  await expect(open).toBeFocused();
  expect(await input!.evaluate(el => el.isConnected)).toBe(true);
  await expect(draft).toHaveValue('설정을 보고 이어서 작성');
  await expect(transcript).toHaveJSProperty('scrollTop', position);
  await page.keyboard.press('Control+,');
  await expect(modal).toBeVisible();
  await page.goBack();
  await expect(modal).toHaveCount(0);
  await expect(draft).toHaveValue('설정을 보고 이어서 작성');
});

test('narrow settings has a single pane and keeps the search on return', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(readRunState().baseUrl + '/#/settings');
  const modal = page.getByRole('dialog');
  const search = modal.getByRole('searchbox', { name: '설정 찾기' });
  await expect(modal.getByRole('button', { name: '일반', exact: true })).toHaveText('일반');
  await search.fill('승인 규칙');
  const row = modal.getByRole('button', { name: '승인 규칙', exact: true });
  await expect(row).toHaveText('승인 규칙');
  await row.click();
  await expect(search).toBeHidden();
  await expect(modal.getByRole('link', { name: '승인 규칙' })).toHaveAttribute('aria-current', 'page');
  await modal.getByRole('button', { name: '설정 목록으로' }).click();
  await expect(search).toHaveValue('승인 규칙');
  await expect(row).toBeFocused();
  await modal.getByRole('button', { name: '설정 닫기' }).click();
  await expect(page.getByRole('region', { name: '도우미와 대화' })).toBeVisible();
});
