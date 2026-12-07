import { test as base, expect, type Page } from '@playwright/test';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ArtifactRef, Command, PageSummary, State } from '@ghost/contract';
import type { MessageSend, OutboxEntry } from '../src/features/outbox';

/** No provider process, route interception, canned snapshot, or production root. */
const test = base.extend<{}, { host: { baseUrl: string; root: string; vault: string }; pollSource: { url: string; credential: string } }>({
  host: [async ({}, use) => {
    const ui = fileURLToPath(new URL('..', import.meta.url));
    if (!existsSync(join(ui, 'dist/index.html'))) throw new Error('Build the integrated UI first: cd apps/ghost-ui && bun run build');
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'ghost-infrastructure-ui-')));
    const vaultPath = join(root, 'documents'); mkdirSync(vaultPath);
    const vault = realpathSync(vaultPath);
    const child = spawn('bun', ['../ghost-host/src/main.ts', 'serve'], { cwd: ui, env: { ...process.env, GHOST_ROOT: root, GHOST_PORT: '0', GHOST_UI_DIR: resolve(ui, 'dist') }, stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = ''; child.stderr?.on('data', chunk => { stderr += String(chunk); });
    const exit = Promise.withResolvers<void>();
    child.once('exit', () => exit.resolve());
    try {
      await expect.poll(() => {
        if (child.exitCode !== null) throw new Error(`isolated Host exited: ${stderr}`);
        return existsSync(join(root, 'host.json'));
      }, { timeout: 120_000 }).toBe(true);
      const info = JSON.parse(readFileSync(join(root, 'host.json'), 'utf8')) as { port: number; pid: number };
      if (info.port === 62062 || info.pid !== child.pid) throw new Error('Refusing a Host not owned by this smoke run');
      await use({ baseUrl: `http://127.0.0.1:${info.port}`, root, vault });
    } finally {
      if (child.exitCode === null) child.kill('SIGTERM');
      const timer = setTimeout(() => { if (child.exitCode === null) child.kill('SIGKILL'); }, 5000);
      await exit.promise; clearTimeout(timer); rmSync(root, { recursive: true, force: true });
    }
  }, { scope: 'worker' }],
  pollSource: [async ({}, use) => {
    const credential = crypto.randomUUID();
    const source = createServer((request, response) => {
      response.setHeader('content-type', 'application/json');
      if (request.method !== 'GET') { response.writeHead(405).end('{}'); return; }
      if (request.headers.authorization !== `Bearer ${credential}`) { response.writeHead(401).end('{}'); return; }
      response.end(JSON.stringify({ data: { entries: [] } }));
    });
    const listening = Promise.withResolvers<void>();
    source.once('error', listening.reject);
    source.listen(0, '127.0.0.1', listening.resolve);
    try {
      await listening.promise;
      const address = source.address();
      if (!address || typeof address === 'string') throw new Error('isolated poll source did not bind');
      await use({ url: `http://127.0.0.1:${address.port}`, credential });
    } finally {
      const closed = Promise.withResolvers<void>();
      source.close(error => error ? closed.reject(error) : closed.resolve());
      await closed.promise;
    }
  }, { scope: 'worker' }],
});

async function command(page: Page, input: Command): Promise<Record<string, unknown>> {
  return page.evaluate(async input => {
    const response = await fetch('/api/commands', { method: 'POST', headers: { authorization: `Bearer ${window.__GHOST_TOKEN__}`, 'content-type': 'application/json' }, body: JSON.stringify({ requestId: crypto.randomUUID(), command: input }) });
    const body = await response.json();
    if (!response.ok || !body.ok) throw new Error(JSON.stringify(body));
    return body.result;
  }, input);
}
async function snapshot(page: Page): Promise<State> {
  return page.evaluate(async () => {
    const response = await fetch('/api/state', { headers: { authorization: `Bearer ${window.__GHOST_TOKEN__}` } });
    if (!response.ok) throw new Error(`snapshot: ${response.status}`);
    return response.json();
  });
}

