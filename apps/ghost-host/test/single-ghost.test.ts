import { expect, test } from 'bun:test';
import type { Command, Effect, ProjectArt } from '@ghost/contract';
import { CommandError } from '../src/core/errors.ts';
import { requireHandoffScope } from '../src/tools/shared.ts';
import { createToolSet } from '../src/tools/index.ts';
import { CODING_CONDUCT, DESIGN_CONDUCT, JUDGMENT } from '../src/core/conduct.ts';
import { Access } from '../src/core/access.ts';
import { execute } from '../src/core/commands.ts';
import { Core } from '../src/core/core.ts';
import { drawProject, parseProjectArt } from '../src/core/project-art.ts';
import { snapshot } from '../src/core/state.ts';
import { enterSingleGhost, singleToolAllowed } from '../src/core/single-ghost.ts';
import { Ledger } from '../src/ledger/ledger.ts';
import { FakeEngine, MemoryArtifacts, MemorySecrets, harness, noSandbox } from './support.ts';

function activate(previous: ReturnType<typeof harness>) {
  previous.core.stop();
  const core = new Core({ ledger: previous.ledger, artifacts: previous.artifacts, sandbox: noSandbox, secrets: new MemorySecrets(), log: () => {} });
  const engine = new FakeEngine();
  core.attach(engine);
  const command = (command: Command) => execute(core, new Access({ kind: 'owner' }), { requestId: crypto.randomUUID(), command }, { publicOrigin: 'http://localhost', documents: null });
  return { core, engine, ledger: previous.ledger, command };
}

test('a retired Work cannot acquire a Mac execution target through delegation', async () => {
  const { core, ledger } = activate(harness());
  try {
    const ghost = core.createGhost({ name: 'Ghost', persona: '', hostExecution: true });
    const input = { ghostId: ghost.id, title: 'Old', brief: 'Check', originConversationId: ghost.directConversationId };
    expect(() => core.works.createRoot({ ...input, execution: { kind: 'container' } })).toThrow('retired');
    const parent = core.works.createRoot({ ...input, execution: { kind: 'workspace' } });
    await core.idle();
    ledger.tx(() => ledger.putWork({ ...ledger.work(parent.id), execution: { kind: 'container' } }));
    expect(() => core.works.delegate(parent.id, { ...input, execution: { kind: 'workspace' } })).toThrow('legacy work');
  } finally { core.stop(); await core.idle(); ledger.close(); }
});

const art: ProjectArt = [{ paint: 'blue', d: 'M5 30 L58 6 L41 57 L26 41 Z' }, { paint: 'steel', d: 'M21 35 L58 6 L29 41 L21 54 Z' }];

test('project drawing accepts painted closed paths, not markup, resources or malformed coordinates', () => {
  expect(parseProjectArt(JSON.stringify(art))).toEqual(art);
  for (const patch of [{ href: 'file:///tmp/image' }, { paint: 'url(#a)' }, { d: '<svg/>' }, { d: 'M0 1 L12 Q1 2 Z' }, { d: 'M0 1 L2 2 L90 4 Z' }]) {
    expect(parseProjectArt(JSON.stringify([{ ...art[0], ...patch }, art[1]]))).toBeNull();
  }
});

test('project creation and the first chat share one drawing, outside configuration history', async () => {
  const { core, engine, ledger, command } = activate(harness());
  try {
    const names: string[] = [];
    const reply = Promise.withResolvers<string>();
    Object.assign(engine, { drawProject(name: string) { names.push(name); return reply.promise; } });
    ledger.tx(() => ledger.putSetting('defaultModel', { provider: 'mock', model: 'mock' }));
    const id = (await command({ type: 'scope.create', name: '비행 기록', paths: [] })).scopeId as string;
    await drawProject(core, id, 'chat');
    expect(names).toEqual(['비행 기록']);
    reply.resolve(JSON.stringify(art));
    await reply.promise;
    const view = () => snapshot(core, new Access({ kind: 'owner' })).scopes.find(s => s.id === id);
    expect(view()?.art).toEqual(art);
    expect(ledger.scope(id).art).toBeUndefined();
    await command({ type: 'scope.update', scopeId: id, name: '항공' });
    await drawProject(core, id, 'chat');
    expect(names).toHaveLength(1);
    expect(view()?.art).toEqual(art);
    await command({ type: 'scope.delete', scopeId: id });
    expect(ledger.setting('project-art:' + id, null)).toBeNull();
  } finally { core.stop(); await core.idle(); ledger.close(); }
});

