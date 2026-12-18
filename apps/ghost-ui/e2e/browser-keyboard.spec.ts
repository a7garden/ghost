import { expect, test } from '@playwright/test';
import type { BrowserInput } from '../src/host/client';
import { mockBrowserLiveStream, releaseBrowserFrame } from './iphone-fixtures';
import { readRunState } from './run-state';

test('live browser keeps keyboard input on the clicked page, including Korean composition', async ({ page }) => {
  const { baseUrl, conversationA, defaultGhostId } = readRunState();
  const inputs: BrowserInput[] = [];
  let holdResize = false;
  let pending: Extract<BrowserInput, { type: 'viewport' }> | undefined;
  await mockBrowserLiveStream(page, conversationA);
  await page.route('**/api/browser/sessions', route => route.fulfill({ json: { sessions: [{
    conversationId: conversationA, ghostId: defaultGhostId, engine: 'chrome', headed: false, handoffDecisionId: null,
  }] } }));
  await page.route('**/api/browser/sessions/*/input', async route => {
    const input: BrowserInput = route.request().postDataJSON();
    await route.fulfill({ json: { ok: true } });
    if (input.type === 'viewport') {
      if (holdResize) pending = input;
      else await releaseBrowserFrame(page, input);
    } else if (input.type !== 'mouse' || input.event !== 'move') inputs.push(input);
  });
  await page.goto(`${baseUrl}/#/ghosts/${defaultGhostId}`);
  await page.getByRole('button', { name: '브라우저 화면', exact: true }).click();
  const canvas = page.getByRole('img', { name: /클릭해 조작/ });
  await expect.poll(() => page.evaluate(() => '__releaseBrowserFrame' in window)).toBe(true);
  await releaseBrowserFrame(page, await canvas.evaluate(el => ({ width: el.clientWidth, height: el.clientHeight })));
  await expect(page.getByRole('button', { name: '새로고침', exact: true })).toBeEnabled();

  // Do not use locator.press/fill: they refocus the keyboard field, hiding a lost focus after mousedown.
  await canvas.click({ position: { x: 80, y: 60 } });
  await page.keyboard.press('a');
  await page.keyboard.press('Backspace');
  await expect.poll(() => inputs, { timeout: 3000 }).toMatchObject([
    { type: 'mouse', event: 'down' }, { type: 'mouse', event: 'up' },
    { type: 'key', event: 'down', code: 'KeyA', text: 'a', keyCode: 65 },
    { type: 'key', event: 'up', code: 'KeyA' },
    { type: 'key', event: 'down', key: 'Backspace' }, { type: 'key', event: 'up', key: 'Backspace' },
  ]);

  // The invisible IME field must not intercept the page's center pixel.
  const beforeComposition = inputs.length;
  await canvas.click();
  const field = page.getByRole('textbox', { name: '브라우저에 입력', exact: true });
  await expect(field).toBeFocused();
  const cdp = await page.context().newCDPSession(page);
  for (const text of ['ㅎ', '하', '한']) {
    await cdp.send('Input.imeSetComposition', { text, selectionStart: 1, selectionEnd: 1 });
  }
  await cdp.send('Input.insertText', { text: '한' });
  await cdp.detach();
  await page.keyboard.press('Enter');
  await expect.poll(() => inputs.slice(beforeComposition)).toMatchObject([
    { type: 'mouse', event: 'down' }, { type: 'mouse', event: 'up' },
    { type: 'text', text: '한' },
    { type: 'key', event: 'down', key: 'Enter' }, { type: 'key', event: 'up', key: 'Enter' },
  ]);

  // Resizing the pane (e.g. when an alert clears) must not require another click.
  holdResize = true;
  const size = page.viewportSize()!;
  await page.setViewportSize({ width: size.width, height: size.height + 80 });
  await expect.poll(() => pending).toBeDefined();
  await expect(field).toBeFocused();
  await expect(field).not.toBeEditable();
  await releaseBrowserFrame(page, pending!);
  await expect(field).toBeEditable();
  await page.keyboard.press('Space');
  await expect.poll(() => inputs.slice(-2)).toMatchObject([
    { type: 'key', event: 'down', code: 'Space', text: ' ' },
    { type: 'key', event: 'up', code: 'Space' },
  ]);
});
