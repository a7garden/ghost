import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { ArrowLeft, ArrowRight, Lock, MessageCircle, RotateCcw, Square, X } from 'lucide-react';
import { BROWSER_TOOLS, CODE_TOOLS, DESKTOP_TOOLS, FINANCE_TOOLS, GHOST_TOOLS, HOST_TOOLS, MAIL_TOOLS, VAULT_TOOLS, type AutonomyPlan, type Command, type Ghost, type GhostTool, type ModelRef, type SkillCatalog } from '@ghost/contract';
import { Button, InlineError, Input, SettingsGroup, SettingsRow, SkeletonRows, Switch } from '../ui';
import { ghostSettingsDetails, ghostSettingsPath, type GhostSettingsDetail } from '../pets/settingsNavigation';
import { useHost } from '../host/context';
import { useHostState } from '../host/store';
import { DotAvatar } from '../components/DotAvatar';
import { StateGlyph } from '../components/agent/StateGlyph';
import { Modal } from '../components/Modal';
import { GhostDesignEditor } from './GhostDesign';
import { GhostMemory } from './GhostMemory';
import { toneFor } from './ghostState';
import { uiTerms } from '../uiText';
import './ghost-settings.css';
import { blurTouchSearchOnEnter } from '../ui/adaptive';
import { FallbackSteps, ModelChoice, editFallbacks, modelName, type FallbackAction } from './fallbacks';
import { toolLabels } from './toolLabels';
import { PatternGrants } from './PatternGrants';
import { GhostAttachments } from './GhostAttachments';
import { GhostInstruction } from './GhostInstruction';
import './GhostSettings.css';

export { MAX_FALLBACKS, editFallbacks, type FallbackAction } from './fallbacks';

/** 용도별 묶음. contract의 GHOST_TOOLS를 따르고 여기 없는 새 도구는 기타로 내려간다. Exported for the coverage test. */
export const toolGroups: readonly { title: string; tools: readonly GhostTool[]; privileged?: boolean }[] = [
  { title: '맡긴 일', tools: ['work_create', 'work_list', 'work_inspect', 'work_update', 'work_cancel'] },
  { title: '하위 작업과 결과', tools: ['delegate', 'publish_artifact', 'subagent_run'] },
  { title: '파일과 명령', tools: ['read', 'write', 'edit', 'bash'] },
  { title: '웹', tools: ['web_search', 'web_read', 'reach'] },
  { title: '연결', tools: ['connection_list', 'connection_register', 'connection_request'] },
  { title: '브라우저', tools: [...BROWSER_TOOLS] },
  { title: '금고', tools: [...VAULT_TOOLS] },
  { title: '메일', tools: [...MAIL_TOOLS] },
  { title: '스킬', tools: ['skill_read'] },
  { title: '문서', tools: ['document_scopes', 'document_list', 'document_read', 'document_propose'] },
  { title: '반복 작업', tools: ['schedule_create', 'schedule_list', 'schedule_cancel'] },
  { title: '자동 활동', tools: ['activity_propose'] },
  { title: '구성', tools: ['scope_create', 'scope_update', 'scope_attach', 'scope_delete', 'slot_set', 'slot_delete', 'limits_set', 'rule_create', 'rule_update', 'rule_delete', 'rule_propose', 'mcp_create', 'mcp_update', 'mcp_delete', 'config_revert', 'config_history', 'metrics_read'] },
  { title: '목표', tools: ['goal_list', 'goal_propose', 'milestone_plan', 'milestone_update'] },
  { title: 'Mac', tools: [...HOST_TOOLS], privileged: true },
  { title: '코딩 세션에서 일하기', tools: [...CODE_TOOLS], privileged: true },
  { title: 'PC 조작', tools: [...DESKTOP_TOOLS], privileged: true },
  { title: '자산', tools: [...FINANCE_TOOLS], privileged: true },
];
const groupedTools = new Set<GhostTool>(toolGroups.flatMap(group => [...group.tools]));
const otherTools = GHOST_TOOLS.filter(tool => tool !== 'ghost_list' && !groupedTools.has(tool));
const allToolGroups = [...toolGroups, ...(otherTools.length ? [{ title: '기타', tools: otherTools, privileged: false }] : [])];
export function settingsRoster(ghosts: readonly Ghost[]): Ghost[] {
  return ghosts.filter(ghost => ghost.isDefault && ghost.deletedAt === null);
}

