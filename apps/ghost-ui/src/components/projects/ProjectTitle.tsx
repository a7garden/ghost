import { useContext, useEffect, useRef, useState, type Ref } from 'react';
import { createPortal } from 'react-dom';
import { ChatIdentitySlot } from '../AppFrame';
import { ChevronDown, Pencil, SquarePen } from 'lucide-react';
import { ProjectIcon } from '../../ui/ProjectIcon';
import { ObjectIcon } from '../../ui/ObjectIcon';
import { Button, InlineError, Popover, PopoverContent, PopoverTrigger } from '../../ui';
import { FolderList } from '../FolderPicker';
import type { Scope } from '@ghost/contract';

const views = [
  { id: 'conversation', label: '대화', icon: 'chat' },
  { id: 'work', label: '맡긴 일', icon: 'toolbox' },
  { id: 'settings', label: '프로젝트 설정', icon: 'settings' },
] as const;

export function ProjectTitle({ scope, active, detached, onView, onNewChat, launchFolderRef, onUpdate }: {
  scope: Scope;
  active: string;
  detached?: boolean;
  onView(id: string): void;
  onNewChat(): void;
  launchFolderRef: Ref<HTMLDivElement>;
  onUpdate(patch: Partial<Pick<Scope, 'name' | 'paths'>>): Promise<void>;
}) {
  const identitySlot = useContext(ChatIdentitySlot);
  const [projectOpen, setProjectOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState<'name' | 'paths' | null>(null);
  const [feedback, setFeedback] = useState<{ text: string; error: boolean } | null>(null);
  const titleTrigger = useRef<HTMLButtonElement>(null);
  const restoreTitleFocus = useRef(false);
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
  const changeOpen = (open: boolean) => {
    setProjectOpen(open);
    if (!open) { setEditing(false); setFeedback(null); }
  };
  const section = active === 'work' ? '맡긴 일' : active === 'settings' ? '설정' : active === 'documents' ? '문서' : null;
  const identity = <div className="project-title">
    {detached ? <h1>{scope.name}</h1> : <Popover open={projectOpen} onOpenChange={changeOpen}>
      <h1>
        <PopoverTrigger asChild><button ref={titleTrigger} type="button" className="project-title__trigger" title="프로젝트 메뉴">
          {scope.art && <ProjectIcon art={scope.art}/>}
          <span className="project-title__name" dir="auto">{scope.name}</span>
          {section && <span className="project-title__section"><span aria-hidden="true">/</span> {section}</span>}
          <ChevronDown size={13} aria-hidden="true"/>
        </button></PopoverTrigger>
      </h1>
      <PopoverContent side="bottom" align="center" sideOffset={6} className="project-title-menu w-[min(25rem,calc(100vw-1rem))] gap-0 p-3" aria-label="프로젝트 메뉴"
        onEscapeKeyDown={() => { restoreTitleFocus.current = true; }}
        onCloseAutoFocus={event => {
          if (!restoreTitleFocus.current) return;
          restoreTitleFocus.current = false;
          if (event.defaultPrevented || !titleTrigger.current?.isConnected) return;
          event.preventDefault();
          titleTrigger.current.focus({ preventScroll: true });
        }}>
        <div className="project-title-menu__identity" dir="auto">{scope.name}</div>
        <nav className="project-title-menu__views" aria-label="프로젝트 화면">
          {views.map(({ id, label, icon }) => <Button key={id} variant="ghost" aria-current={active === id ? 'page' : undefined}
            onClick={() => { changeOpen(false); if (active !== id) onView(id); }}><ObjectIcon name={icon}/>{label}</Button>)}
        </nav>
        {scope.state === 'active' && <Button className="mb-3" variant="outline" onClick={() => { changeOpen(false); onNewChat(); }}>
          <SquarePen aria-hidden="true"/>새 대화
        </Button>}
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
            <input ref={input} className="project-title__input" aria-label="프로젝트 이름" value={draft} maxLength={128}
              autoComplete="off" disabled={saving !== null} onChange={event => setDraft(event.target.value)}/>
            <Button type="button" size="sm" variant="ghost" disabled={saving !== null} onClick={stopEditing}>취소</Button>
            <Button type="submit" size="sm" disabled={saving !== null || !draft.trim() || draft.trim() === scope.name}>저장</Button>
          </form> : <Button ref={renameTrigger} size="sm" variant="ghost" disabled={saving !== null}
            onClick={() => { setDraft(scope.name); setFeedback(null); setEditing(true); }}><Pencil aria-hidden="true"/>이름 바꾸기</Button>}
          {feedback?.error ? <InlineError>{feedback.text}</InlineError> : <span role="status">{saving ? '저장 중…' : feedback?.text}</span>}
        </div>
      </PopoverContent>
    </Popover>}
    {scope.state === 'paused' && <span className="project-title__paused">멈춤</span>}
  </div>;
  return identitySlot ? createPortal(identity, identitySlot) : identity;
}