test('scope, document, slot, MCP, policy and conflict-aware history use the real Host', async ({ page, host }, info) => {
  const errors: string[] = [];
  let conflictExpected = false;
  page.on('pageerror', error => errors.push(error.message));
  // The test Host has no browser to attach, so the project conversation's session poll answers 503; that is the Host saying "none", not a UI error.
  page.on('console', message => { if (message.type() === 'error' && !(conflictExpected && message.text().includes('409')) && !message.location().url.endsWith('/api/browser/sessions')) errors.push(message.text()); });
  await page.goto(`${host.baseUrl}/#/scopes`);
  const createdId = String((await command(page, { type: 'scope.create', name: 'UI 검증 프로젝트', paths: [host.root] })).scopeId);
  await page.goto(`${host.baseUrl}/#/scopes/${createdId}`);
  const projectTabs = page.getByRole('navigation', { name: '프로젝트 내용', exact: true });
  await expect(projectTabs.getByRole('button')).toHaveText(['대화', '맡긴 일']);
  await page.getByRole('button', { name: '프로젝트 설정', exact: true }).click();
  await expect(page.getByRole('button', { name: '문서 금고 경로: 선택 안 함', exact: true })).toBeVisible();
  const openDocuments = page.getByRole('button', { name: '문서 열기', exact: true });
  await expect(openDocuments).toHaveCount(0);
  await command(page, { type: 'scope.update', scopeId: createdId, vaultPath: host.vault });
  let state = await snapshot(page);
  const scope = state.scopes.find(item => item.name === 'UI 검증 프로젝트')!;
  expect(scope.paths).toEqual([host.root]);
  expect(scope.vaultPath).toBe(host.vault);
  await command(page, { type: 'document.save', scopeId: scope.id, pageId: null, expectedHash: null, title: '검증 문서', body: '# 검증\n\n소유자가 남긴 문서입니다.', profile: 'pdc-markdown/1' });
  await openDocuments.click();
  await page.reload();
  const documentRow = page.getByRole('button', { name: '검증 문서', exact: true });
  const split = await page.evaluate(() => matchMedia('(min-width: 56rem)').matches);
  if (!split) await documentRow.click();
  else await expect(documentRow).toHaveAttribute('aria-current', 'true');
  const documentPane = page.getByRole('region', { name: '검증 문서' });
  await expect(documentPane.getByRole('textbox', { name: '제목', exact: true })).toHaveValue('검증 문서');
  if (!split) await documentPane.getByRole('button', { name: '문서 목록', exact: true }).click();
  await page.locator('.project-bar').getByRole('button', { name: '프로젝트 설정', exact: true }).click();
  await page.locator('.project-bar__name').getByRole('button').click();
  const projectMenu = page.getByRole('dialog', { name: '프로젝트 작업 폴더', exact: true });
  await projectMenu.getByRole('button', { name: '이름 바꾸기', exact: true }).click();
  await projectMenu.getByRole('textbox', { name: '프로젝트 이름', exact: true }).fill('수정한 프로젝트');
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await snapshot(page)).scopes.find(item => item.id === scope.id)?.name).toBe('수정한 프로젝트');
  await page.keyboard.press('Escape');
  await expect(projectMenu).toBeHidden();
  await page.getByLabel('상태', { exact: true }).selectOption('paused');
  await expect(page.getByRole('status').filter({ hasText: '저장됨' })).toBeVisible();
  await page.getByRole('button', { name: '추가', exact: true }).click();
  await page.getByRole('button', { name: '붙임 추가', exact: true }).click();
  await page.getByRole('combobox', { name: '붙임 1 프로젝트', exact: true }).selectOption(scope.id);
  await page.getByRole('combobox', { name: '붙임 1 문서', exact: true }).selectOption({ label: '검증 문서' });
  await page.getByRole('button', { name: '저장', exact: true }).click();
  await expect.poll(async () => (await snapshot(page)).scopes.find(item => item.id === scope.id)?.attachments.length).toBe(1);
  await command(page, { type: 'provider.upsert', id: 'ui-smoke-openai', kind: 'openai', name: 'OpenAI', models: [{ id: 'gpt-4.1', name: 'GPT-4.1' }, { id: 'gpt-4.1-mini', name: 'GPT-4.1 mini' }] });
  await page.goto(`${host.baseUrl}/#/settings?tab=slots`);
  await page.getByRole('button', { name: '조합 추가', exact: true }).click();
  await page.getByRole('textbox', { name: '조합 이름', exact: true }).fill('owner-chosen');
  await page.getByRole('combobox', { name: '모델', exact: true }).selectOption('ui-smoke-openai/gpt-4.1');
  await page.getByRole('button', { name: '대체 모델 추가', exact: true }).click();
  await page.getByRole('combobox', { name: '대체 모델 1', exact: true }).selectOption('ui-smoke-openai/gpt-4.1-mini');
  await page.getByRole('button', { name: '저장', exact: true }).click();
  await page.getByRole('combobox', { name: '기본 모델 조합', exact: true }).click();
  await page.getByRole('option', { name: 'owner-chosen', exact: true }).click();
  await expect.poll(async () => (await snapshot(page)).settings.defaultSlot).toBe('owner-chosen');
  await page.goto(`${host.baseUrl}/#/settings?tab=mcp`);
  await page.getByRole('button', { name: '서버 추가', exact: true }).click();
  await page.getByRole('textbox', { name: '서버 이름', exact: true }).fill('ui-smoke');
  await page.getByLabel('사용', { exact: true }).uncheck();
  await page.getByRole('textbox', { name: '실행 파일', exact: true }).fill('/usr/bin/true');
  await page.getByRole('button', { name: '환경 변수 이름 추가', exact: true }).click();
  await page.getByLabel('환경 변수 이름 1', { exact: true }).fill('SMOKE_TOKEN');
  await page.getByRole('button', { name: '읽기 도구 추가', exact: true }).click();
  await page.getByLabel('읽기 도구 1', { exact: true }).fill('list');
  await page.getByRole('button', { name: '저장', exact: true }).click();
  await expect.poll(async () => (await snapshot(page)).mcpServers.some(server => server.name === 'ui-smoke' && !server.enabled)).toBe(true);
  await page.goto(`${host.baseUrl}/#/settings?tab=rules`);
  await page.getByRole('button', { name: '규칙 추가', exact: true }).click();
  await page.getByLabel('프로젝트', { exact: true }).selectOption(scope.id);
  await page.getByLabel('행동', { exact: true }).selectOption('__custom');
  await page.getByRole('textbox', { name: '도구 이름', exact: true }).fill('mcp.ui-smoke.*');
  await page.getByLabel('대상', { exact: true }).selectOption('mcp_server');
  await page.getByLabel('종류', { exact: true }).selectOption('write');
  await page.getByLabel('처리', { exact: true }).selectOption('deny');
  await page.getByRole('button', { name: '저장', exact: true }).click();
  await expect.poll(async () => (await snapshot(page)).policyRules.some(rule => rule.tool === 'mcp.ui-smoke.*' && rule.decision === 'deny')).toBe(true);
  state = await snapshot(page);
  const revision = state.configRevisions.filter(revision => {
    const after = revision.after;
    return revision.entity === 'rule' && after !== null && typeof after === 'object' && 'tool' in after && after.tool === 'mcp.ui-smoke.*';
  }).sort((a, b) => b.at - a.at)[0]!;
  await page.goto(`${host.baseUrl}/#/settings?tab=history`);
  await page.getByLabel('종류', { exact: true }).selectOption('rule');
  const history = page.locator('article').filter({ hasText: '승인 규칙' }).filter({ hasText: '만들었습니다' }).first();
  await history.getByRole('button', { name: '되돌리기', exact: true }).click();
  await history.getByRole('button', { name: '변경 전으로 되돌리기', exact: true }).click();
  await expect.poll(async () => (await snapshot(page)).policyRules.some(rule => rule.id === revision.entityId)).toBe(false);
  await page.screenshot({ path: info.outputPath('infrastructure-desktop.png'), fullPage: true });
  await page.getByLabel('종류', { exact: true }).selectOption('scope');
  const oldScope = page.locator('article').filter({ hasText: '만들었습니다' }).filter({ hasText: 'UI 검증 프로젝트' });
  await oldScope.getByRole('button', { name: '되돌리기', exact: true }).click();
  conflictExpected = true;
  await oldScope.getByRole('button', { name: '변경 전으로 되돌리기', exact: true }).click();
  await expect(page.getByRole('alert')).toBeVisible();
  conflictExpected = false;
  expect((await snapshot(page)).scopes.find(item => item.id === scope.id)?.name).toBe('수정한 프로젝트');
  await page.screenshot({ path: info.outputPath('infrastructure-conflict.png'), fullPage: true });
  await page.goto(`${host.baseUrl}/#/settings?tab=slots`);
  await page.locator('article').filter({ hasText: 'owner-chosen' }).getByRole('button', { name: '편집', exact: true }).click();
  const slotEditor = page.getByRole('form', { name: '모델 조합 편집' });
  await slotEditor.getByRole('button', { name: '삭제', exact: true }).click();
  await slotEditor.getByRole('combobox', { name: '모델', exact: true }).selectOption('ui-smoke-openai/gpt-4.1-mini');
  await slotEditor.getByRole('button', { name: '저장', exact: true }).click();
  await expect.poll(async () => (await snapshot(page)).settings.slots?.['owner-chosen']?.model.model).toBe('gpt-4.1-mini');
  await page.getByRole('combobox', { name: '기본 모델 조합', exact: true }).click();
  await page.getByRole('option', { name: '지정 안 함', exact: true }).click();
  await page.locator('article').filter({ hasText: 'owner-chosen' }).getByRole('button', { name: '삭제', exact: true }).click();
  await page.getByRole('button', { name: '조합 삭제', exact: true }).click();
  await expect.poll(async () => (await snapshot(page)).settings.slots?.['owner-chosen']).toBeUndefined();
  await page.goto(`${host.baseUrl}/#/settings?tab=mcp`);
  await page.locator('article').filter({ hasText: 'ui-smoke' }).getByRole('button', { name: '편집', exact: true }).click();
  await page.getByLabel('연결 방식', { exact: true }).selectOption('http');
  await page.getByRole('textbox', { name: '서버 URL', exact: true }).fill('https://example.com/mcp');
  await page.getByRole('button', { name: '저장', exact: true }).click();
  await expect.poll(async () => (await snapshot(page)).mcpServers.find(server => server.name === 'ui-smoke')?.transport.kind).toBe('http');
  await page.locator('article').filter({ hasText: 'ui-smoke' }).getByRole('button', { name: '삭제', exact: true }).click();
  await page.getByRole('button', { name: '서버 삭제', exact: true }).click();
  await expect.poll(async () => (await snapshot(page)).mcpServers.some(server => server.name === 'ui-smoke')).toBe(false);
  await command(page, { type: 'rule.create', tool: 'conn.smoke', when: { access: 'write' }, decision: 'deny' });
  await page.goto(`${host.baseUrl}/#/settings?tab=rules`);
  await page.locator('article').filter({ hasText: '연결 계정 smoke' }).getByRole('button', { name: '편집', exact: true }).click();
  await page.getByLabel('처리', { exact: true }).selectOption('owner');
  await page.getByLabel('먼저 의견을 낼 검토자', { exact: true }).selectOption('main');
  await page.getByLabel('하루 최대 횟수', { exact: true }).fill('5');
  await page.getByRole('button', { name: '저장', exact: true }).click();
  await expect.poll(async () => (await snapshot(page)).policyRules.find(rule => rule.tool === 'conn.smoke')?.maxPerDay).toBe(5);
  await page.locator('article').filter({ hasText: '연결 계정 smoke' }).getByRole('button', { name: '편집', exact: true }).click();
  await page.getByLabel('먼저 의견을 낼 검토자', { exact: true }).selectOption('none');
  await page.getByLabel('하루 최대 횟수', { exact: true }).fill('');
  await page.getByRole('button', { name: '저장', exact: true }).click();
  await expect.poll(async () => (await snapshot(page)).policyRules.find(rule => rule.tool === 'conn.smoke')?.maxPerDay).toBeUndefined();
  await page.locator('article').filter({ hasText: '연결 계정 smoke' }).getByRole('button', { name: '삭제', exact: true }).click();
  await page.getByRole('button', { name: '규칙 삭제', exact: true }).click();
  await expect.poll(async () => (await snapshot(page)).policyRules.some(rule => rule.tool === 'conn.smoke')).toBe(false);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${host.baseUrl}/#/scopes/${scope.id}?view=metrics`);
  await expect(page.getByRole('region', { name: '성과와 비용', exact: true })).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: '불러오는 중' })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
  await page.screenshot({ path: info.outputPath('infrastructure-phone.png'), fullPage: true });
  await page.goto(`${host.baseUrl}/#/scopes/${scope.id}?view=settings`);
  await page.getByRole('button', { name: '프로젝트 삭제', exact: true }).click();
  await page.getByRole('button', { name: '삭제', exact: true }).dispatchEvent('click', { detail: 0 });
  await page.getByRole('button', { name: '한 번 더 눌러 삭제', exact: true }).dispatchEvent('click', { detail: 0 });
  await expect.poll(async () => (await snapshot(page)).scopes.some(item => item.id === scope.id)).toBe(false);
  expect(existsSync(host.vault)).toBe(true);
  expect(errors).toEqual([]);
});

