import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import type { Decision, Ghost, State, Work } from '@ghost/contract';
import { WorkspaceSidebar } from './WorkspaceSidebar';

const ghost = (id: string, isDefault = false, overrides: Partial<Ghost> = {}): Ghost => ({
  id, name: id, persona: '', look: { avatarId: null }, model: null, isDefault, state: 'active',
  tools: [], fallbacks: [], skills: [], attachments: [], deletedAt: null, directConversationId: `conv-${id}`, createdAt: 1, updatedAt: 1,
  ...overrides,
});

const decision = (id: string, ghostId: string): Decision => ({
  id, kind: 'question', ghostId, conversationId: `conv-${ghostId}`, workId: null, effectId: null,
  title: '방향 확인', detail: '', options: [], proposal: null, state: 'pending', answer: null, createdAt: 1, resolvedAt: null,
});

const state = (overrides: Partial<State> = {}): State => ({
  seq: 1,
  principal: { kind: 'owner' },
  runtime: { ready: true, detail: '', version: '0.0.0' },
  ghosts: [ghost('milo'), ghost('sage', true)],
  conversations: [
    { id: 'conv-sage', ghostId: 'sage', kind: 'direct', workId: null, title: '메인 대화', model: null, busy: false, createdAt: 1, lastActivityAt: 5 },
    { id: 'conv-old', ghostId: 'sage', kind: 'direct', workId: null, title: '이전 대화', model: null, busy: false, createdAt: 1, lastActivityAt: 2 },
  ],
  works: [],
  decisions: [],
  notifications: [],
  schedules: [],
  scopes: [{ id: 'sp1', name: '메모', paths: ['/v'], vaultPath: '/v', createdAt: 1, state: 'active', attachments: [], limits: {}, updatedAt: 1 }],
  policyRules: [], mcpServers: [], configRevisions: [], avatars: [],
  settings: { defaultModel: null, reviewModel: null, providers: [] },
  devices: [],
  sandboxes: [],
  ...overrides,
});

/** A roster whose first name is the default Ghost; `extra` adds conversations, decisions and so on. */
const team = (names: string[], extra: Partial<State> = {}): State => state({
  ghosts: names.map((name, index) => ghost(name, index === 0)),
  conversations: [],
  ...extra,
});

function render(overrides: Partial<Parameters<typeof WorkspaceSidebar>[0]> = {}) {
  return renderToStaticMarkup(createElement(WorkspaceSidebar, {
    state: state(), section: 'home', openGhostId: null,
    attentionCount: 2, status: { state: 'connected', label: '연결됨' }, navigate() {}, openGhost() {}, ...overrides,
  }));
}

/** The shared roster, with the main Ghost first. */
const ghostGroup = (html: string) => html.slice(html.indexOf('class="ghost-navigation-group sidebar-ghosts"'));

const project = (id: string, patch: Partial<State['scopes'][number]> = {}): State['scopes'][number] =>
  ({ id, name: `프로젝트-${id}`, paths: [], vaultPath: null, createdAt: 1, state: 'active', attachments: [], limits: {}, updatedAt: 1, ...patch });

const work = (id: string, scopeId: string | null, workState: Work['state']): Work => ({
  id, parentId: null, rootId: id, ghostId: 'writer', originConversationId: 'conv-writer', conversationId: null, title: id, brief: '',
  acceptance: { criteria: '', checks: [], reviewer: null }, state: workState, revision: 1, revisionsUsed: 0,
  deadlineAt: null, scopeId, attachments: [], slot: null, retry: null, budgetMinutes: 90, budgetUsedMs: 0, budgetSince: null, budgetExtended: false,
  hold: null, result: null, verdict: null, reason: null, createdAt: 1, startedAt: 1, endedAt: null, updatedAt: 1,
});

/** One project row: from its name to the end of its button. */
const projectRow = (html: string, name: string) => html.slice(html.indexOf(name), html.indexOf('</button>', html.indexOf(name)));

