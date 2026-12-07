import { useContext, useEffect, useRef, useState, type Ref } from 'react';
import { createPortal } from 'react-dom';
import { ChatIdentitySlot } from '../AppFrame';
import { BriefcaseBusiness, ChevronDown, Ellipsis, Pencil, Settings2 } from 'lucide-react';
import { Button, InlineError, Popover, PopoverContent, PopoverTrigger } from '../../ui';
import { FolderList } from '../FolderPicker';
import type { Scope } from '@ghost/contract';

interface ProjectTab { id: string; label: string }

/** Project destinations and the conversation picker share a row. */
export function ProjectBar({ scope, tabs, active, detached, onTab, onHandoff, canHandoff, onManage, toolsRef, workspacePickerRef, launchFolderRef, onUpdate }: {
  scope: Scope;
  tabs: ProjectTab[];
  active: string;
  detached?: boolean;
  onTab(id: string): void;
  onHandoff(trigger: HTMLButtonElement): void;
  canHandoff: boolean;
  onManage(): void;
  toolsRef?: Ref<HTMLDivElement>;
  workspacePickerRef: Ref<HTMLDivElement>;
  launchFolderRef: Ref<HTMLDivElement>;
  onUpdate(patch: Partial<Pick<Scope, 'name' | 'paths'>>): Promise<void>;
}) {
  const identitySlot = useContext(ChatIdentitySlot);
  const [projectOpen, setProjectOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState<'name' | 'paths' | null>(null);
  const [feedback, setFeedback] = useState<{ text: string; error: boolean } | null>(null);
  const toolsTrigger = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const renameTrigger = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (editing) input.current?.select(); }, [editing]);

  const stopEditing = () => { setEditing(false); requestAnimationFrame(() => renameTrigger.current?.focus()); };
  const update = async (key: 'name' | 'paths', patch: Partial<Pick<Scope, 'name' | 'paths'>>) => {
    if (saving) return;
    setSaving(key); setFeedback(null);
    try {
      await onUpdate(patch);
      if (key === 'name') stopEditing();
      setFeedback({ text: '저장됨', error: false });
    } catch (reason) {
      setFeedback({ text: reason instanceof Error ? reason.message : '저장하지 못했습니다.', error: true });
    } finally { setSaving(null); }
  };
  const identity = <div className="project-bar__id">
    {detached ? <h1 className="project-bar__name">{scope.name}</h1> : <Popover open={projectOpen} onOpenChange={open => {
      setProjectOpen(open);
      if (!open) { setEditing(false); setFeedback(null); }
    }}>
      <h1 className="project-bar__name">
        <PopoverTrigger asChild><button type="button" className="project-bar__title-trigger" title="프로젝트 작업 폴더">
          <span>{scope.name}</span><ChevronDown size={13} aria-hidden="true"/>
        </button></PopoverTrigger>
      </h1>
      <PopoverContent side="bottom" align="center" sideOffset={6} className="project-title-menu w-[min(25rem,calc(100vw-1rem))] gap-0 p-3" aria-label="프로젝트 작업 폴더">
        <div ref={launchFolderRef} className="project-title-menu__launch"/>
        <section className="project-title-menu__folders" aria-label="등록된 프로젝트 폴더">
          <h2>프로젝트 폴더</h2>
          {scope.paths.length === 0 && <p>등록된 폴더가 없습니다.</p>}
          <FolderList label="등록할 폴더 선택" values={scope.paths} showLabel={false} inline disabled={saving !== null}
            onChange={paths => void update('paths', { paths })}/>
        </section>
        <div className="project-title-menu__name">
          {editing ? <form onSubmit={event => {
            event.preventDefault();
            const name = draft.trim();
            if (name && name !== scope.name) void update('name', { name });
          }}>
            <input ref={input} className="project-bar__input" aria-label="프로젝트 이름" value={draft} maxLength={128}
              autoComplete="off" disabled={saving !== null} onChange={event => setDraft(event.target.value)}/>
            <Button type="button" size="sm" variant="ghost" disabled={saving !== null} onClick={stopEditing}>취소</Button>
            <Button type="submit" size="sm" disabled={saving !== null || !draft.trim() || draft.trim() === scope.name}>저장</Button>
          </form> : <Button ref={renameTrigger} size="sm" variant="ghost" disabled={saving !== null}
            onClick={() => { setDraft(scope.name); setFeedback(null); setEditing(true); }}><Pencil aria-hidden="true"/>이름 바꾸기</Button>}
          {feedback?.error ? <InlineError>{feedback.text}</InlineError> : <span role="status">{saving ? '저장 중…' : feedback?.text}</span>}
        </div>
      </PopoverContent>
    </Popover>}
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
  </header>;
}