test('the first project message illustrates an existing project without sending the message or path to the illustrator', async () => {
  const { core, engine, ledger, command } = activate(harness());
  try {
    await core.start();
    const names: string[] = [];
    Object.assign(engine, { drawProject: async (name: string) => { names.push(name); return JSON.stringify(art); } });
    const scopeId = (await command({ type: 'scope.create', name: '항공', paths: ['/tmp'] })).scopeId as string;
    expect(names).toEqual([]);
    ledger.tx(() => ledger.putSetting('defaultModel', { provider: 'mock', model: 'mock' }));
    const conversationId = (await command({ type: 'conversation.create', scopeId })).conversationId as string;
    await command({ type: 'message.send', conversationId, text: '비공개 초안' });
    expect(names).toEqual(['항공']);
    expect(ledger.scopeView(ledger.scope(scopeId)).art).toEqual(art);
  } finally { core.stop(); await core.idle(); ledger.close(); }
});

test('cutover keeps archive identity and effects, but never transfers execution or authority', async () => {
  const old = harness();
  const { ledger } = old;
  const one = old.core.createGhost({ name: '메인', persona: 'keep', tools: ['read', 'ghost_list', 'delegate'] });
  const archive = old.core.createGhost({ name: 'Writer', persona: 'private', tools: ['write', 'mail_send'], hostExecution: true });
  const oldWork = old.core.works.createRoot({ ghostId: archive.id, title: 'Old Work', brief: 'Existing', originConversationId: archive.directConversationId });
  const currentWork = old.core.works.createRoot({ ghostId: one.id, title: 'New Work', brief: 'Kept', originConversationId: one.directConversationId });
  const schedule = old.core.schedules.create({ ghostId: archive.id, prompt: 'old schedule', spec: { kind: 'at', at: Date.now() + 120_000 } });
  const activity = old.core.activities.create({ ghostId: archive.id, name: 'Old activity', prompt: 'do not rebind', acceptanceCriteria: 'Report', source: { kind: 'schedule', spec: { kind: 'every', seconds: 600, startAt: Date.now() } }, execution: { kind: 'workspace' }, tools: ['write'], policy: { maxRunsPerDay: 1, maxConcurrent: 1, runTimeoutSeconds: 60, externalActions: 'deny', allowSelfCheck: false, minCheckSeconds: 60, delivery: 'changes' } });
  await old.core.idle();
  const chat = ledger.work(oldWork.id).conversationId!;
  const effect = (id: string): Effect => ({ id, conversationId: chat, workId: oldWork.id, callId: id, tool: 'mail_send', inputDigest: '0'.repeat(64), summary: 'message to existing recipient', state: 'pending', result: null, createdAt: 1, endedAt: null });
  ledger.tx(() => {
    for (const id of ['never-started', 'interrupted']) ledger.putEffect(effect(id));
    old.core.decisions.open({ kind: 'approve_effect', ghostId: archive.id, conversationId: chat, workId: oldWork.id, effectId: 'never-started', title: 'Old approval', detail: '', options: [], proposal: null });
  });
  const { core, engine, command } = activate(old);
  try {
    await core.start();
    await core.idle();
    expect(ledger.defaultGhost()).toMatchObject({ id: one.id, name: 'Ghost', persona: 'keep', hostExecution: false, tools: ['read', 'delegate'], directConversationId: one.directConversationId });
    expect(ledger.ghost(archive.id)).toMatchObject({ state: 'retired', persona: 'private', hostExecution: true });
    expect(ledger.conversation(archive.directConversationId).ghostId).toBe(archive.id);
    expect(ledger.work(oldWork.id)).toMatchObject({ state: 'cancelled', ghostId: archive.id });
    expect(ledger.work(currentWork.id).state).toBe('running');
    expect(ledger.schedule(schedule.id).state).toBe('paused');
    expect(ledger.activity(activity.id)).toMatchObject({ paused: true, ghostId: archive.id });
    expect(ledger.effect('never-started').state).toBe('denied');
    expect(ledger.effect('interrupted').state).toBe('unknown');
    const decision = ledger.pendingDecisions({ effectId: 'interrupted' })[0]!;
    expect(decision.kind).toBe('reconcile_effect');
    await expect(command({ type: 'ghost.create', name: 'Second', persona: '' })).rejects.toThrow('더 이상');
    await expect(command({ type: 'ghost.update', ghostId: archive.id, state: 'active' })).rejects.toThrow('보관된');
    await expect(command({ type: 'conversation.create', ghostId: archive.id })).rejects.toThrow('보관된');
    await expect(command({ type: 'schedule.update', scheduleId: schedule.id, paused: false })).rejects.toThrow('보관된');
    await expect(command({ type: 'activity.pause', activityId: activity.id, paused: false })).rejects.toThrow('보관된');
    await expect(command({ type: 'message.send', conversationId: archive.directConversationId, text: 'No' })).rejects.toThrow('보관된');
    const created = await command({ type: 'conversation.create' });
    expect(ledger.conversation(String(created.conversationId)).ghostId).toBe(one.id);
    await command({ type: 'decision.resolve', decisionId: decision.id, outcome: 'approve' });
    expect(ledger.effect('interrupted').state).toBe('done');
    await enterSingleGhost(core);
    expect(engine.to(chat)).toEqual([]);
    expect(ledger.ghosts()).toHaveLength(2);
  } finally { core.stop(); await core.idle(); ledger.close(); }
});