it('leads the shared roster with the selected, badged main Ghost', () => {
  const html = render({ section: 'ghosts', openGhostId: 'sage' });
  const roster = ghostGroup(html);
  const rows = [...roster.matchAll(/<button\b[^>]*class="presence-row__main"[^>]*>[\s\S]*?<\/button>/g)].map(([row]) => row);
  expect(rows).toHaveLength(2);
  expect(rows[0]).toContain('aria-current="page"');
  expect(rows[0]).toContain('>sage<');
  expect(rows[0]).toContain('>메인<');
  expect(rows[1]).toContain('>milo<');
  expect(rows[1]).not.toMatch(/aria-current|>메인</);
  expect(html).toContain('<span class="sr-only">확인 필요 </span>2');
});

it('keeps the work ledger in primary navigation and marks it alone when open', () => {
  const html = render({ section: 'work' });
  const buttons = html.slice(html.indexOf('class="sidebar-primary"'), html.indexOf('class="sidebar-scroll-frame"')).split('</button>');
  expect(buttons[0]).toContain('>홈<');
  expect(buttons[1]).toContain('>확인할 일<');
  expect(buttons[2]).toContain('>맡긴 일<');
  expect(buttons[2]).toContain('aria-current="page"');
  expect(html.match(/aria-current="page"/g)).toHaveLength(1);
});

it('marks the open Ghost while any of its conversations is on screen', () => {
  const html = render({ section: 'ghosts', openGhostId: 'sage' });
  const current = html.slice(html.indexOf('aria-current="page"'));
  expect(html.match(/aria-current="page"/g)).toHaveLength(1);
});

it('shows the sole main Ghost without a role badge, offers Ghost 추가 in the empty group and still lists projects', () => {
  const html = render({ state: team(['도우미']) });
  expect(html).toContain('도우미');
  expect(html).not.toContain('presence-row__main-mark');
  expect(ghostGroup(html)).toContain('Ghost 추가');
  expect(html.match(/>메모</g)).toHaveLength(1);
  expect(render({ state: team(['도우미'], { scopes: [] }) })).toContain('data-empty="" aria-label="새 프로젝트"');
});

it('lists every project once under 「프로젝트」, whoever works in it', () => {
  const html = render({ state: team(['main', 'writer', 'zeta'], { scopes: [project('novel'), project('dev')] }) });
  const directory = html.search(/href="#\/scopes"[^>]*>프로젝트<\/a>/);
  expect(directory).toBeGreaterThanOrEqual(0);
  expect(html.indexOf('프로젝트-novel')).toBeGreaterThan(directory);
  expect(html.match(/>프로젝트-novel</g)).toHaveLength(1);
  expect(html.match(/>프로젝트-dev</g)).toHaveLength(1);
  // No Ghost owns a project any more: its row offers no project of its own, and one + makes projects.
  expect(html).not.toContain('의 새 프로젝트');
  expect(html.match(/aria-label="새 프로젝트"/g)).toHaveLength(1);
});

it('marks only the current project and does not list unscoped sessions among projects', () => {
  const scoped = render({ section: 'scopes', selectedScope: 'sp1' });
  expect(scoped.match(/aria-current="page"/g)).toHaveLength(1);
  expect(scoped).toMatch(/aria-current="page" class="ghost-navigation-item sidebar-project"[^>]*>[\s\S]*?메모/);

  const unscoped = render({ section: 'coding', selectedScope: null, projectSignals: new Map([[null, 'waiting']]) });
  expect(unscoped.match(/aria-current="page"/g)).toHaveLength(1);
  expect(unscoped).toMatch(/aria-current="page" class="ghost-navigation-item"[^>]*>(?:(?!<\/button>)[\s\S])*?>코딩</);
  expect(unscoped).not.toContain('프로젝트 없음');
  expect(unscoped).toMatch(/href="#\/scopes"[^>]*>프로젝트<\/a>/);
});