test('scope edits retain inherited global rules and generic trigger sources', async ({ page, host, pollSource }) => {
  await page.goto(`${host.baseUrl}/#/scopes`);
  const repo = join(host.root, 'trigger-regression-repo');
  mkdirSync(repo);
  execFileSync('git', ['init', repo], { stdio: 'ignore' });
  execFileSync('git', ['-C', repo, '-c', 'user.name=UI regression', '-c', 'user.email=ui@example.invalid', 'commit', '--allow-empty', '-m', 'Initial source baseline'], { stdio: 'ignore' });
  const scopeId = String((await command(page, { type: 'scope.create', name: '범위 유지 검증', paths: [repo] })).scopeId);
  const ruleId = String((await command(page, { type: 'rule.create', tool: 'conn.scope-regression', when: {}, decision: 'owner' })).ruleId);
  await page.goto(`${host.baseUrl}/#/scopes/${scopeId}?view=rules`);
  await page.locator('article').filter({ hasText: '연결 계정 scope-regression' }).getByRole('button', { name: '편집', exact: true }).click();
  const ruleForm = page.getByRole('form', { name: '승인 규칙 편집' });
  await expect(ruleForm.getByLabel('프로젝트', { exact: true })).toHaveValue('');
  await ruleForm.getByLabel('하루 최대 횟수', { exact: true }).fill('8');
  await ruleForm.getByRole('button', { name: '저장', exact: true }).click();
  await expect(ruleForm).toHaveCount(0);
  const global = (await snapshot(page)).policyRules.find(rule => rule.id === ruleId);
  expect(global?.scopeId).toBeUndefined();
  expect(global?.maxPerDay).toBe(8);
  await page.getByRole('button', { name: '규칙 추가', exact: true }).click();
  const newRuleForm = page.getByRole('form', { name: '승인 규칙 추가' });
  await expect(newRuleForm.getByLabel('프로젝트', { exact: true })).toHaveValue(scopeId);
  await newRuleForm.getByRole('button', { name: '취소', exact: true }).click();

  await page.goto(`${host.baseUrl}/#/scopes/${scopeId}?view=triggers`);
  await page.getByRole('button', { name: '활동 만들기', exact: true }).click();
  const commitForm = page.getByRole('form', { name: '활동 만들기', exact: true });
  await commitForm.getByRole('textbox', { name: '이름', exact: true }).fill('커밋 연결 없이 저장');
  await commitForm.getByRole('textbox', { name: '활동 지시', exact: true }).fill('새 커밋에서 바뀐 파일을 읽는다.');
  await commitForm.getByRole('textbox', { name: '완료 기준', exact: true }).fill('읽은 변경 내용이 정리된다.');
  await commitForm.getByRole('combobox', { name: '활동 소스', exact: true }).selectOption('commit');
  await expect(commitForm.getByRole('combobox', { name: '커밋을 살필 프로젝트', exact: true })).toHaveValue(scopeId);
  await expect(commitForm.getByRole('combobox', { name: '연결 계정', exact: true })).toHaveCount(0);
  await commitForm.getByRole('button', { name: '활동 만들기', exact: true }).click();
  await expect(commitForm).toHaveCount(0);
  await expect.poll(async () => (await snapshot(page)).activities.find(activity => activity.name === '커밋 연결 없이 저장')?.source).toEqual({ kind: 'commit', scopeId });

  const receiver = (await snapshot(page)).ghosts.find(ghost => ghost.isDefault)!;
  const connectionId = String((await command(page, { type: 'connection.upsert', name: '폴링 편집 검증', credential: pollSource.credential, config: {
    kind: 'api', baseUrl: pollSource.url, authHeader: 'Authorization', authPrefix: 'Bearer', testPath: '/',
    headers: {}, ghostIds: [receiver.id],
  } })).connectionId);
  const source = { kind: 'poll' as const, connectionId, path: '/changes', itemsPointer: '/data/entries', idPointer: '/identity/key', pollSeconds: 91 };
  const activityId = String((await command(page, { type: 'activity.create', config: {
    scopeId, ghostId: receiver.id, name: '폴링 원본 유지', prompt: '새 항목을 읽고 요약한다.', acceptanceCriteria: '항목의 요약이 남는다.',
    source, execution: { kind: 'workspace' }, tools: ['read'],
    policy: { maxRunsPerDay: 1, maxConcurrent: 1, runTimeoutSeconds: 60, allowSelfCheck: false, minCheckSeconds: 60, externalActions: 'deny', delivery: 'changes' },
  } })).activityId);
  await command(page, { type: 'activity.pause', activityId, paused: true });
  await page.reload();
  await page.getByRole('button', { name: '폴링 원본 유지 편집', exact: true }).click();
  const pollForm = page.getByRole('form', { name: '활동 편집', exact: true });
  await expect(pollForm.getByRole('textbox', { name: '확인할 주소', exact: true })).toHaveValue('/changes');
  await expect(pollForm.getByLabel('목록 위치', { exact: true })).toHaveValue('/data/entries');
  await expect(pollForm.getByLabel('항목 구분 값 위치', { exact: true })).toHaveValue('/identity/key');
  await expect(pollForm.getByLabel('확인 주기 (분)', { exact: true })).toHaveValue(String(91 / 60));
  await pollForm.getByRole('textbox', { name: '이름', exact: true }).fill('이름만 바꾼 폴링');
  await pollForm.getByRole('button', { name: '저장', exact: true }).click();
  await expect(pollForm).toHaveCount(0);
  const saved = (await snapshot(page)).activities.find(activity => activity.id === activityId);
  expect(saved?.source).toEqual(source);
  expect(saved?.scopeId).toBe(scopeId);
  expect(saved?.name).toBe('이름만 바꾼 폴링');
});

