import { expect, test } from '@playwright/test';
import { readRunState } from './run-state';

for (const width of [1440, 390]) test(`opens Ghost conversation directly at ${width}px`, async ({ page }) => {
  const run = readRunState();
  await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
  await page.goto(run.baseUrl);
  const chat = page.getByRole('region', { name: '도우미와 대화' });
  await expect(chat).toBeVisible();
  await expect(chat.getByText('이번 주에는 세 가지 요청이 들어왔어요.', { exact: false })).toBeVisible();
  await expect(page.getByRole('heading', { name: '홈', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Ghost 추가', exact: true })).toHaveCount(0);
  const input = chat.getByRole('combobox', { name: '도우미에게 메시지' });
  await expect(input).toBeEnabled();
  await expect(page.getByRole('button', { name: '새 대화', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: width === 390 ? '모아보기' : '전체 대화 기록', exact: true }).click();
  await expect(page.getByRole('heading', { name: '대화 기록' })).toBeVisible();
  await page.getByRole('list', { name: '대화 기록' }).getByRole('link', { name: /방향 점검/ }).click();
  await expect(page).toHaveURL(new RegExp(`conversation=${run.conversationB}$`));
  await expect(chat.getByText('새 조사를 시작하기 전에', { exact: false })).toBeVisible();
  await page.goto(`${run.baseUrl}/#/ghosts/${run.defaultGhostId}`);
  await expect(page).toHaveURL(/#\/$/);
  await expect(chat).toBeVisible();
});

test('dispatches work without an assignee and opens the same result after reload', async ({ page }) => {
  const run = readRunState();
  await page.goto(`${run.baseUrl}/#/work?new=1`);
  const form = page.getByRole('form', { name: '일 맡기기' });
  await expect(form.getByRole('combobox', { name: '맡길 Ghost' })).toHaveCount(0);
  await form.getByRole('textbox', { name: '제목' }).fill('단일 실행 검증');
  await form.getByRole('combobox', { name: '할 일' }).fill('MEDIC-COMPLETE 합성 결과를 남겨 줘.');
  await form.getByRole('button', { name: '일 맡기기' }).click();
  await expect(page.getByRole('heading', { name: '단일 실행 검증' })).toBeVisible();
  await expect(page.getByText('요청한 문서를 작성해 결과로 남겼어요.', { exact: false })).toBeVisible();
  const url = page.url();
  await page.reload();
  await expect(page).toHaveURL(url);
  await expect(page.getByRole('heading', { name: '단일 실행 검증' })).toBeVisible();
});
