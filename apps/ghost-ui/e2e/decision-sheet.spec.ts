import { expect, test } from '@playwright/test';
import type { Command, State } from '@ghost/contract';
import { readRunState } from './run-state';

// A response remains usable when the evidence is longer than the chat dock.
// The request under test is synthetic; no production decision is resolved.
test('docked decisions keep choices and direct answers reachable with long evidence', async ({ page }) => {
  const { baseUrl, defaultGhostId } = readRunState();
  const commands: Command[] = [];
  await page.route('**/api/state', async route => {
    const response = await route.fetch();
    const state: State = await response.json();
    const ghost = state.ghosts.find(item => item.id === defaultGhostId)!;
    await route.fulfill({ response, json: { ...state, decisions: [{
      id: 'long-question', kind: 'question', ghostId: ghost.id, conversationId: ghost.directConversationId,
      workId: null, effectId: null, state: 'pending', title: '어느 방향으로 진행할까요?',
      detail: ('검토한 근거와 차이를 확인합니다.\n\n').repeat(30), options: ['안전하게 진행', '범위를 넓혀 진행', '일단 보류'],
      proposal: { review: { recommend: 'answer', answer: '안전하게 진행', expiresAt: Date.now() + 30 * 60_000 } },
      answer: null, createdAt: Date.now(), resolvedAt: null,
    }] } });
  });
  await page.route('**/api/commands', async route => {
    commands.push(route.request().postDataJSON().command);
    await route.fulfill({ json: { ok: true } });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${baseUrl}/#/ghosts/${defaultGhostId}`);
  // Compact folds the dock to one summary row; the deck unfolds on that single tap.
  const fold = page.locator('.chat-decisions__row');
  await expect(fold).toHaveText(/확인 필요 1건/);
  // The row's subject is the question itself; the count and deadline only qualify it.
  await expect(fold.locator('.chat-decisions__lead')).toHaveText('어느 방향으로 진행할까요?');
  expect(await fold.locator('.chat-decisions__lead').evaluate(el => parseFloat(getComputedStyle(el).fontSize)))
    .toBeGreaterThan(await fold.locator('.chat-decisions__count').evaluate(el => parseFloat(getComputedStyle(el).fontSize)));
  await expect(fold).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('.decision')).toHaveCount(0);
  await fold.click();
  await expect(fold).toHaveAttribute('aria-expanded', 'true');
  const decision = page.locator('.decision');
  await expect.poll(async () => {
    const toggle = (await fold.boundingBox())!;
    const card = (await decision.boundingBox())!;
    return toggle.y >= card.y && toggle.y + toggle.height <= card.y + card.height;
  }).toBe(true);
  const first = decision.getByRole('button', { name: /안전하게 진행/ });
  await expect(first).toBeVisible();
  await expect(first).toBeInViewport();
  await first.click();
  await expect.poll(() => commands).toEqual([{ type: 'decision.resolve', decisionId: 'long-question', outcome: 'answer', answer: '안전하게 진행' }]);
  // A reload folds again: reviewing the deck is always one explicit tap away, never a state that approves.
  await page.reload();
  await expect(page.locator('.decision')).toHaveCount(0);
  await page.locator('.chat-decisions__row').click();
  await decision.locator('summary').filter({ hasText: '직접 답하기' }).click();
  await decision.getByLabel('답변', { exact: true }).fill('이번에는 범위를 줄여 주세요');
  await fold.click();
  await expect(decision.getByLabel('답변', { exact: true })).toBeHidden();
  await fold.click();
  await expect(decision.getByLabel('답변', { exact: true })).toHaveValue('이번에는 범위를 줄여 주세요');
  await decision.getByRole('button', { name: '답변 보내기' }).click();
  await expect.poll(() => commands.at(-1)).toEqual({ type: 'decision.resolve', decisionId: 'long-question', outcome: 'answer', answer: '이번에는 범위를 줄여 주세요' });
  await page.setViewportSize({ width: 1024, height: 640 });
  await page.reload();
  // Desktop keeps the deck expanded, with no fold row at all.
  await expect(page.locator('.chat-decisions__row')).toHaveCount(0);
  await expect(first).toBeInViewport();
  const body = decision.locator('.decision__body');
  expect(await body.evaluate(element => element.clientHeight > 0 && element.scrollHeight > element.clientHeight)).toBe(true);
  const responseBounds = (await decision.locator('.decision__response').boundingBox())!;
  const options = decision.locator('.decision__option');
  expect((await options.first().boundingBox())!.y).toEqual((await options.last().boundingBox())!.y);
  const cardBounds = (await decision.boundingBox())!;
  expect(cardBounds.height).toBeLessThanOrEqual(640 * .45 + 1);
  expect(responseBounds.y + responseBounds.height).toBeLessThanOrEqual(cardBounds.y + cardBounds.height);
  await body.press('End');
  await expect.poll(() => body.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
  await expect(decision.getByRole('heading')).toBeInViewport({ ratio: 1 });
  await expect(first).toBeInViewport({ ratio: 1 });
  await expect(decision.locator('.decision__review-auto')).toBeInViewport();
  await expect(decision.locator('summary').filter({ hasText: '직접 답하기' })).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('empty Ghost chat aligns suggestions, the decision deck and composer through resizing', async ({ page }) => {
  const { baseUrl, researchGhostId } = readRunState();
  await page.route('**/api/state', async route => {
    const response = await route.fetch();
    const state: State = await response.json();
    const ghost = state.ghosts.find(item => item.id === researchGhostId)!;
    await route.fulfill({ response, json: { ...state, decisions: [{
      id: 'long-question', kind: 'question', ghostId: ghost.id, conversationId: ghost.directConversationId,
      workId: null, effectId: null, state: 'pending', title: '어느 방향으로 진행할까요?',
      detail: ('검토한 근거와 차이를 확인합니다.\n\n').repeat(30), options: ['안전하게 진행', '범위를 넓혀 진행', '일단 보류'],
      proposal: { review: { recommend: 'answer', answer: '안전하게 진행', expiresAt: Date.now() + 30 * 60_000 } },
      answer: null, createdAt: Date.now(), resolvedAt: null,
    }, {
      id: 'next-question', kind: 'question', ghostId: ghost.id, conversationId: ghost.directConversationId,
      workId: null, effectId: null, state: 'pending', title: '검토가 끝난 뒤 어느 프로젝트에 결과를 남길까요?',
      detail: '', options: [], proposal: null, answer: null, createdAt: Date.now() + 1, resolvedAt: null,
    }] } });
  });
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto(`${baseUrl}/#/ghosts/${researchGhostId}`);
  const deck = page.locator('.chat-decisions');
  const column = page.locator('.ghost-conversation__dock > .ghost-conversation__column');
  const suggestions = page.getByRole('group', { name: '대화 시작 제안' });
  const composer = column.locator('.ghost-composer');
  const expectInColumn = async () => {
    await expect.poll(async () => {
      const [card, starters, input] = await Promise.all([
        deck.boundingBox(), suggestions.boundingBox(), composer.boundingBox(),
      ]);
      return Boolean(card && starters && input &&
        Math.abs(starters.x - input.x) <= 1 && Math.abs(starters.width - input.width) <= 1 &&
        Math.abs(card.x - input.x) <= 1 && Math.abs(card.width - input.width) <= 1 &&
        card.y + card.height <= input.y + 1);
    }).toBe(true);
  };
  const decision = page.locator('.decision');
  await expect(decision).toBeVisible();
  await expect(deck).toHaveCount(1);
  await expectInColumn();
  // Paging stays outside the evidence scroller, and never cuts off a long card's response.
  await expect(decision.getByRole('button', { name: /안전하게 진행/ })).toBeInViewport({ ratio: 1 });
  expect(await deck.locator('.chat-decisions__body').evaluate(node => node.scrollHeight - node.clientHeight)).toBe(0);
  // Direct chat renders its identity and controls in the shared window title bar.
  const titleBar = page.getByRole('banner');
  await expect(titleBar.getByRole('button', { name: '연구원 프로필 열기' })).toBeVisible();
  await expect.poll(async () => {
    const card = await deck.boundingBox();
    const bar = await titleBar.boundingBox();
    return card && bar ? Math.round(card.y - (bar.y + bar.height)) : Number.NaN;
  }).toBeGreaterThanOrEqual(-1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await deck.getByRole('button', { name: '다음 항목' }).click();
  await expect(decision.getByRole('heading', { name: '검토가 끝난 뒤 어느 프로젝트에 결과를 남길까요?' })).toBeVisible();
  await deck.getByRole('button', { name: '이전 항목' }).click();
  // An open answer keeps its text and focus through the resize round trip.
  await decision.locator('summary').filter({ hasText: '직접 답하기' }).click();
  const answer = decision.getByLabel('답변', { exact: true });
  const draft = '리사이즈한 뒤에도 이 답변이 그대로 남아 있어야 합니다';
  await answer.fill(draft);
  await expect(answer).toBeFocused();
  await page.setViewportSize({ width: 1024, height: 900 });
  await expect(deck).toHaveCount(1);
  await expect(answer).toHaveValue(draft);
  await expect(answer).toBeFocused();
  await expectInColumn();
  await page.setViewportSize({ width: 1600, height: 900 });
  await expect(answer).toHaveValue(draft);
  await expect(answer).toBeFocused();
  await expectInColumn();

  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('.chat-decisions__row').click();
  const custom = decision.locator('details.decision__custom');
  if (!(await custom.evaluate(el => el.hasAttribute('open')))) await custom.locator('summary').click();
  await answer.fill(draft);
  const touch = await page.context().newCDPSession(page);
  await touch.send('Emulation.setTouchEmulationEnabled', { enabled: true });
  const swipeHeading = async (dx: number, dy = 0) => {
    const heading = decision.locator('.decision__title');
    await heading.scrollIntoViewIfNeeded();
    const box = (await heading.boundingBox())!;
    const x = box.x + box.width / 2, y = box.y + box.height / 2;
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + dx, y: y + dy }] });
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  };
  await swipeHeading(-90);
  await expect(answer).toHaveValue(draft);
  await answer.fill('');
  await swipeHeading(-10, 50);
  await expect(decision).toHaveAccessibleName('어느 방향으로 진행할까요?');
  await swipeHeading(-90);
  await expect(decision).toHaveAccessibleName('검토가 끝난 뒤 어느 프로젝트에 결과를 남길까요?');
  await swipeHeading(90);
  await expect(decision).toHaveAccessibleName('어느 방향으로 진행할까요?');
});
