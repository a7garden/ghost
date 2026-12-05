import { useContext, useEffect, useRef, useState, type Ref } from 'react';
import { createPortal } from 'react-dom';
import { ChatIdentitySlot } from '../AppFrame';
import { BriefcaseBusiness, Ellipsis, Settings2 } from 'lucide-react';
import { Button, Popover, PopoverContent, PopoverTrigger } from '../../ui';
import type { Scope } from '@ghost/contract';

interface ProjectTab { id: string; label: string }

/** Project destinations and the conversation picker share a row. */
export function ProjectBar({ scope, folder, tabs, active, detached, onTab, onHandoff, canHandoff, onManage, toolsRef, workspacePickerRef, onRename }: {
  scope: Scope;
  folder?: string;
  tabs: ProjectTab[];
  active: string;
  detached?: boolean;
  onTab(id: string): void;
  onHandoff(trigger: HTMLButtonElement): void;
  canHandoff: boolean;
  onManage(): void;
  toolsRef?: Ref<HTMLDivElement>;
  workspacePickerRef: Ref<HTMLDivElement>;
  onRename(name: string): Promise<void>;
}) {
  const identitySlot = useContext(ChatIdentitySlot);
  const [editing, setEditing] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const toolsTrigger = useRef<HTMLButtonElement>(null);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const cancelled = useRef(false);
  useEffect(() => { if (editing) input.current?.select(); }, [editing]);

  const start = () => { setDraft(scope.name); setError(''); cancelled.current = false; setEditing(true); };
  const close = () => { setEditing(false); setError(''); };
  const commit = async () => {
    if (cancelled.current) { close(); return; }
    const name = draft.trim();
    if (!name || name === scope.name) { close(); return; }
    try { await onRename(name); close(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : '이름을 바꾸지 못했습니다.'); }
  };
  const identity = <div className="project-bar__id">
          <h1 className="project-bar__name" title={folder}>
            {detached ? scope.name : editing
              ? <input ref={input} className="project-bar__input" aria-label="프로젝트 이름" value={draft} maxLength={128} autoComplete="off" aria-invalid={Boolean(error) || undefined}
                onChange={event => setDraft(event.target.value)} onBlur={() => void commit()}
                onKeyDown={event => {
                  if (event.nativeEvent.isComposing) return;
                  if (event.key === 'Enter') { event.preventDefault(); void commit(); }
                  if (event.key === 'Escape') { cancelled.current = true; close(); }
                }}/>
              : <button type="button" title={folder ? `이름 바꾸기 · ${folder}` : '이름 바꾸기'} onClick={start}>{scope.name}</button>}
          </h1>
          {scope.state === 'paused' && <span className="project-bar__paused">멈춤</span>}
  </div>;
  return <header className="project-bar">
    {identitySlot && createPortal(identity, identitySlot)}
    <div className="project-bar__top">
      {!identitySlot && identity}
      {!detached && <nav className="project-nav" aria-label="프로젝트 내용">
        <div className="project-tabs">
          {tabs.map(item => <button key={item.id} type="button" className="project-tab" aria-current={active === item.id ? 'page' : undefined} onClick={() => onTab(item.id)}>
            {item.label}
          </button>)}
        </div>
      </nav>}
      <div ref={workspacePickerRef} className="project-bar__conversation" hidden={active !== 'conversation'}/>
      {!detached && <div className="project-bar__actions">
        <Button variant="ghost" className="project-bar__settings" aria-label="프로젝트 설정" title="프로젝트 설정"
          aria-current={active === 'settings' ? 'page' : undefined} onClick={onManage}><Settings2 aria-hidden="true"/><span>설정</span></Button>
        <Popover open={toolsOpen} onOpenChange={setToolsOpen}>
          <PopoverTrigger asChild><Button ref={toolsTrigger} variant="ghost" size="icon" aria-label="프로젝트 도구" title="프로젝트 도구"><Ellipsis aria-hidden="true"/></Button></PopoverTrigger>
          <PopoverContent align="end" className="project-tools-menu" aria-label="프로젝트 도구">
            <div className="project-tools-menu__actions" role="group" aria-label="프로젝트">
              <Button variant="ghost" disabled={!canHandoff} onClick={() => { onHandoff(toolsTrigger.current!); setToolsOpen(false); }}><BriefcaseBusiness aria-hidden="true"/>일 맡기기</Button>
            </div>
            {active === 'conversation' && <div className="project-tools-menu__conversation" ref={toolsRef}/>}
          </PopoverContent>
        </Popover>
      </div>}
    </div>
    {error && <p className="project-bar__error" role="alert">{error}</p>}
  </header>;
}
