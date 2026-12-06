import { expect, test } from '@playwright/test';
import { readRunState } from './run-state';

for (const width of [1280, 390]) test(`home opens a single decision and returns without losing a draft (${width}px)`, async ({ page }) => {
  const { baseUrl, questionDecisionId } = readRunState();
  await page.setViewportSize({ width, height: 844 });
  await page.goto(`${baseUrl}/#/`);
  const home = page.getByRole('main');
  await expect(home.getByRole('heading', { name: '홈', exact: true })).toBeVisible();
  const composer = home.getByRole('textbox', { name: '도우미에게 메시지' });
  await composer.fill('홈에 남겨 둘 초안');
  await home.getByRole('link', { name: '확인할 일', exact: true }).click();
  await expect(page).toHaveURL(`${baseUrl}/#/inbox?decision=${questionDecisionId}`);
  const deck = home.getByRole('region', { name: '확인 필요' });
  await expect(deck.getByRole('article')).toHaveCount(1);
  await expect(deck.getByRole('heading', { name: '어떤 항목부터 조사할까요?' })).toBeVisible();
  await deck.getByRole('button', { name: '다음 결정' }).click();
  await expect(deck.getByRole('heading', { name: '회의 메모 요약' })).toBeVisible();
  await deck.getByRole('button', { name: '이전 결정' }).click();
  await expect(page).toHaveURL(`${baseUrl}/#/inbox?decision=${questionDecisionId}`);
  await deck.getByRole('button', { name: '나중에', exact: true }).click();
  await expect(deck.getByRole('heading', { name: '회의 메모 요약' })).toBeVisible();
  await home.getByRole('region', { name: '나중에', exact: true }).getByRole('button', { name: /어떤 항목부터 조사할까요/ }).click();
  await home.getByRole('button', { name: '지금 보기' }).click();
  await expect(deck.getByRole('heading', { name: '어떤 항목부터 조사할까요?' })).toBeVisible();
  await page.goBack();
  await expect(composer).toHaveValue('홈에 남겨 둘 초안');
  await expect.poll(() => home.evaluate(element => element.scrollWidth - element.clientWidth)).toBe(0);
});

test('moves, resizes, hides and restores widgets across reload', async ({ page }) => {
  await page.goto(`${readRunState().baseUrl}/#/`);
  const grid = page.locator('.home__grid');
  const order = () => grid.locator('[data-widget]').evaluateAll(items => items.map(item => item.getAttribute('data-widget')));
  await page.getByRole('button', { name: '위젯 편집' }).click();
  const moveButton = page.getByRole('button', { name: '맡긴 일 위젯 앞으로' });
  await moveButton.press('Enter');
  await expect.poll(order).toEqual(['work', 'review', 'projects', 'news']);
  await expect(moveButton).toBeFocused();
  await grid.locator('[data-widget="work"] .home-widget__handle').dragTo(grid.locator('[data-widget="review"] h2'));
  await expect.poll(order).toEqual(['review', 'work', 'projects', 'news']);
  await moveButton.click();
  await page.getByRole('button', { name: '맡긴 일 위젯 넓게' }).click();
  await page.getByRole('button', { name: '소식 위젯 숨기기' }).click();
  await expect(page.getByRole('button', { name: '소식 위젯 추가' })).toBeFocused();
  await page.getByRole('button', { name: '완료', exact: true }).click();
  await page.reload();
  await expect.poll(order).toEqual(['work', 'review', 'projects']);
  await expect(grid.locator('[data-widget="work"]')).toHaveAttribute('data-wide', 'true');
  await page.getByRole('button', { name: '위젯 편집' }).click();
  await page.getByRole('button', { name: '소식 위젯 추가' }).click();
  await expect.poll(order).toEqual(['work', 'review', 'projects', 'news']);
  await page.getByRole('button', { name: '기본 배치' }).click();
  await expect.poll(order).toEqual(['review', 'work', 'projects', 'news']);
});

test('home sends ordinary text to the existing main conversation via the outbox', async ({ page }) => {
  const { baseUrl, conversationA, defaultGhostId } = readRunState();
  const commands: unknown[] = [];
  await page.route('**/api/commands', async route => {
    const { command } = route.request().postDataJSON();
    if (command.type !== 'message.send') return route.continue();
    commands.push(command);
    await route.fulfill({ json: { ok: true, result: {} } });
  });
  await page.goto(`${baseUrl}/#/`);
  await page.getByRole('textbox', { name: '도우미에게 메시지' }).fill('홈에서 보낸 짧은 메시지');
  await page.getByRole('button', { name: '메시지 보내기' }).click();
  await expect(page).toHaveURL(`${baseUrl}/#/ghosts/${defaultGhostId}`);
  await expect.poll(() => commands).toEqual([{ type: 'message.send', conversationId: conversationA, text: '홈에서 보낸 짧은 메시지', scopeId: null }]);
});

test.describe('touch', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  test('horizontal swipe turns the card without answering it', async ({ page }) => {
    const { baseUrl, questionDecisionId } = readRunState();
    await page.goto(`${baseUrl}/#/`);
    await page.getByRole('main').getByRole('link', { name: '확인할 일' }).tap();
    await expect(page).toHaveURL(`${baseUrl}/#/inbox?decision=${questionDecisionId}`);
    const title = page.locator('.inbox__evidence .decision__title');
    await expect(title).toHaveText('어떤 항목부터 조사할까요?');
    const box = (await title.boundingBox())!;
    const session = await page.context().newCDPSession(page);
    const y = Math.round(box.y + box.height / 2);
    const finger = (x: number) => [{ x, y }];
    await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: finger(230) });
    await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: finger(190) });
    await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: finger(105) });
    await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect(title).toHaveText('회의 메모 요약');
    await page.getByRole('button', { name: '이전 결정' }).tap();
    await expect(title).toHaveText('어떤 항목부터 조사할까요?');
  });
});
