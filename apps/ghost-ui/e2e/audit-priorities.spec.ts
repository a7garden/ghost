import { expect, test } from '@playwright/test';
import { readRunState } from './run-state';

const workTitle = '회의 메모 요약';

test('running the work command moves keyboard focus into the draft', async ({ page }) => {
  const { baseUrl } = readRunState();
  await page.goto(baseUrl);
  const searchButton = page.getByRole('button', { name: '명령 검색', exact: true });
  await searchButton.press('Enter');
  const searchInput = page.getByRole('dialog').getByRole('combobox');
  await expect(searchInput).toBeFocused();
  await searchInput.press('Escape');
  await expect(searchButton).toBeFocused();
  await searchButton.press('Enter');
  await searchInput.fill('일 맡기기');
  await searchInput.press('Enter');
  const draft = page.getByRole('form', { name: '일 맡기기', exact: true });
  await expect(draft.getByRole('combobox', { name: '맡길 Ghost', exact: true })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(draft.getByRole('textbox', { name: '제목', exact: true })).toBeFocused();
});

test('dismissing work cancellation restores focus without settling the result', async ({ page }) => {
  const { baseUrl, workLiveId } = readRunState();
  await page.goto(`${baseUrl}/#/work/${workLiveId}`);
  const trigger = page.getByRole('button', { name: '취소', exact: true });
  const dialog = page.getByRole('dialog', { name: '맡긴 일 취소' });
  for (const dismiss of ['escape', 'button'] as const) {
    await trigger.press('Enter');
    await expect(dialog).toBeVisible();
    if (dismiss === 'escape') await page.keyboard.press('Escape');
    else await dialog.getByRole('button', { name: '닫기', exact: true }).and(page.locator('[data-slot="button"]')).click();
    await expect(dialog).toBeHidden();
    await expect(trigger).toBeFocused();
    const result = page.getByRole('article', { name: workTitle });
    await expect(result.getByRole('button', { name: '결과 수용', exact: true })).toBeVisible();
  }
});

test('home and inbox previews name the work without exposing its UUID', async ({ page }) => {
  const { baseUrl, workDoneId } = readRunState();
  await page.goto(baseUrl);
  for (const screen of ['home', 'inbox']) {
    if (screen === 'inbox') await page.getByRole('region', { name: '소식' }).getByRole('link', { name: '소식' }).click();
    const preview = page.getByRole('region', { name: '소식' }).getByText(/보고 확인했어요/);
    await expect(preview).toContainText('결과(주간 보고 초안)는 맡긴 일에서 볼 수 있어요.');
    await expect(preview).not.toContainText(workDoneId);
  }
});
