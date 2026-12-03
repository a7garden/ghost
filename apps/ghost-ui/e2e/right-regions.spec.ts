import { expect, test } from '@playwright/test';
import { readRunState } from './run-state';

const wide = { width: 1440, height: 900 };
const sidebarCrowdsContent = { width: 980, height: 900 };

test('the thread becomes the only chat surface when docked columns no longer fit', async ({ page }) => {
  const { baseUrl, defaultGhostId } = readRunState();
  await page.setViewportSize(wide);
  await page.goto(`${baseUrl}/#/ghosts/${defaultGhostId}`);
  const transcript = page.getByRole('region', { name: '도우미와 대화', exact: true });
  const row = transcript.locator('.thread-card > button').filter({ hasText: '회의 메모 요약' }).first();
  await row.click();
  const thread = page.getByRole('complementary', { name: '스레드: 회의 메모 요약' });
  await expect(thread).toBeFocused();
  await expect(transcript).toBeVisible();
  await page.setViewportSize(sidebarCrowdsContent);
  await expect(transcript).toHaveCount(0);
  await expect(thread.getByRole('heading', { name: '회의 메모 요약', exact: true }).first()).toBeVisible();
  await thread.getByRole('button', { name: '스레드 닫기', exact: true }).press('Escape');
  await expect(thread).toHaveCount(0);
  await expect(row).toBeFocused();
});

test('the home review and composer stay inside their column beside recent activity', async ({ page }) => {
  const { baseUrl, questionDecisionId } = readRunState();
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`${baseUrl}/#/`);
  const review = page.getByRole('region', { name: '확인 필요', exact: true });
  const activity = page.getByRole('complementary', { name: '최근 활동' });
  await expect(review).toBeVisible();
  await expect(activity).toBeVisible();
  await expect.poll(async () => {
    const composer = await page.locator('.home .handoff').boundingBox();
    const rail = await activity.boundingBox();
    return composer && rail ? rail.x - composer.x - composer.width : -1;
  }).toBeGreaterThan(0);
  await page.setViewportSize(sidebarCrowdsContent);
  await review.getByRole('button', { name: /어떤 항목부터 조사할까요/ }).click();
  await expect(page).toHaveURL(`${baseUrl}/#/inbox?decision=${questionDecisionId}`);
});

test('inbox moves the current decision to a full view when the sidebar leaves too little space', async ({ page }) => {
  const { baseUrl, questionDecisionId } = readRunState();
  await page.setViewportSize(wide);
  await page.goto(`${baseUrl}/#/inbox?decision=${questionDecisionId}`);
  const evidence = page.getByRole('region', { name: '결정 상세' });
  await expect(evidence.getByRole('button', { name: '나중에', exact: true })).toBeVisible();
  const title = evidence.getByRole('heading', { name: /어떤 항목부터 조사할까요/ });
  const later = evidence.getByRole('button', { name: '나중에', exact: true });
  await expect.poll(async () => {
    const question = await title.boundingBox();
    const button = await later.boundingBox();
    return question && button ? Math.abs(question.y - button.y) : Number.POSITIVE_INFINITY;
  }).toBeLessThan(2);
  await expect(page.getByRole('heading', { name: '확인 필요', exact: true })).toBeVisible();
  await page.setViewportSize(sidebarCrowdsContent);
  await expect(page.getByRole('heading', { name: '확인 필요', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /속도 지표/ })).toBeVisible();
  await page.getByRole('button', { name: '확인할 일 목록으로' }).click();
  const row = page.getByRole('main').getByRole('button', { name: /어떤 항목부터 조사할까요.*연구원/ });
  await row.click();
  await expect(page.getByRole('button', { name: /속도 지표/ })).toBeVisible();
  await page.getByRole('button', { name: '확인할 일 목록으로' }).click();
  await expect(row).toBeFocused();
});

test('the document keeps a draft when changing between split and full-width reading', async ({ page }) => {
  const { baseUrl, scopeId } = readRunState();
  await page.setViewportSize(wide);
  await page.goto(`${baseUrl}/#/scopes/${scopeId}?view=documents`);
  const index = page.getByRole('region', { name: '저장된 문서' });
  const row = index.getByRole('button', { name: '비행 기록 노트', exact: true });
  await expect(row).toHaveAttribute('aria-current', 'true');
  const title = page.getByRole('textbox', { name: '제목', exact: true });
  await title.fill('비행 기록 노트 초안');
  await expect(page.getByRole('button', { name: '저장', exact: true })).toBeEnabled();
  await page.setViewportSize(sidebarCrowdsContent);
  await expect(index).toHaveCount(0);
  await expect(title).toHaveValue('비행 기록 노트 초안');
  await page.getByRole('button', { name: '수정 취소', exact: true }).click();
  await expect(row).toBeFocused();
  await row.click();
  await expect(title).toHaveValue('비행 기록 노트');
});