test('a project task alone does not trigger an unscoped check or appear in its live Work', async () => {
  const { core, ledger, engine } = activate(harness());
  try {
    await core.start();
    const ghost = ledger.defaultGhost()!;
    ledger.tx(() => ledger.putScope({ id: 'other', name: 'Other', paths: [], vaultPath: null, state: 'active', attachments: [], limits: {}, createdAt: 1, updatedAt: 1 }));
    const options = { ghostId: ghost.id, originConversationId: ghost.directConversationId, brief: 'Read' };
    const other = core.works.createRoot({ ...options, scopeId: 'other', title: 'Other project' });
    await core.idle();
    core.autonomy.setEnabled(ghost.id, true);
    const now = Date.now();
    const checks = () => [...engine.submissions.values()].filter(item => item.submission.origin === 'schedule');
    await core.autonomy.plan(ghost, ghost.id, { at: now + 3600000, intent: 'Check progress' }, now);
    await core.autonomy.tick(now + 3700000);
    expect(checks()).toHaveLength(0);
    const own = core.works.createRoot({ ...options, title: 'My task' });
    await core.idle();
    await core.autonomy.plan(ghost, ghost.id, { at: now + 7200000, intent: 'Check progress' }, now + 3700000);
    await core.autonomy.tick(now + 7300000);
    expect(checks()).toHaveLength(1);
    const prompt = checks()[0]!.submission.text;
    expect(prompt).toContain(`work_id=${own.id}`);
    expect(prompt).not.toContain(other.title);
    expect(prompt).not.toContain(other.id);
    expect(prompt).not.toMatch(/goal_propose|work_create|Team plans/);
    expect(prompt).toContain('plan_next');
  } finally { core.stop(); await core.idle(); ledger.close(); }
});

