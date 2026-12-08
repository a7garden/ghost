import { test, expect, type Page } from '@playwright/test';
import type { Command, Ghost, MemoryFile, State } from '@ghost/contract';
import { readRunState } from './run-state';

async function send(page: Page, command: Command): Promise<Record<string, unknown>> {
  return page.evaluate(async command => {
    const response = await fetch('/api/commands', {
      method: 'POST', headers: { authorization: `Bearer ${window.__GHOST_TOKEN__}`, 'content-type': 'application/json' },
      body: JSON.stringify({ requestId: crypto.randomUUID(), command }),
    });
    const body = await response.json();
    if (!response.ok || !body.ok) throw new Error(JSON.stringify(body));
    return body.result;
  }, command);
}

async function storedGhost(page: Page, id: string): Promise<Ghost> {
  return page.evaluate(async id => {
    const response = await fetch('/api/state', { headers: { authorization: `Bearer ${window.__GHOST_TOKEN__}` } });
    const state: State = await response.json();
    const ghost = state.ghosts.find(ghost => ghost.id === id);
    if (!ghost) throw new Error('test Ghost missing');
    return ghost;
  }, id);
}

async function writeMemory(page: Page, ghostId: string, path: string, content: string, expectedHash: string | null = null): Promise<MemoryFile> {
  return page.evaluate(async ({ ghostId, path, content, expectedHash }) => {
    const response = await fetch(`/api/memory/${ghostId}`, {
      method: 'PUT', headers: { authorization: `Bearer ${window.__GHOST_TOKEN__}`, 'content-type': 'application/json' },
      body: JSON.stringify({ requestId: crypto.randomUUID(), path, content, expectedHash }),
    });
    if (!response.ok) throw new Error(await response.text());
    return response.json();
  }, { ghostId, path, content, expectedHash });
}