export function GhostSettings({ onChat, navigate, selectedDetail }: {
  onChat(): void;
  navigate(path: string): void;
  selectedDetail?: GhostSettingsDetail;
}) {
  const { store } = useHost();
  const { state } = useHostState(store);
  const [ghost] = settingsRoster(state?.ghosts ?? []);
  return <section className="ghost-settings-page" aria-label={uiTerms.ghostSettings}>
    <div className="ghost-settings-page__detail">
      {ghost && <GhostSheet key={ghost.id} ghost={ghost} detail={selectedDetail} navigate={navigate} onChat={onChat}/>}
    </div>
  </section>;
}

/** Saves a change and reports failure in place; the newest request wins the status line. */
function useSaver() {
  const { client } = useHost();
  const [error, setError] = useState('');
  const [pending, setPending] = useState(0);
  const save = async (command: Parameters<typeof client.send>[0]) => {
    setError(''); setPending(count => count + 1);
    try { await client.send(command); return true; }
    catch (reason) { setError(reason instanceof Error ? reason.message : '저장하지 못했습니다. 다시 시도해 주세요.'); return false; }
    finally { setPending(count => count - 1); }
  };
  return { save, error, saving: pending > 0 };
}

/** The exact command a fallback edit saves. Pure, so tests pin what goes on the wire. */
export function fallbacksCommand(ghostId: string, fallbacks: readonly ModelRef[], action: FallbackAction):
  { type: 'ghost.update'; ghostId: string; fallbacks: ModelRef[] } {
  return { type: 'ghost.update', ghostId, fallbacks: editFallbacks(fallbacks, action) };
}

/** The next skill list after one toggle: picking order, unique. Pure; tests pin it. */
export function toggleSkill(skills: readonly string[], name: string, on: boolean): string[] {
  return on ? (skills.includes(name) ? [...skills] : [...skills, name]) : skills.filter(skill => skill !== name);
}

