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

test('a deep-linked decision keeps its evidence and answer when the sidebar narrows the page', async ({ page }) => {
  const { baseUrl, questionDecisionId } = readRunState();
  await page.setViewportSize(wide);
  await page.goto(`${baseUrl}/#/inbox?decision=${questionDecisionId}`);
  const deck = page.getByRole('region', { name: '확인 필요' });
  await expect(deck.getByRole('article', { name: '어떤 항목부터 조사할까요?' })).toBeVisible();
  await deck.getByText('직접 답하기', { exact: true }).click();
  const field = deck.getByRole('textbox', { name: '답변' });
  await field.fill('직접 쓴 응답 초안');
  await page.setViewportSize(sidebarCrowdsContent);
  await expect(field).toHaveValue('직접 쓴 응답 초안');
  await expect(deck.getByRole('article')).toHaveCount(1);
  await expect(deck.getByRole('button', { name: '다음 결정' })).toBeVisible();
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