test('single Ghost keeps only unfinished roots in this chat and loads procedures by actual execution', async () => {
  const { core, ledger } = activate(harness());
  try {
    await core.start();
    const ghost = { ...ledger.defaultGhost()!, tools: ['work_list'] };
    const chat = ledger.conversation(ghost.directConversationId);
    const tools = createToolSet({ core, sandbox: noSandbox as never, memory: null, documents: null, skills: null });
    const options = { ghostId: ghost.id, originConversationId: chat.id, brief: 'private input' };
    const root = core.works.createRoot({ ...options, title: 'Unfinished research' });
    await core.idle();
    const work = ledger.work(root.id);
    const execution = ledger.conversation(work.conversationId!);
    const context = (c = chat, grants = ghost.tools) => tools.contextFor!(c, { ...ghost, tools: grants }, null);
    expect(await context()).toContain(work.title);
    const child = core.works.delegate(work.id, { ghostId: ghost.id, title: 'Internal step', brief: 'Independent evidence' });
    await core.idle();
    expect(await context()).not.toContain(child.title);
    core.works.complete(child.id, { summary: 'Evidence', artifacts: [] });
    await core.idle();
    const review = ledger.conversations({ kind: 'review' }).find(c => c.workId === child.id)!;
    expect(await context(review)).not.toContain(work.title);
    core.works.applyVerdict(child.id, { outcome: 'pass', source: 'review', reasons: 'Checked', at: Date.now() }, review.id);
    await core.idle();
    expect(await context()).not.toContain(work.brief);
    expect(await context(chat, [])).not.toContain(work.title);
    expect(await context({ ...chat, id: 'another' })).not.toContain(work.title);
    ledger.tx(() => ledger.putScope({ id: 'another', name: 'Other', paths: [], vaultPath: null, state: 'active', attachments: [], limits: {}, createdAt: 1, updatedAt: 1 }));
    expect(await context({ ...chat, scopeId: 'another' })).not.toContain(work.title);
    expect(await context(execution)).not.toContain(work.title);
    const direct = tools.instructionsFor(chat, ghost, null);
    expect(direct).toContain(JUDGMENT);
    const base = tools.instructionsFor(execution, ghost, work);
    expect(base).toContain(JUDGMENT);
    // Browser selection must be possible before tool_search loads plugin instructions.
    for (const prompt of [direct, base]) expect(prompt).toMatch(/default to Ghost.*browser_open/);
    expect(base).not.toMatch(/installed Ghost|teammate|assignee/);
    expect(base).not.toContain(DESIGN_CONDUCT);
    expect(base).not.toContain(CODING_CONDUCT);
    const procedure = (names: string[], target = work) =>
      tools.toolInstructionsFor!(execution, ghost, new Set(names), target) ?? '';
    expect(procedure(['write'])).not.toContain(CODING_CONDUCT);
    const checkout = { ...work, execution: { kind: 'workspace' as const, cwd: '/repo' } };
    expect(procedure(['read'], checkout)).not.toContain(CODING_CONDUCT);
    expect(procedure(['edit'], checkout)).toContain(CODING_CONDUCT);
    expect(procedure(['delegate'])).toContain('delegate');
    core.works.complete(work.id, { summary: 'Result', artifacts: [] });
    await core.idle();
    expect(await context()).not.toContain(work.title);
  } finally { core.stop(); await core.idle(); ledger.close(); }
});

test('the default core has one identity and ranks only commitments from this turn’s scope', async () => {
  const ledger = new Ledger(':memory:');
  const core = new Core({ ledger, artifacts: new MemoryArtifacts(), sandbox: noSandbox, secrets: new MemorySecrets(), log() {} });
  core.attach(new FakeEngine());
  try {
    await core.start();
    const ghost = ledger.defaultGhost()!;
    const chat = ledger.conversation(ghost.directConversationId);
    expect(() => core.createGhost({ name: 'Extra', persona: '' })).toThrow('already exists');
    const skills = Array.from({ length: 10 }, (_, i) => ({ name: 'skill-' + i, description: i === 9 ? 'shipping' : 'other' }));
    const tools = createToolSet({ core, sandbox: noSandbox as never, memory: null, documents: null,
      skills: { catalog: () => skills, list: () => [], body: () => '', readFile: () => '' } });
    const create = (prompt: string, seconds: number) => core.schedules.create({
      ghostId: ghost.id, conversationId: chat.id, spec: { kind: 'at', at: Date.now() + seconds * 1000 }, prompt,
    });
    for (let i = 1; i <= 9; i++) create('Other reminder ' + i, 3600 + i);
    const reminder = create('shipping status\nPrivate details', 7200);
    const get = (query: string, toolsGranted = ['schedule_list', 'skill_read']) => tools.contextFor!(chat,
      { ...ghost, tools: toolsGranted, skills: skills.map(item => item.name) }, null, null, [], query);
    expect(await get('other')).not.toContain(reminder.id);
    const selected = await get('shipping');
    expect(selected).toContain(reminder.id);
    expect(selected).not.toContain('Private details');
    expect(selected).toContain('skill-9');
    expect(await get('shipping', [])).not.toContain(reminder.id);
    expect(await get('shipping', [])).not.toContain('skill-9');
    expect(core.autonomy.enabled(ghost.id)).toBe(false);
    expect(tools.all().flatMap(ext => ext.tools ?? []).find(tool => tool.name === 'work_create')?.parameters)
      .not.toHaveProperty('properties.initiative');
  } finally { core.stop(); await core.idle(); ledger.close(); }
});