test.describe('Ghost settings', () => {
  let ghostId: string;
  let extraGhostIds: string[] = [];
  const provider = 'settings_test';
  const ref = (model: string) => ({ provider, model });

  test.beforeEach(async ({ page }) => {
    extraGhostIds = [];
    await page.goto(`${readRunState().baseUrl}/#/settings?tab=team`);
    await expect(page.getByRole('link', { name: 'Ghost 추가', exact: true })).toBeVisible();
    await send(page, { type: 'provider.upsert', id: provider, kind: 'openai_compatible', name: 'Settings test',
      baseUrl: `http://127.0.0.1:${readRunState().mockPort}/v1`, apiKey: 'test-only',
      models: ['Alpha', 'Beta', 'Gamma', 'Delta'].map(id => ({ id, name: id, contextWindow: 32000 })),
    });
    const created = await send(page, { type: 'ghost.create', name: '모델 경로 검증용', persona: '합성 설정 검증 자료입니다.', model: ref('Alpha'), fallbacks: [ref('Beta'), ref('Gamma')] });
    ghostId = String(created.ghostId);
    await page.goto(`${readRunState().baseUrl}/#/settings?tab=team&ghost=${ghostId}`);
    await expect(page.getByRole('textbox', { name: '이름', exact: true })).toHaveValue('모델 경로 검증용');
  });

  test.afterEach(async ({ page }) => {
    for (const id of [ghostId, ...extraGhostIds]) {
      if (!id || (await storedGhost(page, id)).deletedAt !== null) continue;
      await send(page, { type: 'ghost.update', ghostId: id, state: 'retired' });
      await send(page, { type: 'ghost.delete', ghostId: id });
    }
  });

  test('excludes used alternatives and persists add, reorder, replacement and inheritance', async ({ page }) => {
    await page.getByRole('link', { name: /^모델 Alpha/ }).click();
    await page.getByRole('button', { name: '대체 모델 추가', exact: true }).click();
    await expect(page.getByRole('button', { name: /^Alpha/ })).toBeDisabled();
    await expect(page.getByRole('button', { name: /^Beta/ })).toBeDisabled();
    await page.getByRole('textbox', { name: '모델 검색', exact: true }).fill('delta');
    await page.getByRole('textbox', { name: '모델 검색', exact: true }).press('Enter');
    await expect(page.getByRole('textbox', { name: '모델 검색', exact: true })).toBeFocused();
    await page.getByRole('button', { name: 'Delta', exact: true }).click();
    await expect.poll(async () => (await storedGhost(page, ghostId)).fallbacks.map(ref => ref.model)).toEqual(['Beta', 'Gamma', 'Delta']);
    await expect(page.getByRole('button', { name: '대체 모델 추가', exact: true })).toHaveCount(0);

    await page.getByRole('button', { name: '3번 위로', exact: true }).click();
    await expect.poll(async () => (await storedGhost(page, ghostId)).fallbacks.map(ref => ref.model)).toEqual(['Beta', 'Delta', 'Gamma']);
    await page.getByRole('button', { name: '1번 대체 모델 지우기', exact: true }).click();
    await expect.poll(async () => (await storedGhost(page, ghostId)).fallbacks.map(ref => ref.model)).toEqual(['Delta', 'Gamma']);
    await page.getByRole('button', { name: /^1번 대체 모델 선택:/ }).click();
    await page.getByRole('button', { name: 'Beta', exact: true }).click();
    await expect.poll(async () => (await storedGhost(page, ghostId)).fallbacks.map(ref => ref.model)).toEqual(['Beta', 'Gamma']);
    await page.reload();
    await expect(page.getByRole('button', { name: /^1번 대체 모델 선택:/ })).toContainText('Beta');
    await expect(page.getByRole('button', { name: /^2번 대체 모델 선택:/ })).toContainText('Gamma');
    await page.getByRole('button', { name: /^기본 모델 선택:/ }).click();
    await expect(page.getByRole('button', { name: /^Beta/ })).toBeDisabled();
    await page.getByRole('button', { name: '기본 모델 따름', exact: true }).click();
    await expect.poll(async () => (await storedGhost(page, ghostId)).model).toBeNull();
  });

  test('keeps the saved route on failure and allows an explicit next edit without replay', async ({ page }) => {
    await page.getByRole('link', { name: /^모델 Alpha/ }).click();
    let attempts = 0;
    await page.route('**/api/commands', async route => {
      if (route.request().postDataJSON()?.command?.fallbacks) {
        attempts++;
        await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ ok: false, error: { code: 'internal', message: '검증용 저장 실패' } }) });
      } else await route.continue();
    });
    await page.getByRole('button', { name: '1번 아래로', exact: true }).click();
    await expect(page.getByRole('region', { name: 'Ghost 설정' }).getByRole('status')).toContainText('검증용 저장 실패');
    expect((await storedGhost(page, ghostId)).fallbacks.map(ref => ref.model)).toEqual(['Beta', 'Gamma']);
    await expect(page.getByRole('button', { name: /^1번 대체 모델 선택:/ })).toContainText('Beta');
    await expect(page.getByRole('button', { name: '1번 아래로', exact: true })).toBeEnabled();
    expect(attempts).toBe(1);
    await page.unroute('**/api/commands');
    await page.getByRole('button', { name: '1번 아래로', exact: true }).click();
    await expect.poll(async () => (await storedGhost(page, ghostId)).fallbacks.map(ref => ref.model)).toEqual(['Gamma', 'Beta']);
    await expect(page.getByText('검증용 저장 실패')).toHaveCount(0);
  });

  test('keeps the filter clearable when removing a Ghost crosses the search threshold', async ({ page }) => {
    for (let index = 0; index < 4; index++) {
      const created = await send(page, { type: 'ghost.create', name: `검색 경계 검증 ${index}`, persona: '합성 검색 검증 자료입니다.' });
      extraGhostIds.push(String(created.ghostId));
    }
    await page.getByRole('textbox', { name: '설정할 Ghost 찾기', exact: true }).fill('모델 경로 검증용');
    await page.getByRole('textbox', { name: '설정할 Ghost 찾기', exact: true }).press('Enter');
    await expect(page.getByRole('textbox', { name: '설정할 Ghost 찾기', exact: true })).toBeFocused();
    await page.getByRole('button', { name: '제거', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: '제거', exact: true }).click();
    await expect.poll(async () => (await storedGhost(page, ghostId)).deletedAt).not.toBeNull();
    await page.getByRole('button', { name: 'Ghost 검색 지우기', exact: true }).click({ timeout: 3000 });
    await expect(page.getByRole('list', { name: '설정할 Ghost' }).getByRole('button', { name: '검색 경계 검증 0', exact: true })).toBeVisible();
    await expect(page.getByRole('textbox', { name: '설정할 Ghost 찾기', exact: true })).toHaveCount(0);
  });

  test('opens model and targeted tool overrides with keyboard focus and preserves other grants', async ({ page }) => {
    const longPersona = Array.from({ length: 28 }, (_, index) => `역할 원칙 ${index + 1}: 확인 가능한 근거와 결과를 중심으로 정리합니다.`).join('\n');
    await send(page, { type: 'ghost.update', ghostId, persona: longPersona, tools: ['read', 'write'] });
    await page.reload();
    await expect(page.getByRole('textbox', { name: '이름', exact: true })).toHaveValue('모델 경로 검증용');

    const sheet = page.locator('.ghost-sheet');
    await expect(sheet.getByRole('button', { name: '페르소나 전문 보기' })).toBeVisible();
    await expect(sheet.getByText('역할 원칙 28:', { exact: false })).toHaveCount(0);
    await expect(sheet.getByRole('searchbox', { name: '기억 검색' })).toHaveCount(0);
    const nav = sheet.getByRole('navigation', { name: 'Ghost 세부 설정', exact: true });
    const model = nav.getByRole('link', { name: /^모델 Alpha/ });
    const access = nav.getByRole('link', { name: /^도구와 스킬/ });
    await model.press('Enter');
    const modelHeading = sheet.getByRole('heading', { name: '모델', exact: true });
    await expect(modelHeading).toBeFocused();
    await expect(modelHeading).toBeInViewport();
    await page.keyboard.press('Tab');
    await expect(sheet.getByRole('button', { name: /^기본 모델 선택:/ })).toBeFocused();
    await page.goBack();
    await expect(model).toBeFocused();

    await access.press('Enter');
    await expect(sheet.getByRole('heading', { name: '도구와 스킬', exact: true })).toBeFocused();
    const read = sheet.getByRole('switch', { name: '파일 읽기', exact: true });
    await expect(read).toHaveCount(0);
    await expect(sheet.getByRole('switch', { name: 'PC 직접 실행 허용' })).not.toBeChecked();
    await sheet.getByRole('button', { name: '도구 검토' }).click();
    await sheet.getByRole('combobox', { name: '도구 범위' }).selectOption('파일과 명령');
    await expect(read).toBeChecked();
    expect((await storedGhost(page, ghostId)).tools).toEqual(['read', 'write']);
    await read.click();
    await expect(read).not.toBeChecked();
    expect((await storedGhost(page, ghostId)).tools).toEqual(['write']);
    await sheet.getByRole('button', { name: '스킬 관리' }).click();
    await expect(read).toHaveCount(0);
    await expect(sheet.getByRole('alert')).toContainText('스킬을 불러오지 못했습니다.');
    await page.route('**/api/skills', route => route.fulfill({ json: { skills: [
      { name: 'sample-review', description: '보고서를 검토하는 절차' }, { name: 'sample-draft', description: '초안 작성' },
    ] } }));
    await sheet.getByRole('button', { name: '다시 불러오기' }).click();
    await sheet.getByRole('searchbox', { name: '스킬 검색' }).fill('검토');
    await expect(sheet.getByRole('switch', { name: 'sample-draft 사용' })).toHaveCount(0);
    await sheet.getByRole('switch', { name: 'sample-review 사용' }).click();
    await expect.poll(async () => (await storedGhost(page, ghostId)).skills).toEqual(['sample-review']);
    await sheet.getByRole('link', { name: '개요', exact: true }).click();
    await expect(access).toBeFocused();
  });

  for (const width of [1440, 390]) test(`searches memory and returns to the same results at ${width}px`, async ({ page }) => {
    for (let i = 1; i <= 8; i++) await writeMemory(page, ghostId, `/me/운영-${i}.md`, i === 1 ? '백업 확인 키워드는 오로라' : `작업 기록 ${i}`);
    await page.setViewportSize({ width, height: 844 });
    await page.goto(`${readRunState().baseUrl}/#/`);
    await page.getByRole('button', { name: '설정', exact: true }).click();
    if (width === 390) await page.getByRole('button', { name: 'Ghost', exact: true }).click();
    await page.getByRole('list', { name: '설정할 Ghost' }).getByRole('button', { name: '모델 경로 검증용' }).click();
    await page.getByRole('link', { name: /^기억 파일명/ }).click();
    const search = page.getByRole('searchbox', { name: '기억 검색' });
    const list = page.getByRole('list', { name: '기억 목록' });
    const opener = list.getByRole('button', { name: '운영-1 열기', exact: true });
    await expect(list.getByRole('listitem')).toHaveCount(6);
    await expect(opener).toHaveCount(0);
    await page.getByRole('button', { name: '다음', exact: true }).click();
    await expect(opener).toBeVisible();
    await search.fill('검색에 없는 말');
    await expect(page.getByText('일치하는 기억이 없습니다.')).toBeVisible();
    await search.fill('오로라');
    await expect(list.getByRole('listitem')).toHaveCount(1);
    await opener.click();
    const file = page.getByRole('dialog', { name: '운영-1', exact: true });
    await expect(file).toContainText('백업 확인 키워드는 오로라');
    await file.getByRole('button', { name: '버전 기록' }).click();
    const versions = page.getByRole('dialog', { name: '/me/운영-1.md 버전 기록' });
    await expect(versions).toContainText('백업 확인 키워드는 오로라');
    await versions.getByRole('button', { name: '닫기' }).click();
    await file.getByRole('button', { name: '편집' }).click();
    const edit = file.getByRole('textbox', { name: '/me/운영-1.md 내용' });
    await edit.fill('오로라와 북극성');
    await file.getByRole('button', { name: '취소' }).click();
    const discard = page.getByRole('dialog', { name: '편집 버리기' });
    await discard.getByRole('button', { name: '닫기', exact: true }).last().click();
    await expect(edit).toHaveValue('오로라와 북극성');
    await file.getByRole('button', { name: '저장', exact: true }).click();
    await expect(file.getByText('오로라와 북극성', { exact: true })).toBeVisible();
    await file.getByRole('button', { name: '닫기', exact: true }).click();
    await expect(search).toHaveValue('오로라');
    await expect(opener).toBeFocused();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await page.getByRole('button', { name: '정리 기록', exact: true }).click();
    await expect(page.getByRole('dialog', { name: '기억 정리 기록' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(search).toHaveValue('오로라');
  });

  test('protects memory edits from a concurrent save and confirms deletion of the current version', async ({ page }) => {
    const path = '/me/경합.md';
    const seeded = await writeMemory(page, ghostId, path, '원본');
    await page.getByRole('link', { name: /^기억 파일명/ }).click();
    await page.getByRole('button', { name: '경합 열기' }).click();
    const file = page.getByRole('dialog', { name: '경합', exact: true });
    await file.getByRole('button', { name: '편집' }).click();
    const draft = file.getByRole('textbox', { name: `${path} 내용` });
    await draft.fill('내 편집');
    await writeMemory(page, ghostId, path, '서버 편집', seeded.hash);
    await file.getByRole('button', { name: '저장', exact: true }).click();
    await expect(file.getByRole('alert')).toContainText('다른 변경이 먼저 반영');
    await expect(draft).toHaveValue('내 편집');
    await expect(file.getByRole('button', { name: '저장', exact: true })).toBeDisabled();
    await file.getByRole('button', { name: '서버 내용 불러오기' }).click();
    await expect(draft).toHaveValue('서버 편집');
    await file.getByRole('button', { name: '취소', exact: true }).click();
    await expect(file.getByText('서버 편집', { exact: true })).toBeVisible();
    await file.getByRole('button', { name: '삭제', exact: true }).click();
    const confirmation = page.getByRole('dialog', { name: `${path} 삭제` });
    await confirmation.getByRole('button', { name: '삭제', exact: true }).click();
    await expect(page.getByText('아직 저장된 기억이 없습니다.')).toBeVisible();
    await expect(page.getByRole('searchbox', { name: '기억 검색' })).toBeFocused();
  });

  for (const width of [1440, 390]) test(`reads and edits Ghost instructions without losing context at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    const persona = ['검증할 역할과 원칙', ...Array.from({ length: 20 }, (_, i) => `원칙 ${i + 1}: 근거와 판단을 남깁니다.`)].join('\n');
    await send(page, { type: 'ghost.update', ghostId, persona });
    await page.goto(`${readRunState().baseUrl}/#/`);
    await page.getByRole('button', { name: '설정', exact: true }).click();
    if (width === 390) await page.getByRole('button', { name: 'Ghost', exact: true }).click();
    await page.getByRole('list', { name: '설정할 Ghost' }).getByRole('button', { name: '모델 경로 검증용' }).click();
    const personaRow = page.getByRole('region', { name: '페르소나', exact: true });
    await expect(page.getByRole('region', { name: '환경 적응', exact: true })).toHaveCount(0);
    await expect(personaRow).toContainText('검증할 역할과 원칙');
    await expect(personaRow).not.toContainText('원칙 20');
    const opener = personaRow.getByRole('button', { name: '페르소나 전문 보기' });
    await opener.click();
    const reader = personaRow.getByRole('region', { name: '페르소나 전문' });
    await expect(reader).toContainText('원칙 20');
    await expect(reader).toBeFocused();
    await reader.press('Escape');
    await expect(opener).toBeFocused();

    const edit = personaRow.getByRole('button', { name: '페르소나 편집' });
    await edit.click();
    const field = personaRow.getByRole('textbox', { name: '페르소나' });
    await expect(field).toHaveValue(persona);
    await field.fill('저장할 역할과 원칙');
    await field.press('Escape');
    await expect(edit).toBeFocused();
    await expect(personaRow).toContainText('검증할 역할과 원칙');
    await edit.click();
    await field.fill('저장할 역할과 원칙');
    await page.route('**/api/commands', route => route.fulfill({ status: 503, json: { ok: false, error: { code: 'unavailable', message: '검증용 저장 실패' } } }));
    await personaRow.getByRole('button', { name: '저장', exact: true }).click();
    await expect(personaRow.getByRole('alert')).toContainText('검증용 저장 실패');
    await expect(field).toHaveValue('저장할 역할과 원칙');
    await page.unroute('**/api/commands');
    await personaRow.getByRole('button', { name: '저장', exact: true }).click();
    await expect(personaRow).toContainText('저장할 역할과 원칙');
    await expect(edit).toBeFocused();
    expect((await storedGhost(page, ghostId)).persona).toBe('저장할 역할과 원칙');

    await page.reload();
    await expect(personaRow).toContainText('저장할 역할과 원칙');
  });
});