it('shows what each project has in flight and waiting on the owner, the owner\'s turn in amber', () => {
  const html = render({ state: team(['main', 'writer'], {
    scopes: [project('novel'), project('dev'), project('quiet'), project('rest', { state: 'paused' })],
    works: [work('run-a', 'novel', 'running'), work('run-b', 'novel', 'verifying'), work('run-c', 'dev', 'running'), work('old', 'quiet', 'done')],
    decisions: [{ ...decision('d1', 'writer'), workId: 'run-c' }, { ...decision('d2', 'writer'), workId: 'run-a', state: 'answered', resolvedAt: 2 }],
  }), projectSignals: new Map([['dev', 'waiting']]) });
  expect(projectRow(html, '프로젝트-novel')).toContain('<span class="sr-only">맡긴 일 진행 중 </span>2');
  expect(projectRow(html, '프로젝트-novel')).not.toContain('data-tone="amber"');
  expect(projectRow(html, '프로젝트-dev')).toContain('<span class="sr-only">맡긴 일 진행 중 </span>1');
  expect(projectRow(html, '프로젝트-dev')).toMatch(/sidebar-project__indicators.*맡긴 일 진행 중 .*답변 대기.*sidebar-count" data-tone="amber"><span class="sr-only">확인 필요 <\/span>1/);
  expect(projectRow(html, '프로젝트-quiet')).not.toContain('sidebar-project__indicators');
  expect(projectRow(html, '프로젝트-rest')).toContain('일시 중지');
  expect(projectRow(html, '프로젝트-rest')).not.toContain('sidebar-count');
});

it('shows host trouble on the settings entry only once it is announced, toned by severity', () => {
  expect(render()).not.toContain('연결됨');
  expect(render({ status: { state: 'connecting', label: '연결 확인 중', quiet: true } })).not.toContain('연결 확인 중');
  expect(render({ status: { state: 'reconnecting', label: '재연결 중…', quiet: true } })).not.toContain('재연결 중…');
  expect(render({ status: { state: 'reconnecting', label: '재연결 중…' } })).toMatch(/data-tone="amber"[^>]*>재연결 중…/);
  expect(render({ status: { state: 'offline', label: '연결 끊김' } })).toMatch(/data-tone="danger"[^>]*>연결 끊김/);
});

it('never renders retired or deleted Ghosts, and dims a paused one', () => {
  const html = render({ state: state({ ghosts: [
    ghost('milo'), ghost('sage', true), ghost('gone', false, { state: 'retired' }), ghost('tomb', false, { deletedAt: 123 }),
    ghost('rest', false, { state: 'paused' }),
  ] }) });
  expect(html).toContain('milo');
  expect(html).toContain('sage');
  expect(html).not.toContain('gone');
  expect(html).not.toContain('tomb');
  expect(html.slice(html.indexOf('data-dimmed'))).toContain('rest');
});

it('clears owner-attention rings after a decision is resolved even while failed root and child work remain in history', () => {
  const failed: Work = {
    id: 'failed-root', parentId: null, rootId: 'failed-root', ghostId: 'sage',
    originConversationId: 'conv-sage', conversationId: null, title: 'Earlier failure', brief: 'Earlier work',
    acceptance: { criteria: '', checks: [], reviewer: null }, state: 'failed', revision: 1, revisionsUsed: 0,
    deadlineAt: null, scopeId: null, attachments: [], slot: null, retry: null, budgetMinutes: 90, budgetUsedMs: 0, budgetSince: null, budgetExtended: false, hold: null, result: null, verdict: null, reason: 'the deadline passed',
    createdAt: 1, startedAt: 1, endedAt: Date.now(), updatedAt: Date.now(),
  };
  const history = state({ works: [failed, { ...failed, id: 'failed-child', parentId: failed.id, ghostId: 'milo' }] });
  expect(render({ state: history, attentionCount: 0 })).not.toContain('data-presence="attention"');

  const waiting = { ...history, decisions: [decision('d1', 'milo')] };
  expect(render({ state: waiting, attentionCount: 1 }).match(/data-presence="attention"/g)).toHaveLength(1);
  const answered = { ...waiting, decisions: [{ ...waiting.decisions[0], state: 'answered' as const, resolvedAt: Date.now() }] };
  expect(render({ state: answered, attentionCount: 0 })).not.toContain('data-presence="attention"');

  const blocked = { ...answered, works: [...answered.works, { ...failed, id: 'blocked-work', state: 'blocked' as const, endedAt: null }] };
  expect(render({ state: blocked, attentionCount: 1 }).match(/data-presence="attention"/g)).toHaveLength(1);
});