test('responsibilities rotate by scope, isolate settled evidence and skip paused goals', async () => {
  const { core, ledger, engine } = activate(harness());
  try {
    await core.start();
    const ghost = ledger.defaultGhost()!;
    const tools = createToolSet({ core, sandbox: noSandbox as never, memory: null, documents: null, skills: null });
    expect(tools.all().flatMap(ext => ext.tools?.map(tool => tool.name) ?? []))
      .not.toContain('ghost_list');
    expect(tools.all().some(ext => ext.name === 'ghost.main' || ext.name === 'ghost.decision-settlement')).toBe(false);
    for (const id of ['alpha', 'beta']) {
      ledger.tx(() => ledger.putScope({ id, name: id, paths: [], vaultPath: null, state: 'active', attachments: [], limits: {}, createdAt: 1, updatedAt: 1 }));
      core.goals.create({ title: 'Goal ' + id, why: 'Why ' + id, scopeId: id, signal: 'Measure ' + id });
      const work = core.works.createRoot({ ghostId: ghost.id, originConversationId: ghost.directConversationId, title: 'Task ' + id, scopeId: id, brief: 'Research' });
      await core.idle();
      core.works.complete(work.id, { summary: 'Done', artifacts: [] });
      await core.idle();
    }
    const now = Date.now();
    const checks = () => [...engine.submissions.values()].filter(item => item.submission.origin === 'schedule').map(item => item.submission);
    core.autonomy.setEnabled(ghost.id, true);
    const next = async (i: number) => {
      const at = now + i * 3600000;
      await core.autonomy.plan(ghost, ghost.id, { at, intent: 'Global only' }, at - 3600000);
      await core.autonomy.tick(at + 1);
    };
    await next(1);
    await next(2);
    const [first, second] = checks();
    expect(new Set([first?.scopeId, second?.scopeId])).toEqual(new Set(['alpha', 'beta']));
    for (const check of checks()) {
      const id = check.scopeId!;
      expect(check.text).not.toContain('Why ' + id);
      const wake = core.newConversation(ghost.id, 'wake', null, 'Check');
      ledger.tx(() => ledger.putConversation(wake));
      const current = () => tools.contextFor!(wake, ghost, null, id);
      expect(await current()).toContain('Why ' + id);
      core.goals.update(core.goals.goals(id)[0]!.id, { why: 'Changed ' + id });
      expect(await current()).toContain('Changed ' + id);
      expect(await current()).not.toContain('Why ' + id);
      expect(check.text).toContain('Task ' + id);
      expect(check.text).not.toContain(id === 'alpha' ? 'beta' : 'alpha');
      expect(check.text).not.toMatch(/Global only|plan_next|goal_propose/);
    }
    core.goals.update(core.goals.goals(first!.scopeId)[0]!.id, { state: 'paused' });
    await next(3);
    expect(checks()[2]?.scopeId).toBe(second!.scopeId);
    expect(checks()[2]?.text).not.toContain('Task ' + second!.scopeId);
    core.goals.update(core.goals.goals(second!.scopeId)[0]!.id, { state: 'closed' });
    await next(4);
    expect(checks()).toHaveLength(3);
  } finally { core.stop(); await core.idle(); ledger.close(); }
});