test('provider setup retains a rejected key draft and edits the saved account inline at 390px', async ({ page }) => {
  const run = readRunState();
  const providerId = 'e2e-provider-inline';
  const label = '검증용 모델 서버';
  const apiKey = 'synthetic-provider-key';
  const server = `http://127.0.0.1:${run.mockPort}/v1`;
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${run.baseUrl}/#/settings?tab=models`);
  await page.getByRole('link', { name: 'Visual Mock 인증·모델 관리' }).click();
  await expect(page).toHaveURL(/tab=providers&provider=visual_mock$/);
  await expect(page.getByRole('listitem').filter({ hasText: 'Visual Mock' })).toBeFocused();
  try {
    await page.getByRole('button', { name: '제공자 추가', exact: true }).click();
    const picker = page.getByRole('region', { name: '제공자 추가', exact: true });
    const search = picker.getByRole('textbox', { name: '제공자 검색' });
    await search.fill('zz-no-provider');
    await expect(picker.getByText('일치하는 제공자가 없습니다.')).toBeVisible();
    await search.fill('호환');
    await picker.getByRole('button', { name: 'OpenAI 호환 서버', exact: true }).click();
    const setup = picker.getByRole('region', { name: 'OpenAI 호환 서버 연결', exact: true });
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await setup.getByRole('textbox', { name: '서버 주소', exact: true }).fill(server);
    const key = setup.getByLabel('API 키', { exact: true });
    await expect(key).toHaveAttribute('type', 'password');
    await key.fill(apiKey);
    await setup.getByText('모델 ID 직접 추가', { exact: true }).click();
    await setup.getByRole('textbox', { name: '추가할 모델 ID' }).fill('mock-1');
    await setup.getByRole('textbox', { name: '추가할 모델 ID' }).press('Enter');
    await setup.getByText('고급 설정', { exact: true }).click();
    await setup.getByRole('textbox', { name: '이름', exact: true }).fill(label);
    await setup.getByRole('textbox', { name: '제공자 ID', exact: true }).fill(providerId);
    await expect.poll(() => setup.evaluate(row => row.scrollWidth <= row.clientWidth)).toBe(true);

    await page.route('**/api/commands', async route => {
      if (route.request().postDataJSON()?.command?.id !== providerId) return route.continue();
      await route.fulfill({ status: 503, json: { ok: false, error: { code: 'unavailable', message: '검증용 저장 실패' } } });
    });
    await setup.getByRole('button', { name: '저장', exact: true }).click();
    await expect(setup.getByRole('alert')).toContainText('검증용 저장 실패');
    await expect(key).toHaveValue(apiKey);
    await expect(setup.getByRole('textbox', { name: '서버 주소', exact: true })).toHaveValue(server);
    await page.unroute('**/api/commands');
    await setup.getByRole('button', { name: '저장', exact: true }).click();
    await expect(picker).toHaveCount(0);

    const record = page.locator('.provider-record').filter({ hasText: label });
    await expect(record.getByRole('status')).toBeVisible();
    await expect(record.getByRole('button', { name: `${label} 제공자 삭제`, exact: true })).toHaveCount(0);
    await record.getByRole('button', { name: `${label} 설정`, exact: true }).click();
    const edit = record.getByRole('region', { name: `${label} 설정`, exact: true });
    await expect(edit.getByLabel('새 API 키', { exact: true })).toHaveValue('');
    await expect(edit.getByRole('button', { name: `${label} 제공자 삭제`, exact: true })).toBeVisible();
    await edit.getByRole('button', { name: '취소', exact: true }).click();
    await expect(edit).toHaveCount(0);
    await expect(record.getByRole('button', { name: `${label} 설정`, exact: true })).toBeFocused();
    await page.getByRole('link', { name: '모델 경로에서 사용할 모델 선택' }).click();
    await expect(page.getByRole('combobox', { name: '기본 모델', exact: true })).toBeVisible();
  } finally {
    await page.unroute('**/api/commands');
    await send(page, { type: 'provider.delete', providerId }).catch(() => {});
  }
});

