import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft, Download, List, Workflow } from 'lucide-react';
import {
  ORCHESTRATION_MAX_CONCURRENCY, ORCHESTRATION_MAX_DEPTH, OrchestrationConfig as ConfigSchema, SESSION_MODEL_ROLE, orchestrationIssues, validate,
  type CodingSession, type OrchestrationConfig, type OrchestrationImportPreview, type OrchestrationImportSource,
  type OrchestrationImportSourceInfo, type OrchestrationView,
} from '@ghost/contract';
import { useHost } from '../host/context';
import { Button, InlineError, SegmentedControl, SkeletonRows } from '../ui';
import { usePaneWidth } from '../ui/adaptive';
import { uiTerms } from '../uiText';
import { OrchestrationGraph } from './OrchestrationGraph';
import { OrchestrationRoster } from './OrchestrationRoster';
import { OrchestrationInspector } from './OrchestrationInspector';
import { addNode, connectAgents, issueText, moveNode, nodeId, removeNode, renameNode, type NodeKey } from './OrchestrationModel';
import { mergeImport, selectableItems, type ImportSelection } from './OrchestrationImport';
import { useOrchestrationActivity } from './OrchestrationActivity';
import './Orchestration.css';

export function Orchestration({ importRequested, onImportOpened }: { importRequested: boolean; onImportOpened(): void }) {
  const { client } = useHost();
  const [stored, setStored] = useState<OrchestrationView | null>(null);
  const [draft, setDraft] = useState<OrchestrationConfig | null>(null);
  const [selected, setSelected] = useState<NodeKey | null>(null);
  const [view, setView] = useState<'list' | 'map'>();
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [reload, setReload] = useState(0);
  const [saved, setSaved] = useState(false);
  const [sources, setSources] = useState<OrchestrationImportSourceInfo[] | null>(null);
  const [source, setSource] = useState<OrchestrationImportSource | null>(null);
  const [preview, setPreview] = useState<OrchestrationImportPreview | null>(null);
  const [selection, setSelection] = useState<ImportSelection | null>(null);
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState('');
  const inspector = useRef<HTMLDivElement>(null);
  const importTrigger = useRef<HTMLButtonElement>(null);
  const layout = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLElement>(null);
  const wide = usePaneWidth(root) > 810; // Keep in sync with the layout's container query.
  const mode = view ?? (wide ? 'map' : 'list');
  const restoreFocus = useRef<NodeKey | null | undefined>(undefined);
  const { sessions, activity } = useOrchestrationActivity(client);
  useEffect(() => {
    const abort = new AbortController();
    void client.orchestration(abort.signal).then(view => {
      if (abort.signal.aborted) return;
      setStored(view); setDraft(view.config); setSelected(null);
    }).catch(() => { if (!abort.signal.aborted) setError('오케스트레이션 설정을 불러오지 못했습니다.'); });
    return () => abort.abort();
  }, [client, reload]);

  // After the detail closes, focus returns to the closed node; after a deletion, to the first living node.
  useLayoutEffect(() => {
    const node = restoreFocus.current;
    if (selected || node === undefined) return;
    restoreFocus.current = undefined;
    const root = layout.current;
    if (!root) return;
    const wanted = node && root.querySelector<HTMLElement>(`button[data-node="${CSS.escape(nodeId(node))}"]`);
    (wanted ?? root.querySelector<HTMLElement>('button[data-node]'))?.focus();
  }, [selected]);

  const config = draft;
  const issues = config && stored ? orchestrationIssues(config, stored) : [];
  const structural = config ? orchestrationIssues(config) : [];
  const valid = config ? validate(ConfigSchema, config) : false;
  const dirty = draft !== stored?.config;
  const editable = !saving;

  function select(node: NodeKey, showInspector = false) {
    setSelected(node);
    if (showInspector && !wide) {
      requestAnimationFrame(() => inspector.current?.focus());
    }
  }
  function change(next: OrchestrationConfig) {
    setDraft(next); setSaved(false); setError('');
  }
  async function save() {
    if (!draft || !stored || !valid || structural.length) return;
    setSaving(true); setError('');
    try {
      const config = await client.saveOrchestration(draft);
      setStored({ ...stored, config }); setDraft(config); setSaved(true);
    } catch { setError('설정을 저장하지 못했습니다. 화면의 변경은 남아 있습니다.'); }
    finally { setSaving(false); }
  }
  function closeImport() {
    setSources(null); setSource(null); setPreview(null); setSelection(null); setImportError('');
    requestAnimationFrame(() => importTrigger.current?.focus());
  }
  async function loadPreview(next: OrchestrationImportSource) {
    setImporting(true); setImportError(''); setSource(next); setPreview(null); setSelection(null);
    try {
      const result = await client.previewOrchestrationImport(next);
      setPreview(result);
      setSelection({ ...selectableItems(result.config), limits: true });
    } catch { setImportError('가져올 설정을 미리 볼 수 없습니다.'); }
    finally { setImporting(false); }
  }
  async function openImport() {
    setImporting(true); setImportError('');
    try {
      const listing = await client.orchestrationImportSources();
      const present = listing.sources.filter(entry => entry.available);
      if (!present.length) { setImportError('이 Mac에서 가져올 하네스를 찾지 못했습니다.'); return; }
      setSources(listing.sources);
      await loadPreview(present[0]!.source);
    } catch { setImportError('하네스 목록을 불러오지 못했습니다.'); }
    finally { setImporting(false); }
  }
  function applyImport() {
    if (!draft || !preview || !selection) return;
    change(mergeImport(draft, preview.config, selection));
    closeImport();
  }

  const startRequestedImport = useEffectEvent(() => {
    onImportOpened();
    void openImport();
  });
  useEffect(() => { if (importRequested) startRequestedImport(); }, [importRequested]);

  const toggle = (list: string[], name: string) => list.includes(name) ? list.filter(item => item !== name) : [...list, name];
  const available = sources?.filter(entry => entry.available) ?? [];

  return <section ref={root} className="orchestration" aria-label={uiTerms.orchestration}>
    <header className="orchestration-heading">
      <a href="#/settings" className="orchestration-back" aria-label="설정으로"><ArrowLeft size={17}/></a>
      <h1>{uiTerms.orchestration}</h1>
    </header>
    {!config && (error ? <><InlineError>{error}</InlineError><Button onClick={() => { setError(''); setReload(value => value + 1); }}>다시 불러오기</Button></> : <SkeletonRows label="설정 불러오는 중…" rows={4}/>)}
    {config && stored && <>
      <div className="orchestration-policy" aria-label="공통 위임 설정">
        <div className="orchestration-policy__state">
          <label className="orchestration-master"><input type="checkbox" role="switch" aria-describedby="orchestration-stored-state" checked={config.enabled} disabled={!editable}
            onChange={event => change({ ...config, enabled: event.target.checked })}/>위임 사용</label>
          <small id="orchestration-stored-state">{stored.config.enabled ? '현재 켜짐' : '현재 꺼짐'}{config.enabled !== stored.config.enabled && ` · 저장하면 ${config.enabled ? '켜짐' : '꺼짐'}`}</small>
        </div>
        <div className="orchestration-limits" aria-label="실행 한도">
          <label>동시 실행<input type="number" min={1} max={ORCHESTRATION_MAX_CONCURRENCY} value={config.limits.maxConcurrency || ''} disabled={!editable}
            onChange={event => change({ ...config, limits: { ...config.limits, maxConcurrency: Number(event.target.value) } })}/></label>
          <label>위임 깊이<input type="number" min={1} max={ORCHESTRATION_MAX_DEPTH} value={config.limits.maxDepth || ''} disabled={!editable}
            onChange={event => change({ ...config, limits: { ...config.limits, maxDepth: Number(event.target.value) } })}/></label>
        </div>
      </div>
      <div className="orchestration-toolbar" data-dirty={dirty || undefined}>
        <SegmentedControl aria-label="오케스트레이션 보기" value={mode} onValueChange={setView} options={[
          { value: 'list', label: <><List size={14} aria-hidden="true"/>목록</> },
          { value: 'map', label: <><Workflow size={14} aria-hidden="true"/>지도</> },
        ]}/>
        <div className="orchestration-actions orchestration-save">
          <span role="status">{dirty ? '저장하지 않은 변경' : saved ? '저장됨' : ''}</span>
          {dirty && <Button variant="ghost" size="sm" disabled={saving} onClick={() => {
            if (selected && !(selected.kind === 'agents' ? stored.config.agents.some(agent => agent.name === selected.name) : Object.hasOwn(stored.config.modelRoles, selected.name))) {
              restoreFocus.current = null; setSelected(null);
            }
            change(stored.config);
          }}>변경 취소</Button>}
          <Button size="sm" disabled={saving || !dirty || !valid || structural.length > 0} onClick={() => void save()}>{saving ? '저장 중…' : '저장'}</Button>
        </div>
        {error && <div className="orchestration-save-feedback"><InlineError>{error}</InlineError></div>}
        {dirty && (!valid || structural[0]) && <p className="orchestration-save-feedback orchestration-invalid" role="status">{structural[0] ? `${structural[0].name}: ${issueText(structural[0])}` : '비어 있거나 범위를 벗어난 설정을 확인하세요.'}</p>}
      </div>
      <div className="orchestration-actions orchestration-node-actions">
        <Button variant="add" size="sm" disabled={!editable || config.agents.length >= 128} onClick={() => {
          const result = addNode(config, 'agents'); change(result.config); select(result.node, true);
        }}>에이전트 추가</Button>
        <Button variant="add" size="sm" disabled={!editable || Object.keys(config.modelRoles).length >= 128} onClick={() => {
          const result = addNode(config, 'roles', stored.models[0]); change(result.config); select(result.node, true);
        }}>모델 역할 추가</Button>
        <Button ref={importTrigger} variant="ghost" size="sm" aria-expanded={!!sources} disabled={!editable || importing} onClick={() => void openImport()}><Download size={15} aria-hidden="true"/>{uiTerms.importHarness}</Button>
      </div>
      {importError && !sources && <InlineError>{importError}</InlineError>}
      {sources && <section className="orchestration-import" aria-label="하네스 가져오기">
        <div className="orchestration-import-head">
          <strong>하네스 가져오기</strong>
          <Button variant="ghost" size="sm" disabled={importing} onClick={closeImport}>닫기</Button>
        </div>
        <div className="orchestration-import-sources" role="radiogroup" aria-label="가져오기 소스">
          {available.map(entry => <label key={entry.source} className="orchestration-check">
            <input type="radio" name="orchestration-import-source" checked={source === entry.source} disabled={importing}
              onChange={() => void loadPreview(entry.source)}/>{entry.label} · 에이전트 {entry.agents}개
          </label>)}
        </div>
        {importing && <p className="orchestration-import-status" role="status">불러오는 중…</p>}
        {importError && <InlineError>{importError}</InlineError>}
        {preview && selection && <>
          <div className="orchestration-import-groups">
            {preview.config.agents.length > 0 && <fieldset>
              <legend>에이전트</legend>
              {preview.config.agents.map(agent => <label key={agent.name} className="orchestration-check">
                <input type="checkbox" checked={selection.agents.includes(agent.name)} aria-label={`에이전트 ${agent.name}`}
                  onChange={() => setSelection({ ...selection, agents: toggle(selection.agents, agent.name) })}/>
                <span className="orchestration-import-item"><strong>{agent.name}</strong><small>{agent.description}</small></span>
              </label>)}
            </fieldset>}
            {selectableItems(preview.config).roles.length > 0 && <fieldset>
              <legend>모델 역할</legend>
              {Object.entries(preview.config.modelRoles).filter(([name]) => name !== SESSION_MODEL_ROLE).map(([name, model]) => <label key={name} className="orchestration-check">
                <input type="checkbox" checked={selection.roles.includes(name)} aria-label={`모델 역할 ${name}`}
                  onChange={() => setSelection({ ...selection, roles: toggle(selection.roles, name) })}/>
                <span className="orchestration-import-item"><strong>{name}</strong>
                  <small>{model.provider === null ? '현재 세션을 따름' : `${model.provider}/${model.model}`}</small></span>
              </label>)}
            </fieldset>}
            {selectableItems(preview.config).fallbacks.length > 0 && <fieldset>
              <legend>대체 모델</legend>
              {Object.entries(preview.config.fallbackChains).map(([role, chain]) => <label key={role} className="orchestration-check">
                <input type="checkbox" checked={selection.fallbacks.includes(role)} aria-label={`대체 모델 ${role}`}
                  onChange={() => setSelection({ ...selection, fallbacks: toggle(selection.fallbacks, role) })}/>
                <span className="orchestration-import-item"><strong>{role}</strong>
                  <small>{chain.map(entry => 'role' in entry ? `@${entry.role}` : `${entry.provider}/${entry.model}`).join(' → ')}</small></span>
              </label>)}
            </fieldset>}
            <fieldset>
              <legend>한도</legend>
              <label className="orchestration-check">
                <input type="checkbox" checked={selection.limits} aria-label="실행 한도" onChange={() => setSelection({ ...selection, limits: !selection.limits })}/>
                <span className="orchestration-import-item"><strong>동시 실행 {preview.config.limits.maxConcurrency} · 위임 깊이 {preview.config.limits.maxDepth}</strong></span>
              </label>
            </fieldset>
          </div>
          {(preview.unmappable.length > 0 || preview.issues.length > 0) && <details className="orchestration-import-notes">
            <summary>가져오기 확인 사항 ({preview.unmappable.length + preview.issues.length})</summary>
            {preview.unmappable.length > 0 && <><h3>가져오지 못한 항목</h3><ul>{preview.unmappable.map((field, i) => <li key={i}><code>{field}</code></li>)}</ul></>}
            {preview.issues.length > 0 && <ul>{preview.issues.map((issue, i) => <li key={i}><code>{issue.name}</code> · {issueText(issue)}</li>)}</ul>}
          </details>}
          <div className="orchestration-actions">
            <Button size="sm" disabled={importing} onClick={applyImport}>편집에 반영</Button>
          </div>
        </>}
      </section>}
      <p className="orchestration-selection" role="status">{selected ? `${selected.name === SESSION_MODEL_ROLE ? '세션 모델' : selected.name} ${selected.kind === 'agents' ? '에이전트' : '모델 역할'} 선택` : ''}</p>
      <div ref={layout} className="orchestration-layout" data-view={mode} data-detail={selected ? true : undefined}>
        <div className="orchestration-diagram">
          {mode === 'list' ? <OrchestrationRoster config={config} models={stored.models} issues={issues} activity={activity} selected={selected} onSelect={node => select(node, true)}/> : <>
          <OrchestrationGraph config={config} selected={selected} issues={issues} activity={activity} editable={editable}
            onSelect={node => select(node, true)} onMove={(node, position) => change(moveNode(config, node, position))}
            onConnect={(from, to) => change(connectAgents(config, from, to))}/>
          <div className="orchestration-legend"><span><i/>사용 모델</span><span><i data-line="delegate"/>위임</span><span><i data-line="fallback"/>대체 순서</span></div>
          </>}
        </div>
        <div ref={inspector} className="orchestration-inspector-slot" tabIndex={selected ? -1 : undefined}
          aria-label={selected ? `${selected.name === SESSION_MODEL_ROLE ? '세션 모델' : selected.name} 설정` : undefined}>
          <OrchestrationInspector key={selected ? `${selected.kind}:${selected.name}` : 'empty'} selected={selected} config={config} models={stored.models} issues={issues} preview={!editable} backToList={!wide && mode === 'list'}
            onConfig={change} onClose={() => { restoreFocus.current = selected; setSelected(null); }}
            onRemove={() => { if (selected) { change(removeNode(config, selected)); restoreFocus.current = null; setSelected(null); } }}
            onRename={name => {
              if (!selected) return false;
              const next = renameNode(config, selected, name);
              if (!next) return false;
              if (next !== config) { change(next); setSelected({ ...selected, name }); }
              return true;
            }}/>
        </div>
      </div>
      <SessionPolicy sessions={sessions} globalEnabled={stored.config.enabled}/>
    </>}
  </section>;
}

