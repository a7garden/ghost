import { expect, test } from '@playwright/test';
import type { BrowserInput } from '../src/host/client';
import { mockBrowserLiveStream, releaseBrowserFrame } from './iphone-fixtures';
import { readRunState } from './run-state';

test('a remote Mac tab keeps its source size and search returns to the same interactive frame', async ({ page }, info) => {
  const { baseUrl, conversationA, defaultGhostId } = readRunState();
  await mockBrowserLiveStream(page, conversationA, { url: 'https://example.test/', title: '미리보기' });
  const inputs: BrowserInput[] = [];
  await page.route('**/api/browser/sessions', route => route.fulfill({ json: { sessions: [{
    conversationId: conversationA, ghostId: defaultGhostId, embedded: true,
  }] } }));
  await page.route('**/api/browser/sessions/*/input', route => {
    inputs.push(route.request().postDataJSON());
    return route.fulfill({ json: { ok: true } });
  });
  await page.route('**/api/browser/sessions/*/search', route => route.fulfill({ json: [
    { title: '검색 결과 예시', snippet: '페이지로 돌아가기', url: 'https://example.test/result' },
  ] }));
  await page.goto(baseUrl);
  await page.getByRole('button', { name: '작업 화면', exact: true }).click();
  const address = page.getByRole('textbox', { name: '웹 주소' });
  await expect(address).toHaveValue('https://example.test/');
  const header = page.locator('.browser-dock > header');
  await expect(header.getByRole('textbox', { name: '웹 주소' })).toHaveCount(1);
  await expect(header.locator('.browser-live__url')).toHaveCount(0);
  await header.getByLabel('브라우저 도구').click();
  await expect(header.getByRole('button', { name: 'Mac 창으로 열기' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(address).toBeVisible();
  await releaseBrowserFrame(page, { width: 1200, height: 800 });
  const canvas = page.getByRole('img', { name: /클릭해 조작/ });
  await expect(page.getByRole('button', { name: '새로고침', exact: true })).toBeEnabled();
  await expect(page.getByRole('button', { name: '넓은 화면' })).toHaveCount(0);
  await expect(page.locator('.browser-dock > header').getByRole('button', { name: '새로고침' })).toBeEnabled();
  await canvas.click();
  await page.keyboard.press('Meta+l');
  await expect(address).toBeFocused();
  await address.fill('검색 예시');
  await address.press('Enter');
  await expect(page.getByText('검색 결과 예시')).toBeVisible();
  await expect(canvas).toBeHidden();
  await page.screenshot({ path: info.outputPath('search.png') });
  await page.keyboard.press('Escape');
  await expect(address).toHaveValue('https://example.test/');
  await expect(canvas).toBeVisible();
  await expect(page.getByRole('button', { name: '새로고침', exact: true })).toBeEnabled();
  await canvas.click();
  await expect.poll(() => inputs.filter(input => input.type === 'mouse' && input.event === 'down')).toHaveLength(2);
  expect(inputs.some(input => input.type === 'viewport')).toBe(false);
  expect(await page.evaluate(() => Reflect.get(window, '__browserStreamCount'))).toBe(1);
  await page.screenshot({ path: info.outputPath('return.png') });
});

test('inspecting a scaled page adds a note to the active draft without a click or submit', async ({ page }, info) => {
  const { baseUrl, conversationA, defaultGhostId } = readRunState();
  await mockBrowserLiveStream(page, conversationA, { url:'https://example.test/', title:'테스트' });
  await page.route('**/api/browser/sessions', route => route.fulfill({ json:{sessions:[{
    conversationId:conversationA, ghostId:defaultGhostId, nativeWindow:true,
  }]}}));
  const clicks: BrowserInput[] = [];
  await page.route('**/api/browser/sessions/*/input', route => {
    clicks.push(route.request().postDataJSON());
    return route.fulfill({json:{ok:true}});
  });
  await page.route('**/api/browser/sessions/*/inspect', route => route.fulfill({json:{
    selector:'button:nth-child(2)', display:'flex', width:120, height:40, x:540,y:380, fontSize:14,
    padding:[2,8,2,8], color:'rgb(0, 0, 0)',background:'',requests:5,failures:0,transferred:1024,load:100,
  }}));
  await page.goto(baseUrl);
  const draft = page.locator('.ghost-composer textarea').first();
  await draft.fill('기존 요청');
  await page.getByRole('button', { name:'작업 화면', exact:true }).click();
  await expect(page.getByRole('textbox',{name:'웹 주소'})).toHaveValue('https://example.test/');
  await releaseBrowserFrame(page, {width:1200,height:800});
  await page.getByLabel('브라우저 도구').click();
  await page.getByRole('button',{name:'요소 선택',exact:true}).click();
  const request = page.waitForRequest('**/api/browser/sessions/*/inspect');
  await page.locator('.browser-inspector__pick').click();
  const coords = (await request).postDataJSON();
  expect(coords.width).toBe(1200);
  expect(Math.abs(coords.x - 600)).toBeLessThan(4);
  expect(Math.abs(coords.y - 400)).toBeLessThan(4);
  await page.getByText('스타일 · 네트워크 · 성능').click();
  await page.getByRole('textbox',{name:'요소 주석'}).fill('버튼을 크게');
  await page.screenshot({path:info.outputPath('inspect.png')});
  await page.getByRole('button',{name:'대화에 추가'}).click();
  await expect(draft).toHaveValue(/기존 요청[\s\S]*button:nth-child\(2\)[\s\S]*버튼을 크게/);
  expect(clicks).toEqual([]);
});

test('Mac browser remembers one opt-out across reloads without prompting at launch', async ({page}) => {
  const {baseUrl} = readRunState();
  await page.addInitScript(()=>Object.defineProperty(window, '__TAURI_INTERNALS__', {value:{invoke:async (command:string)=>
    command==='browser_tab'?{id:'panel'}:false}}));
  await page.route('**/api/browser/sessions',route=>route.fulfill({json:{sessions:[]}}));
  await page.route('**/api/browser/sessions/*/open',route=>route.fulfill({json:{ok:true}}));
  await page.goto(baseUrl + '/#/settings?tab=appearance');
  const cookies = page.getByRole('switch',{name:/세션 쿠키/});
  await expect(cookies).toBeChecked();
  await cookies.click();
  await expect(cookies).not.toBeChecked();
  await page.reload();
  await expect(cookies).not.toBeChecked();
  await page.goto(baseUrl);
  await page.getByRole('button',{name:'작업 화면',exact:true}).click();
  await expect(page.getByText(/세션 쿠키/)).toHaveCount(0);
  await page.getByRole('checkbox',{name:'독립 Chromium 창에서 열기'}).check();
  const field = page.getByRole('textbox',{name:'웹 주소'});
  await field.fill('example.test');
  const opened = page.waitForRequest('**/api/browser/sessions/*/open');
  await field.press('Enter');
  expect((await opened).postDataJSON()).toMatchObject({nativeWindow:true,resumeCookies:false});
});

test('Mac previous tabs are lazy and localhost defaults to a shared native tab', async ({page}) => {
  await page.route('**/api/browser/panel/state', r=>r.fulfill({json:{tab:'blank'}}));
  const {baseUrl} = readRunState();
  await page.addInitScript(()=>{ Object.defineProperty(window, '__TAURI_INTERNALS__', {value:{invoke:async (command:string)=>
    command==='browser_tab'?{id:'panel'}:false}}); });
  await page.route('**/api/browser/sessions',route=>route.fulfill({json:{sessions:[]}}));
  await page.route('**/api/browser/sessions/*/previous',route=>route.fulfill({json:{tabs:['https://example.test/a','https://example.test/b']}}));
  const opens: unknown[] = [];
  await page.route('**/api/browser/sessions/*/open',route=>{
    opens.push(route.request().postDataJSON());
    return route.fulfill({json:{ok:true}});
  });
  await page.goto(baseUrl);
  await page.getByRole('button',{name:'작업 화면',exact:true}).click();
  await page.getByRole('button',{name:'이전 탭 2개 복원'}).click();
  await page.getByRole('button',{name:'탭 목록 2개'}).click();
  await page.getByRole('tab',{name:'https://example.test/b'}).click();
  const address = page.getByRole('textbox',{name:'웹 주소'});
  await expect(address).toHaveValue('https://example.test/b');
  expect(opens).toEqual([]);
  await page.getByRole('button',{name:'새 탭 열기'}).click();
  await expect(page.getByRole('checkbox',{name:/세션 쿠키/})).toHaveCount(0);
  await address.fill('localhost:5173');
  await expect(page.getByRole('checkbox',{name:'독립 Chromium 창에서 열기'})).not.toBeChecked();
  await address.press('Enter');
  await expect.poll(()=>opens.length).toBe(1);
  expect(opens[0]).toMatchObject({embedded:'panel',resumeCookies:false,url:expect.stringMatching(/^http:\/\/localhost:5173/)});
});

test('an open work screen follows the selected chat without reusing an address draft', async ({ page }) => {
  const { baseUrl, conversationB } = readRunState();
  await page.goto(baseUrl);
  await page.getByRole('button', { name: '작업 화면', exact: true }).click();
  const address = page.getByRole('textbox', { name: '웹 주소' });
  await address.fill('이전 대화');
  await page.getByRole('button', { name: '전체 대화 기록', exact: true }).click();
  await page.getByRole('list', { name: '대화 기록' }).getByRole('link', { name: /방향 점검/ }).click();
  await expect(page).toHaveURL(new RegExp('conversation=' + conversationB + '$'));
  await expect(address).toHaveValue('');
  await page.route('**/api/browser/sessions/*/search', route => route.fulfill({ json: [] }));
  await address.fill('대화별 검색');
  const request = page.waitForRequest('**/api/browser/sessions/*/search');
  await address.press('Enter');
  expect(new URL((await request).url()).pathname).toBe('/api/browser/sessions/' + conversationB + '/search');
  await expect(page.getByText('검색 결과가 없습니다.')).toBeVisible();
  await page.keyboard.press('Escape');
  await address.fill('입력 취소');
  await address.press('Escape');
  await expect(address).toHaveValue('');
});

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
  await page.getByRole('button', { name: '작업 화면', exact: true }).click();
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