test('provider device login shows the code and completion under the provider, without a dialog', async ({ page }) => {
  const providerId = 'e2e-device-inline';
  const name = '검증용 ChatGPT';
  const code = 'TEST-1234';
  let signedIn = false;
  let polls = 0;
  await page.route(`**/api/providers/${providerId}/oauth`, async route => {
    if (route.request().method() === 'GET') polls++;
    await route.fulfill({ json: {
      state: route.request().method() === 'DELETE' ? 'cancelled' : signedIn ? 'done' : 'pending',
      userCode: signedIn ? null : code, verificationUri: 'https://auth.openai.com/codex/device',
      authUrl: null, expiresAt: Date.now() + 180_000, message: null,
    } });
  });
  await page.goto(`${readRunState().baseUrl}/#/settings?tab=providers`);
  try {
    await send(page, { type: 'provider.upsert', id: providerId, kind: 'openai', name, models: [] });
    const provider = page.locator('.provider-record').filter({ hasText: name });
    await provider.getByRole('button', { name: `${name} ChatGPT로 로그인`, exact: true }).click();
    const login = provider.getByRole('region', { name: 'ChatGPT 로그인', exact: true });
    await expect(login.getByText(code, { exact: true })).toBeVisible();
    await expect(login.getByRole('link', { name: '인증 페이지 열기' })).toHaveAttribute('href', 'https://auth.openai.com/codex/device');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    signedIn = true;
    await expect(login.getByRole('status').filter({ hasText: '로그인을 완료했습니다.' })).toBeVisible();
    expect(polls).toBeGreaterThan(0);
    await login.getByRole('button', { name: '닫기', exact: true }).click();
    await expect(login).toHaveCount(0);
  } finally {
    await send(page, { type: 'provider.delete', providerId }).catch(() => {});
  }
});