function SessionPolicy({ sessions, globalEnabled }: { sessions: CodingSession[]; globalEnabled: boolean }) {
  const { client } = useHost();
  const [sessionId, setSessionId] = useState('');
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!sessionId) return;
    const abort = new AbortController();
    void client.orchestrationForSession(sessionId, undefined, abort.signal).then(result => {
      if (!abort.signal.aborted) setEnabled(result.enabled);
    }).catch(() => { if (!abort.signal.aborted) setError('세션 설정을 불러오지 못했습니다.'); });
    return () => abort.abort();
  }, [client, sessionId]);
  const available = sessions.some(session => session.id === sessionId);
  return <section className="orchestration-session-policy" aria-labelledby="orchestration-session-title">
    <h2 id="orchestration-session-title">코딩 세션별 위임</h2>
    {sessions.length === 0 ? <p>열린 코딩 세션이 없습니다.</p> : <>
      <label>코딩 세션<select value={available ? sessionId : ''} disabled={busy} onChange={event => { setEnabled(null); setError(''); setSessionId(event.target.value); }}>
        <option value="">세션 선택</option>{sessions.map(session => <option key={session.id} value={session.id}>{session.title}</option>)}
      </select></label>
      {available && enabled === null && !error && <p role="status">세션 설정을 불러오는 중…</p>}
      {available && enabled !== null && <label className="orchestration-check"><input type="checkbox" role="switch" checked={enabled} disabled={busy}
        onChange={event => {
          setBusy(true); setError('');
          void client.orchestrationForSession(sessionId, event.target.checked).then(result => setEnabled(result.enabled))
            .catch(() => setError('세션 위임 설정을 저장하지 못했습니다.')).finally(() => setBusy(false));
        }}/> 이 세션에서 위임 허용</label>}
      {!globalEnabled && <p>전체 위임이 꺼져 있어 세션에서 허용해도 실행되지 않습니다.</p>}
    </>}
    {error && <InlineError>{error}</InlineError>}
  </section>;
}
