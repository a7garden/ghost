import { useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Box, Check, ChevronDown, Folder, FolderOpen } from 'lucide-react';
import type { CodingPrompt, CodingSession } from '@ghost/contract';
import { FolderBrowser, FolderPath, FolderPicker } from '../components/FolderPicker';
import { Popover, PopoverContent, PopoverTrigger } from '../ui';
import { directoryName } from './CodingModel';
import { CodingModelChip, type ModelChoice } from './CodingModelChip';
import { CodingSessionComposer } from './CodingSessionComposer';
import { useNow } from './time';
import { AgentRowBody } from './WorkbenchPane';

export type LaunchPlace = { folder: string | null };
export type Launch = { prompt: CodingPrompt; place: LaunchPlace; choice: ModelChoice };

const EARLIER_SHOWN = 5;

/** Start with a folder and an instruction; isolation only needs a choice when overriding the default. */
export function AgentLaunch({ folders, initialFolder, busyFolders, earlier, onLaunch, onResume, disabled, onManageFolders, projectFolderHost, terminal, paneMenu }: {
  folders: readonly string[];
  busyFolders: ReadonlySet<string>;
  earlier: readonly CodingSession[];
  onLaunch(launch: Launch): Promise<{ disposition: 'started' | 'queued' }>;
  onResume(session: CodingSession): void;
  disabled?: boolean;
  onManageFolders?(): void;
  /** null means the project owns the picker, but it is closed or another pane has focus. */
  projectFolderHost?: HTMLDivElement | null;
  terminal?(folder: string | null): ReactNode;
  paneMenu?: ReactNode;
  initialFolder?: string | null;
}) {
  // Until the owner picks, the project's first folder (which may arrive after the pane opens).
  const [picked, setFolder] = useState<{ folder: string | null; adHoc: boolean } | undefined>(initialFolder === undefined ? undefined : { folder: initialFolder, adHoc: initialFolder !== null && !folders.includes(initialFolder) });
  const folder = picked && (picked.adHoc || picked.folder === null || folders.includes(picked.folder)) ? picked.folder : folders[0] ?? null;
  const folderOptions = { folder, folders, onChange: (next: string | null, adHoc = false) => setFolder({ folder: next, adHoc }) };
  const [choice, setChoice] = useState<ModelChoice>({ model: null, thinking: null });
  const [allEarlier, setAllEarlier] = useState(false);
  const busy = folder !== null && busyFolders.has(folder);
  const shown = allEarlier ? earlier : earlier.slice(0, EARLIER_SHOWN);
  const now = useNow();

  const workContext = <div className="agent-launch__target">
    {projectFolderHost === undefined ? <FolderChip {...folderOptions} onManageFolders={onManageFolders}/> : <>
      <span className="agent-launch__folder-caption" title={folder ?? '빈 폴더에서 시작하며 다른 경로도 사용할 수 있습니다'}>
        {folder ? <Folder size={14} aria-hidden="true"/> : <Box size={14} aria-hidden="true"/>}
        <span dir="auto">{folder ? directoryName(folder) : '빈 폴더'}</span>
      </span>
      {projectFolderHost && createPortal(<ProjectLaunchFolders {...folderOptions}/>, projectFolderHost)}
    </>}
    {busy && <span className="agent-launch__placement">다른 에이전트와 같은 폴더에서 시작</span>}
  </div>;

  return <div className="agent-launch">
    <div className="agent-launch__composer">
      <CodingSessionComposer state="idle" start workContext={workContext} disabled={Boolean(disabled)} stopping={false} onAbort={() => {}} placeholder="새 에이전트에게 지시"
        leadingTools={<>{terminal?.(folder)}{paneMenu}</>} model={<CodingModelChip value={choice} onChange={setChoice}/>}
        onPrompt={prompt => onLaunch({ prompt, place: { folder }, choice })}/>
    </div>
    {earlier.length > 0 && <section className="agent-launch__earlier" aria-label="이전 세션">
      <h3>이어서 하기</h3>
      <ul>
        {shown.map(session => <li key={session.id}><button type="button" className="workbench-agent-open" title={session.repo ?? session.cwd} onClick={() => onResume(session)}>
          <AgentRowBody session={session} detail={directoryName(session.repo ?? session.cwd)} now={now}/>
        </button></li>)}
      </ul>
      {earlier.length > EARLIER_SHOWN && <button type="button" className="agent-launch__more" aria-expanded={allEarlier} onClick={() => setAllEarlier(value => !value)}>
        {allEarlier ? '접기' : `모두 보기 · ${earlier.length}개`}</button>}
    </section>}
  </div>;
}