test('paired device names are edited on their row and retained when a save fails', async ({ page, request }) => {
  const { baseUrl } = readRunState();
  const deviceName = `테스트 기기 ${crypto.randomUUID()}`;
  const nextName = `작업용 ${crypto.randomUUID()}`;
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${baseUrl}/#/settings?tab=devices`);
  const { code } = await send(page, { type: 'device.pairing_start' });
  const claim = await request.post(`${baseUrl}/api/pairing/claim`, { data: { code, deviceName } });
  expect(claim.ok()).toBe(true);
  const { deviceId } = await claim.json() as { deviceId: string };
  const writes: string[] = [];
  try {
    await page.route('**/api/commands', async route => {
      const command = route.request().postDataJSON()?.command as Command | undefined;
      if (command?.type !== 'device.update' || command.deviceId !== deviceId) return route.fallback();
      if (command.name !== undefined) writes.push(command.name);
      if (writes.length === 1) return route.fulfill({ status: 503, json: { ok: false, error: { code: 'unavailable', message: 'unavailable' } } });
      return route.fallback();
    });
    const devices = page.getByRole('region', { name: '등록된 기기', exact: true });
    const rename = devices.getByRole('button', { name: `${deviceName} 이름 변경`, exact: true });
    const form = devices.getByRole('form', { name: '기기 이름 변경', exact: true });
    const field = form.getByRole('textbox', { name: '기기 이름', exact: true });
    const row = devices.getByRole('listitem').filter({ has: page.getByRole('form', { name: '기기 이름 변경', exact: true }) });
    await rename.click();
    await expect(field).toBeFocused();
    await expect(field).toHaveValue(deviceName);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await field.fill('취소할 이름');
    await row.getByRole('button', { name: '취소', exact: true }).click();
    await expect(rename).toBeFocused();
    await rename.click();
    await field.fill('버릴 이름');
    await field.press('Escape');
    await expect(rename).toBeFocused();
    expect(writes).toHaveLength(0);
    await rename.click();
    await expect(field).toHaveValue(deviceName);
    await field.fill(nextName);
    await field.press('Enter');
    await expect(form.getByRole('alert')).toHaveText('기기 이름을 저장하지 못했습니다.');
    await expect(field).toHaveValue(nextName);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await field.press('Enter');
    await expect(devices.getByRole('button', { name: `${nextName} 이름 변경`, exact: true })).toBeFocused();
    await expect(form).toHaveCount(0);
    expect(writes).toEqual([nextName, nextName]);
    await devices.getByRole('button', { name: `${nextName} 연결 해제`, exact: true }).click();
    await expect(page.getByRole('dialog', { name: '기기 연결 해제' })).toBeVisible();
  } finally {
    await send(page, { type: 'device.revoke', deviceId });
  }
});
