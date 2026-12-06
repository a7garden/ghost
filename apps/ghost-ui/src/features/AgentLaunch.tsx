import { useState, type ReactNode } from 'react';
import { Box, Check, ChevronDown, Folder, FolderOpen, GitBranch } from 'lucide-react';
import type { CodingPrompt, CodingSession } from '@ghost/contract';
import { FolderPicker } from '../components/FolderPicker';
import { Popover, PopoverContent, PopoverTrigger, SegmentedControl } from '../ui';
import { directoryName } from './CodingModel';
import { CodingModelChip, type ModelChoice } from './CodingModelChip';
import { CodingSessionComposer } from './CodingSessionComposer';
import { useNow } from './time';
import { AgentRowBody } from './WorkbenchPane';

/** Where a new agent works: a folder (directly or in its own worktree), or an empty sandbox. */
export type LaunchPlace = { folder: string | null; worktree: boolean };
export type Launch = { prompt: CodingPrompt; place: LaunchPlace; choice: ModelChoice };

const EARLIER_SHOWN = 5;
const workModes = [{ value: 'auto', label: '자동' }, { value: 'direct', label: '원본 폴더' }, { value: 'worktree', label: '별도 worktree' }] as const;
type WorkMode = (typeof workModes)[number]['value'];

/** Start with a folder and an instruction; isolation only needs a choice when overriding the default. */
export function AgentLaunch({ folders, busyFolders, earlier, onLaunch, onResume, disabled, onManageFolders, terminal }: {
  folders: readonly string[];
  /** Folders another live agent works in directly: a new agent there starts in its own worktree by default. */
  busyFolders: ReadonlySet<string>;
  earlier: readonly CodingSession[];
  onLaunch(launch: Launch): Promise<{ disposition: 'started' | 'queued' }>;
  onResume(session: CodingSession): void;
  disabled?: boolean;
  onManageFolders?(): void;
  terminal?: ReactNode;
}) {
  // Until the owner picks, the project's first folder (which may arrive after the pane opens).
  const [picked, setFolder] = useState<string | null | undefined>(undefined);
  const folder = picked === undefined ? folders[0] ?? null : picked;
  const [workMode, setWorkMode] = useState<WorkMode>('auto');
  const [choice, setChoice] = useState<ModelChoice>({ model: null, thinking: null });
  const [allEarlier, setAllEarlier] = useState(false);
  const busy = folder !== null && busyFolders.has(folder);
  const worktree = folder !== null && (workMode === 'worktree' || (workMode === 'auto' && busy));
  const shown = allEarlier ? earlier : earlier.slice(0, EARLIER_SHOWN);
  const now = useNow();

  return <div className="agent-launch">
    <div className="agent-launch__composer">
      <div className="agent-launch__target">
        <FolderChip folder={folder} folders={folders} workMode={workMode} onWorkModeChange={setWorkMode} onManageFolders={onManageFolders}
          onChange={next => { if (next !== folder) { setFolder(next); setWorkMode('auto'); } }}/>
        {worktree ? <span className="agent-launch__placement"><GitBranch size={14} aria-hidden="true"/>별도 작업 공간에서 시작</span>
          : workMode === 'direct' && busy ? <span className="agent-launch__placement">다른 에이전트와 같은 폴더에서 시작</span> : null}
      </div>
      <CodingSessionComposer state="idle" disabled={Boolean(disabled)} stopping={false} onAbort={() => {}} placeholder="새 에이전트에게 지시"
        leadingTools={terminal} model={<CodingModelChip value={choice} onChange={setChoice}/>}
        onPrompt={prompt => onLaunch({ prompt, place: { folder, worktree }, choice })}/>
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

function FolderChip({ folder, folders, workMode, onWorkModeChange, onChange, onManageFolders }: {
  folder: string | null; folders: readonly string[]; workMode: WorkMode; onWorkModeChange(mode: WorkMode): void;
  onChange(folder: string | null): void; onManageFolders?(): void;
}) {
  const [open, setOpen] = useState(false);
  const [picking, setPicking] = useState(false);
  const label = folder ?? '샌드박스';
  const choose = (next: string | null) => { onChange(next); setOpen(false); };
  return <>
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" className="agent-launch__folder" aria-label={`작업 폴더: ${label}`} title={folder ?? '폴더 없이 빈 샌드박스에서 작업'}>
          {folder ? <Folder size={16} aria-hidden="true"/> : <Box size={16} aria-hidden="true"/>}
          <span className="agent-launch__folder-copy">
            <span className="agent-launch__folder-name" dir="auto">{folder ? directoryName(folder) : label}</span>
            <span className="agent-launch__folder-path" dir="auto">{folder ?? '폴더 없이 작업'}</span>
          </span>
          <ChevronDown size={13} aria-hidden="true"/>
        </button>
      </PopoverTrigger>
      <PopoverContent side="bottom" align="start" className="coding-model-menu agent-launch__folders" aria-label="작업 폴더">
        <div className="coding-model-menu__list">
          {folders.map(path => <button key={path} type="button" aria-pressed={path === folder} title={path} onClick={() => choose(path)}>
            <Folder size={14} aria-hidden="true"/><span>{path}</span>{path === folder && <Check size={14} aria-hidden="true"/>}
          </button>)}
          {folder && !folders.includes(folder) && <button type="button" aria-pressed title={folder}><Folder size={14} aria-hidden="true"/><span>{folder}</span><Check size={14} aria-hidden="true"/></button>}
          <button type="button" aria-pressed={folder === null} onClick={() => choose(null)}><Box size={14} aria-hidden="true"/><span>샌드박스</span>{folder === null && <Check size={14} aria-hidden="true"/>}</button>
          <button type="button" onClick={() => { setOpen(false); setPicking(true); }}><FolderOpen size={14} aria-hidden="true"/><span>{onManageFolders ? '이번 작업에 다른 폴더…' : '다른 폴더…'}</span></button>
          {onManageFolders && <button type="button" onClick={() => { setOpen(false); onManageFolders(); }}>
            <Folder size={14} aria-hidden="true"/><span>프로젝트 작업 폴더 관리</span>
          </button>}
        </div>
        {folder !== null && <details className="agent-launch__work-mode">
          <summary>작업 방식 직접 지정</summary>
          <SegmentedControl aria-label="작업 방식" value={workMode} options={workModes} onValueChange={onWorkModeChange}/>
        </details>}
      </PopoverContent>
    </Popover>
    {picking && <FolderPicker initial={folder} title="작업 폴더" onClose={() => setPicking(false)} onPick={path => { setPicking(false); onChange(path); }}/>}
  </>;
}