for (const originalScope of ['project', 'global'] as const) {
  test(`discarded mixed attachments return to the composer and retain ${originalScope} attribution`, async ({ page, host }) => {
    await page.goto(`${host.baseUrl}/#/scopes`);
    const vault = join(host.root, `recovery-documents-${originalScope}`);
    mkdirSync(vault);
    const scopeId = String((await command(page, { type: 'scope.create', name: `회수 원본 ${originalScope}`, paths: [], vaultPath: vault })).scopeId);
    const routeScopeId = String((await command(page, { type: 'scope.create', name: `현재 화면 ${originalScope}`, paths: [] })).scopeId);
    await command(page, { type: 'document.save', scopeId, pageId: null, expectedHash: null, title: '회수 기준', body: '# 회수 기준\n\n원래 붙임을 보존한다.', profile: 'pdc-markdown/1' });
    const pages: PageSummary[] = await page.evaluate(async scopeId => {
      const response = await fetch(`/api/scopes/${encodeURIComponent(scopeId)}/pages`, { headers: { authorization: `Bearer ${window.__GHOST_TOKEN__}` } });
      if (!response.ok) throw new Error(`pages: ${response.status}`);
      return response.json();
    }, scopeId);
    const locator = pages.find(page => page.title === '회수 기준')!.locator;
    const artifact: ArtifactRef = await page.evaluate(async () => {
      const response = await fetch('/api/artifacts', { method: 'POST', headers: {
        authorization: `Bearer ${window.__GHOST_TOKEN__}`, 'Content-Type': 'text/plain', 'X-Ghost-File-Name': 'recovered.txt',
      }, body: 'Original attachment contents.' });
      if (!response.ok) throw new Error(`artifact upload: ${response.status}`);
      return response.json();
    });
    const receiver = (await snapshot(page)).ghosts.find(ghost => ghost.isDefault)!;
    const original: MessageSend = { type: 'message.send', conversationId: receiver.directConversationId, text: '돌려받을 메시지',
      scopeId: originalScope === 'project' ? scopeId : null,
      attachments: [artifact, { kind: 'page', scopeId, locator }, { kind: 'skill', name: 'ghost-guide' }],
    };
    const entry: OutboxEntry = { requestId: crypto.randomUUID(), command: original, state: 'failed', auto: true,
      createdAt: Date.now(), firstAttemptAt: null, skip: [], error: '회수 동작 검증용 보류 메시지',
    };
    await page.addInitScript(entry => localStorage.setItem('ghost:outbox', JSON.stringify([entry])), entry);
    await page.goto(`${host.baseUrl}/?recovery=${originalScope}#/ghosts/${receiver.id}?scope=${routeScopeId}`);
    await expect(page.locator('.outgoing').getByRole('button', { name: '버리기', exact: true })).toBeVisible();
    const composer = page.getByLabel(`${receiver.name}에게 메시지`, { exact: true });
    await composer.fill('작성 중인 글');
    await page.locator('.outgoing').getByRole('button', { name: '버리기', exact: true }).click();
    await expect(composer).toHaveValue('돌려받을 메시지\n\n작성 중인 글');
    await expect(page.getByRole('button', { name: 'recovered.txt 빼기', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: `회수 원본 ${originalScope} · ${locator} 붙임 빼기`, exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: '스킬 · ghost-guide 붙임 빼기', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: `현재 화면 ${originalScope} 프로젝트 빼기`, exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: `회수 원본 ${originalScope} 프로젝트 빼기`, exact: true })).toHaveCount(originalScope === 'project' ? 1 : 0);
    const sending = page.waitForRequest(request => {
      if (request.method() !== 'POST' || new URL(request.url()).pathname !== '/api/commands') return false;
      return request.postDataJSON()?.command?.type === 'message.send';
    });
    await page.getByRole('button', { name: '메시지 보내기', exact: true }).click();
    const sent = (await sending).postDataJSON().command;
    expect(sent).toEqual({ ...original, text: '돌려받을 메시지\n\n작성 중인 글' });
  });
}