test('an unavailable model defers only the browser return wake across restart', async () => {
  const { core, engine, ledger } = activate(harness());
  try {
    await core.start();
    const ghost = ledger.defaultGhost()!;
    const decision = core.decisions.ask(ghost.directConversationId, '직접 조작', 'browser', [], undefined,
      { browserHandoff: { ownerInitiated: true, url: null, live: true, reason: 'owner' } });
    const submit = engine.submit.bind(engine);
    engine.submit = async () => { throw new CommandError('unavailable', 'no model'); };
    await core.decisions.resolve(decision.id, { outcome: 'answer', answer: 'continue' });
    expect(ledger.decision(decision.id).state).toBe('answered');
    expect(ledger.decisionsAwaitingFollowUp().map(d => d.id)).toContain(decision.id);
    expect(ledger.findNotification('browser-return:' + decision.id)).toBeTruthy();
    await core.decisions.recover();
    engine.submit = submit;
    await core.decisions.settleExpired();
    await core.decisions.recover();
    expect(engine.submissions.get('decision:' + decision.id)?.submission.text).toContain('continue');
    expect(ledger.decisionsAwaitingFollowUp().map(d => d.id)).not.toContain(decision.id);
  } finally { core.stop(); await core.idle(); ledger.close(); }
});

test('browser takeover requires a live owner conversation and the current tool grant', async () => {
  const { core, ledger } = activate(harness());
  try {
    await core.start();
    const ghost = ledger.defaultGhost()!;
    ledger.tx(() => ledger.putGhost({ ...ghost, tools: ['browser_handoff'] }));
    expect(requireHandoffScope(core, ghost.directConversationId).ghost.id).toBe(ghost.id);
    const wake = core.newConversation(ghost.id, 'wake', null, 'Observe');
    ledger.tx(() => ledger.putConversation(wake));
    expect(() => requireHandoffScope(core, wake.id)).toThrow();
    ledger.tx(() => ledger.putGhost({ ...ghost, tools: [] }));
    expect(() => requireHandoffScope(core, ghost.directConversationId)).toThrow();
  } finally { core.stop(); await core.idle(); ledger.close(); }
});

test('autonomous reads cannot create Work and a same-identity review is bound to its own attempt', async () => {
  const { core, ledger, engine, command } = activate(harness());
  try {
    await core.start();
    const ghost = ledger.defaultGhost()!;
    const wake = core.newConversation(ghost.id, 'wake', null, 'Look');
    ledger.tx(() => ledger.putConversation(wake));
    expect(singleToolAllowed(core, wake, 'mail_read')).toBe(true);
    for (const tool of ['mail_send', 'browser_open', 'host_command_propose', 'work_create', 'mcp.example.write', 'ghost_create']) expect(singleToolAllowed(core, wake, tool)).toBe(false);
    expect(() => core.works.createRoot({ ghostId: ghost.id, title: 'Auto work', brief: 'No', originConversationId: wake.id })).toThrow('읽기 전용');
    const { workId } = await command({ type: 'work.create', title: 'Review me', brief: 'Durable root' });
    await core.idle();
    const root = ledger.work(String(workId));
    const child = core.works.delegate(root.id, { title: 'Part', brief: 'Do independently', ghostId: ghost.id });
    await core.idle();
    core.works.complete(child.id, { summary: 'First result', artifacts: [] });
    await core.idle();
    const review = ledger.conversations({ kind: 'review' }).find(row => row.workId === child.id)!;
    expect(review).toMatchObject({ ghostId: ghost.id, kind: 'review' });
    expect(review.id).not.toBe(ledger.work(child.id).conversationId);
    expect(engine.to(review.id)).toHaveLength(1);
    const verdict = { outcome: 'revise' as const, source: 'review' as const, reasons: 'Missing observation', at: Date.now() };
    expect(() => core.works.applyVerdict(child.id, verdict, ledger.work(child.id).conversationId!)).toThrow('current evidence');
    core.works.applyVerdict(child.id, verdict, review.id);
    await core.idle();
    core.works.complete(child.id, { summary: 'Revised result', artifacts: [] });
    await core.idle();
    const fresh = ledger.conversations({ kind: 'review' }).find(row => row.workId === child.id && row.id !== review.id)!;
    expect(fresh.id).not.toBe(review.id);
    expect(() => core.works.applyVerdict(child.id, verdict, review.id)).toThrow('current evidence');
    core.works.applyVerdict(child.id, { ...verdict, outcome: 'pass', reasons: 'Checked the revised evidence' }, fresh.id);
    await core.idle();
    expect(ledger.work(child.id).verdict?.source).toBe('review');
  } finally { core.stop(); await core.idle(); ledger.close(); }
});