type FolderOptions = {
  folder: string | null; folders: readonly string[];
  onChange(folder: string | null, adHoc?: boolean): void;
};

function FolderChoices({ folder, folders, onChange, compact }: Pick<FolderOptions, 'folder' | 'folders' | 'onChange'> & { compact?: boolean }) {
  const text = (path: string) => compact ? <FolderPath path={path}/> : <span dir="auto">{path}</span>;
  return <>
    <div className="coding-model-menu__list">
      {folders.map(path => <button key={path} type="button" aria-pressed={path === folder} aria-label={path} title={path} onClick={() => onChange(path)}>
        <Folder size={14} aria-hidden="true"/>{text(path)}{path === folder && <Check size={14} aria-hidden="true"/>}
      </button>)}
      {folder && !folders.includes(folder) && <button type="button" aria-pressed aria-label={folder} title={folder}><Folder size={14} aria-hidden="true"/>{text(folder)}<Check size={14} aria-hidden="true"/></button>}
      <button type="button" aria-pressed={folder === null} onClick={() => onChange(null)}><Box size={14} aria-hidden="true"/><span>빈 폴더</span>{folder === null && <Check size={14} aria-hidden="true"/>}</button>
    </div>
  </>;
}

function ProjectLaunchFolders(options: FolderOptions) {
  const [picking, setPicking] = useState(false);
  const browse = useRef<HTMLButtonElement>(null);
  const close = () => { setPicking(false); browse.current?.focus(); };
  return <section className="agent-launch__folders" aria-label="이번 에이전트 작업 폴더">
    <h2>이번 에이전트</h2>
    <FolderChoices {...options} compact/>
    <button ref={browse} type="button" className="project-title-menu__browse" aria-expanded={picking} onClick={() => setPicking(value => !value)}>
      <FolderOpen size={14} aria-hidden="true"/>다른 폴더…
    </button>
    {picking && <div className="folder-field-inline"><FolderBrowser initial={options.folder}
      onPick={path => { options.onChange(path, true); close(); }} onClose={close}/></div>}
  </section>;
}

function FolderChip({ onManageFolders, ...options }: FolderOptions & { onManageFolders?(): void }) {
  const { folder, onChange } = options;
  const [open, setOpen] = useState(false);
  const [picking, setPicking] = useState(false);
  const label = folder ?? '빈 폴더';
  const choose = (next: string | null) => { onChange(next); setOpen(false); };
  return <>
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" className="agent-launch__folder" aria-label={`작업 폴더: ${label}`} title={folder ?? '빈 폴더에서 시작하며 다른 경로도 사용할 수 있습니다'}>
          {folder ? <Folder size={16} aria-hidden="true"/> : <Box size={16} aria-hidden="true"/>}
          <span className="agent-launch__folder-copy">
            <span className="agent-launch__folder-name" dir="auto">{folder ? directoryName(folder) : label}</span>
            <span className="agent-launch__folder-path" dir="auto">{folder ?? '폴더 없이 작업'}</span>
          </span>
          <ChevronDown size={13} aria-hidden="true"/>
        </button>
      </PopoverTrigger>
      <PopoverContent side="bottom" align="start" className="coding-model-menu agent-launch__folders" aria-label="작업 폴더">
        <FolderChoices {...options} onChange={choose}/>
        <div className="coding-model-menu__list">
          <button type="button" onClick={() => { setOpen(false); setPicking(true); }}><FolderOpen size={14} aria-hidden="true"/><span>{onManageFolders ? '이번 작업에 다른 폴더…' : '다른 폴더…'}</span></button>
          {onManageFolders && <button type="button" onClick={() => { setOpen(false); onManageFolders(); }}>
            <Folder size={14} aria-hidden="true"/><span>프로젝트 작업 폴더 관리</span>
          </button>}
        </div>
      </PopoverContent>
    </Popover>
    {picking && <FolderPicker initial={folder} title="작업 폴더" onClose={() => setPicking(false)} onPick={path => { setPicking(false); onChange(path, true); }}/>}
  </>;
}