/** When and why a Ghost looks again on its own. */
function planLine(plan: AutonomyPlan | undefined): ReactNode {
  if (!plan) return undefined;
  if (!plan.enabled) return '스스로 다음 점검을 예약하지 않습니다.';
  if (plan.nextAt === null) return undefined;
  const at = new Date(plan.nextAt).toLocaleString('ko-KR', { month: 'short', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit' });
  return <>다음 <time dateTime={new Date(plan.nextAt).toISOString()}>{at}</time>{plan.intent ? ` · ${plan.intent}` : ''}</>;
}

/** One Ghost's sheet; exported for tests. */
export function GhostSheet({ ghost, detail, navigate, onChat }: {
  ghost: Ghost; detail?: GhostSettingsDetail; navigate(path: string): void; onChat(): void;
}) {
  const { store, client } = useHost();
  const { state } = useHostState(store);
  const { save, error, saving } = useSaver();
  const [designing, setDesigning] = useState(false);
  const sheet = useRef<HTMLDivElement>(null);
  const priorDetail = useRef<GhostSettingsDetail | undefined>(undefined);
  const sandbox = state?.sandboxes.find(item => item.ghostId === ghost.id);
  const plan = state?.autonomy?.find(item => item.ghostId === ghost.id);
  const effectiveModel = ghost.model ?? state?.settings.defaultModel;
  const modelSummary = effectiveModel ? modelName(state?.settings, effectiveModel) : undefined;
  useLayoutEffect(() => {
    const previous = priorDetail.current;
    priorDetail.current = detail;
    if (previous === detail) return;
    const scroller = sheet.current?.closest('.ghost-settings__content');
    if (scroller) scroller.scrollTop = 0;
    if (detail) sheet.current?.querySelector<HTMLElement>('[data-ghost-detail-heading]')?.focus({ preventScroll: true });
    else sheet.current?.querySelector<HTMLElement>(`[data-ghost-detail-link="${previous}"]`)?.focus({ preventScroll: true });
  }, [detail]);
  const follow = (event: MouseEvent<HTMLAnchorElement>, path: string) => {
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    event.preventDefault(); navigate(path);
  };
  const update = (patch: Partial<Pick<Ghost, 'name' | 'persona' | 'state' | 'tools' | 'fallbacks' | 'skills' | 'hostExecution'>> & { model?: ModelRef | null }) =>
    save({ type: 'ghost.update', ghostId: ghost.id, ...patch });
  return <div ref={sheet} className="ghost-sheet" aria-busy={saving}>
    <header className="ghost-sheet__identity">
      <button type="button" className="ghost-sheet__portrait" aria-label={`${ghost.name} 꾸미기`} title="꾸미기" onClick={() => setDesigning(true)}>
        <DotAvatar profileId={ghost.id} tone={toneFor(ghost.id)} size={48}/>
      </button>
      <div className="ghost-sheet__who">
        <NameField key={ghost.name} name={ghost.name} onSave={name => update({ name })}/>
      </div>
      <Button type="button" variant="outline" className="ghost-sheet__chat" onClick={onChat}><MessageCircle aria-hidden="true"/>대화</Button>
    </header>
    {error && <div className="ghost-sheet__feedback" role="status"><InlineError>{error}</InlineError></div>}
    {detail ? <>
      <div className="ghost-sheet__subhead">
        <a href={`#${ghostSettingsPath(ghost.id)}`} onClick={event => follow(event, ghostSettingsPath(ghost.id))}><ArrowLeft aria-hidden="true"/>개요</a>
        <h2 tabIndex={-1} data-ghost-detail-heading>{ghostSettingsDetails[detail]}</h2>
      </div>
      {detail === 'memory' && <GhostMemory ghost={ghost}/>}
      {detail === 'model' && <div className="ghost-sheet__model"><ModelRoute ghost={ghost} save={save}/></div>}
      {detail === 'access' && <GhostAccess ghost={ghost} saving={saving} update={update}/>}
      {detail === 'attachments' && <div className="ghost-sheet__model"><GhostAttachments key={JSON.stringify(ghost.attachments)} ghost={ghost}/></div>}
    </> : <>
      <div className="ghost-sheet__persona">
        <GhostInstruction title={uiTerms.persona} description="Ghost가 일하는 방식과 지켜야 할 원칙" text={ghost.persona} maxLength={8192}
          onSave={persona => client.send({ type: 'ghost.update', ghostId: ghost.id, persona })}/>
      </div>
      <Panel title="작동 방식">
        <SettingsRow label="스스로 일하기" description={planLine(plan)}>
          <Switch checked={plan?.enabled !== false} disabled={saving} aria-label="스스로 일하기"
            onCheckedChange={next => void save({ type: 'autonomy.set', ghostId: ghost.id, enabled: next })}/>
        </SettingsRow>
      </Panel>
      <nav className="ghost-sheet__links" aria-label="Ghost 세부 설정">
        {([
          ['model', modelSummary ? `${ghost.model ? '' : '기본 모델 · '}${modelSummary}` : '지정되지 않음'],
          ['access', ghost.hostExecution ? 'PC 직접 실행 허용됨' : '기본 권한과 개별 설정'],
          ['memory', '파일명과 본문 검색'],
          ['attachments', ghost.attachments.length ? `${ghost.attachments.length}개 첨부됨` : '첨부 없음'],
        ] as const).map(([id, value]) => {
          const path = ghostSettingsPath(ghost.id, id);
          return <a key={id} className="ghost-detail-link" data-ghost-detail-link={id}
            href={`#${path}`} onClick={event => follow(event, path)}>
            <span>{ghostSettingsDetails[id]}</span><small>{value}</small><ArrowRight aria-hidden="true"/>
          </a>;
        })}
      </nav>
      {sandbox && sandbox.state !== 'none' && <Panel title="샌드박스"><SandboxStrip ghostId={ghost.id} state={sandbox.state} detail={sandbox.detail}/></Panel>}
    </>}

    {designing && <Modal title={`${ghost.name} 꾸미기`} onClose={() => setDesigning(false)} className="sm:max-w-[760px]"><GhostDesignEditor ghostId={ghost.id}/></Modal>}
  </div>;
}

/** One route: the effective primary, then up to three ordered alternatives. */
function ModelRoute({ ghost, save }: { ghost: Ghost; save(command: Command): Promise<boolean> }) {
  const { store } = useHost();
  const { state } = useHostState(store);
  const [pending, setPending] = useState(false);
  const inFlight = useRef(false);
  const primary = ghost.model ?? state?.settings.defaultModel;
  const commit = async (command: Command) => {
    if (inFlight.current) return;
    inFlight.current = true; setPending(true);
    try { await save(command); }
    finally { inFlight.current = false; setPending(false); }
  };
  const act = (action: FallbackAction) => void commit(fallbacksCommand(ghost.id, ghost.fallbacks, action));
  // 자기 목록이 없으면 기본 대체 모델을 따른다. 실제로 쓰이는 것만 보인다 — 먼저 쓰는 모델과 같은 것은 런타임이 건너뛴다.
  // 소유자가 이 Ghost 를 「대체 모델 없음」으로 두면 기본 목록도 따르지 않는다(한 공급자에 묶어 둘 Ghost 용).
  const optedOut = state?.settings.noFallbackGhosts ?? [];
  const follows = !optedOut.includes(ghost.id);
  const defaults = ghost.fallbacks.length === 0
    ? (state?.settings.defaultFallbacks ?? []).filter(ref => !primary || ref.provider !== primary.provider || ref.model !== primary.model)
    : [];
  const inherited = follows ? defaults : [];
  const setFollows = (on: boolean) => void commit({ type: 'settings.update',
    noFallbackGhosts: on ? optedOut.filter(id => id !== ghost.id) : [...optedOut.filter(id => id !== ghost.id), ghost.id] });
  return <div className="model-route" aria-busy={pending}>
    <ol className="model-route__steps" aria-label="모델 사용 순서">
      <li className="model-route__step" data-primary>
        <span className="model-route__node" aria-hidden="true"><span/></span>
        <div className="model-route__choice">
          <span className="model-route__label">먼저 사용</span>
          <ModelChoice label="기본 모델 선택" value={ghost.model} excluded={ghost.fallbacks} disabled={pending} onChange={model => void commit({ type: 'ghost.update', ghostId: ghost.id, model })}/>
        </div>
      </li>
      {inherited.map((ref, index) => <li key={`inherited:${ref.provider}/${ref.model}`} className="model-route__step" data-inherited>
        <span className="model-route__node" aria-hidden="true">{index + 1}</span>
        <div className="model-route__choice">
          <span className="model-route__label">기본 대체 {index + 1}</span>
          <span className="model-route__inherited">{modelName(state?.settings, ref)}</span>
        </div>
      </li>)}
      <FallbackSteps fallbacks={ghost.fallbacks} primary={primary ?? null} pending={pending} onAction={act}/>
    </ol>
    {defaults.length > 0 && <label className="model-route__follow">
      <span>기본 대체 모델 따르기<small>{follows ? '끄면 이 Ghost는 대체 모델 없이 한 모델만 씁니다.' : '이 Ghost는 대체 모델 없이 한 모델만 씁니다.'}</small></span>
      <Switch checked={follows} disabled={pending} onCheckedChange={setFollows} aria-label="기본 대체 모델 따르기"/>
    </label>}
    {(inherited.length > 0 || ghost.fallbacks.length > 0) && <p className="model-route__hint">{inherited.length
      ? '여기서 추가하면 기본 대체 모델 대신 이 Ghost만의 목록을 씁니다.'
      : '연결 오류·사용 한도에 걸리면 다음 모델로 이어갑니다.'}</p>}
  </div>;
}

function GhostAccess({ ghost, saving, update }: { ghost: Ghost; saving: boolean;
  update(patch: Partial<Pick<Ghost, 'tools' | 'skills' | 'hostExecution'>>): Promise<boolean>;
}) {
  const [editor, setEditor] = useState<'tools' | 'skills' | null>(null);
  const [savedTools, setSavedTools] = useState<{ base: Ghost['tools']; value: Ghost['tools'] }>();
  const [savedSkills, setSavedSkills] = useState<{ base: Ghost['skills']; value: Ghost['skills'] }>();
  // The command response and snapshot travel separately. Preserve a successful edit
  // until a newer snapshot arrives, so the next edit cannot start from the old list.
  const tools = savedTools?.base === ghost.tools ? savedTools.value : ghost.tools;
  const skills = savedSkills?.base === ghost.skills ? savedSkills.value : ghost.skills;
  const saveTools = async (value: Ghost['tools']) => {
    if (!await update({ tools: value })) return false;
    setSavedTools({ base: ghost.tools, value }); return true;
  };
  const saveSkills = async (value: Ghost['skills']) => {
    if (await update({ skills: value })) setSavedSkills({ base: ghost.skills, value });
  };
  return <div className="ghost-access">
    <div className="ghost-access__context">
      <strong>{ghost.source ? '설치한 패키지로 시작' : ghost.isDefault ? '메인 Ghost 기본 설정으로 시작' : '이 Ghost에 지정된 도구와 스킬 사용'}</strong>
      <p>Ghost는 맡긴 일에 맞는 도구와 스킬을 골라 씁니다. 권한이 더 필요하면 Ghost가 요청할 수 있습니다.</p>
    </div>
    <Panel title="개별 설정">
      <SettingsRow label="도구 권한" description="가능한 행동의 범위입니다. 계정 연결과 실행 승인은 별도로 적용됩니다.">
        <Button type="button" variant="outline" size="sm" aria-expanded={editor === 'tools'} onClick={() => setEditor(editor === 'tools' ? null : 'tools')}>
          {editor === 'tools' ? '도구 닫기' : '도구 검토'}
        </Button>
      </SettingsRow>
      {editor === 'tools' && <div className="ghost-access__editor">
        <CapabilityBoard tools={tools} disabled={saving} onChange={next => void saveTools(next)}/>
        <PatternGrants key={JSON.stringify(tools.filter(tool => !groupedTools.has(tool)))} tools={tools} disabled={saving} onSave={saveTools}/>
      </div>}
      <SettingsRow label="스킬" description={skills.length ? `${skills.length}개 지정됨 · 일을 처리하는 절차` : '지정된 스킬 없음'}>
        <Button type="button" variant="outline" size="sm" aria-expanded={editor === 'skills'} onClick={() => setEditor(editor === 'skills' ? null : 'skills')}>
          {editor === 'skills' ? '스킬 닫기' : '스킬 관리'}
        </Button>
      </SettingsRow>
      {editor === 'skills' && <div className="ghost-access__editor">
        <SkillBoard skills={skills} disabled={saving} onChange={next => void saveSkills(next)}/>
      </div>}
    </Panel>
    <Panel title="이 Mac에 접근">
      <SettingsRow label="PC 직접 실행" description="별도 격리 없이 이 Mac의 파일과 명령을 실행합니다. Mac 전체와 인터넷에 영향을 줄 수 있습니다. 끄면 진행 중인 PC 작업도 멈춥니다.">
        <Switch checked={ghost.hostExecution === true} disabled={saving} aria-label="PC 직접 실행 허용"
          onCheckedChange={next => void update({ hostExecution: next })}/>
      </SettingsRow>
    </Panel>
  </div>;
}

function SkillBoard({ skills, disabled, onChange }: {
  skills: readonly string[]; disabled: boolean; onChange(skills: string[]): void;
}) {
  const { client } = useHost();
  const [catalog, setCatalog] = useState<SkillCatalog | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [query, setQuery] = useState('');
  const [all, setAll] = useState(false);
  const [limit, setLimit] = useState(8);
  useEffect(() => {
    let alive = true;
    client.skills().then(found => { if (alive) setCatalog(found); }).catch(() => { if (alive) setError(true); });
    return () => { alive = false; };
  }, [client, attempt]);
  if (error) return <InlineError onRetry={() => { setError(false); setAttempt(value => value + 1); }} retryLabel="다시 불러오기">스킬을 불러오지 못했습니다.</InlineError>;
  if (!catalog) return <SkeletonRows label="스킬을 불러오는 중…" rows={2}/>;
  const byName = new Map(catalog.skills.map(skill => [skill.name, skill.description]));
  const needle = query.trim().toLocaleLowerCase();
  const names = (all || needle ? [...new Set([...skills, ...byName.keys()])] : skills).filter(name =>
    !needle || `${name} ${byName.get(name) ?? ''}`.toLocaleLowerCase().includes(needle));
  return <>
    <div className="ghost-access__search">
      <Input type="search" aria-label="스킬 검색" placeholder="이름 또는 설명 검색" value={query} enterKeyHint="search"
        onKeyDown={blurTouchSearchOnEnter} onChange={event => { setQuery(event.target.value); setLimit(8); }}/>
      <Button type="button" variant="ghost" size="sm" aria-pressed={all} onClick={() => { setAll(!all); setLimit(8); }}>전체 스킬</Button>
    </div>
    {names.slice(0, limit).map(name => {
      const on = skills.includes(name);
      return <SettingsRow key={name} label={name} description={byName.has(name) ? byName.get(name) : '이 Host에 설치되지 않음'}>
        <Switch aria-label={`${name} 사용`} checked={on} disabled={disabled || (!on && skills.length >= 16)}
          onCheckedChange={next => onChange(toggleSkill(skills, name, next))}/>
      </SettingsRow>;
    })}
    {!names.length && <p className="ghost-access__empty" role="status">{needle ? '일치하는 스킬이 없습니다.' : all ? '설치된 스킬이 없습니다.' : '지정된 스킬이 없습니다.'}</p>}
    {names.length > limit && <Button type="button" variant="ghost" size="sm" onClick={() => setLimit(value => value + 8)}>스킬 더 보기</Button>}
    {skills.length >= 16 && <p className="ghost-access__empty">최대 16개까지 지정할 수 있습니다.</p>}
  </>;
}

function Panel({ title, children }: { title: string; children: ReactNode }) {
  return <SettingsGroup title={title} className="ghost-panel">{children}</SettingsGroup>;
}

/** The name reads as the heading and edits in place; Enter or leaving the field saves, Escape restores. */
function NameField({ name, onSave }: { name: string; onSave(name: string): Promise<boolean> }) {
  const [draft, setDraft] = useState(name);
  const cancelling = useRef(false);
  const commit = () => {
    if (cancelling.current) { cancelling.current = false; return; }
    const next = draft.trim();
    if (!next) setDraft(name);
    else if (next !== name) void onSave(next).then(ok => { if (!ok) setDraft(name); });
  };
  return <input className="ghost-sheet__name" aria-label="이름" value={draft} maxLength={128} onChange={event => setDraft(event.target.value)} onBlur={commit}
    onKeyDown={event => {
      if (event.nativeEvent.isComposing) return;
      if (event.key === 'Enter') event.currentTarget.blur();
      if (event.key === 'Escape') { cancelling.current = true; setDraft(name); event.currentTarget.blur(); }
    }}/>;
}

/** Inspect one area without changing its grants. Only individual switches write. */
function CapabilityBoard({ tools, disabled, onChange }: { tools: readonly GhostTool[]; disabled: boolean; onChange(tools: GhostTool[]): void }) {
  const [area, setArea] = useState<string>();
  const group = allToolGroups.find(item => item.title === area);
  return <>
    <label className="ghost-access__category">
      <span>도구 범위</span>
      <select value={area ?? ''} onChange={event => setArea(event.target.value)}>
        <option value="">범위 선택</option>
        {allToolGroups.map(entry => <option key={entry.title} value={entry.title}>
          {entry.title} · 직접 허용 {entry.tools.filter(tool => tools.includes(tool)).length}/{entry.tools.length}
        </option>)}
      </select>
    </label>
    {group?.privileged && <p className="ghost-access__empty"><Lock size={14} aria-hidden="true"/>소유자 또는 페어링한 기기만 허용할 수 있습니다.</p>}
    {group?.tools.map(tool => <SettingsRow key={tool} label={toolLabels[tool]}>
      <Switch aria-label={toolLabels[tool]} checked={tools.includes(tool)} disabled={disabled}
        onCheckedChange={on => onChange(on ? [...tools, tool] : tools.filter(item => item !== tool))}/>
    </SettingsRow>)}
  </>;
}

function SandboxStrip({ ghostId, state, detail }: { ghostId: string; state: string; detail: string }) {
  const { save, error } = useSaver();
  const [confirm, setConfirm] = useState(false);
  const label: Record<string, string> = { running: '실행 중', stopped: '정지됨', error: '오류' };
  return <div className="sandbox-strip" data-state={state}>
    <span aria-hidden="true"><StateGlyph state={state === 'error' ? 'failed' : state === 'running' ? 'running' : 'waiting'} size={16}/></span>
    <span className="sandbox-strip__copy"><strong>{label[state] ?? state}</strong>{detail && <small>{detail}</small>}</span>
    {state === 'running' && <Button type="button" variant="secondary" size="sm" onClick={() => void save({ type: 'sandbox.control', ghostId, action: 'stop' })}><Square aria-hidden="true"/>정지</Button>}
    {confirm
      ? <span className="sandbox-strip__confirm">
        <Button type="button" variant="destructive" size="sm" onClick={() => void save({ type: 'sandbox.control', ghostId, action: 'reset' }).then(() => setConfirm(false))}>파일까지 지우고 초기화</Button>
        <Button type="button" variant="secondary" size="icon" aria-label="취소" onClick={() => setConfirm(false)}><X aria-hidden="true"/></Button>
      </span>
      : <Button type="button" variant="secondary" size="sm" onClick={() => setConfirm(true)}><RotateCcw aria-hidden="true"/>초기화</Button>}
    {error && <InlineError>{error}</InlineError>}
  </div>;
}

