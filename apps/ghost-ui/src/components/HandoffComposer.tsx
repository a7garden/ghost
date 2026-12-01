import { useRef, useState, type KeyboardEvent } from 'react';
import { ChevronDown, Paperclip } from 'lucide-react';
import { Button, Composer, InlineError, Popover, PopoverContent, PopoverTrigger, Row } from '../ui';
import type { Command, Ghost } from '@ghost/contract';
import { DotAvatar } from './DotAvatar';
import { toneFor, visibleGhosts } from '../features/ghostState';
import { ModelPicker, type ModelChoice } from '../pets/ModelPicker';
import { useHost } from '../host/context';
import { AttachmentTray, useAttachments } from './composer/attachments';
import { blurTouchSearchOnEnter } from '../ui/adaptive';
import { useProjectMentions } from './composer/ProjectMentions';
import { conversationStarters } from '../features/conversationSuggestions';
import { useHostState } from '../host/store';
import { WorkModelFields } from '../features/WorkModelFields';

type Mode = 'talk' | 'work';

/**
 * Addressed hand-off: a recipient token and a talk/assign switch sit inside the composer.
 * Assigning unfolds the brief's completion criteria and deadline in place, so a request
 * becomes a 맡긴 일 without a separate form. Nothing is assigned unless the owner chose it.
 * A linked project opens a conversation bound to it and lands there; a 맡긴 일 reports back to that conversation.
 * Without a project the request goes to the Ghost's own conversation.
 */
export function HandoffComposer({ ghosts, navigate, showStarters = false }: {
  ghosts: Ghost[]; navigate(path: string): void; showStarters?: boolean;
}) {
  const { client, store } = useHost();
  const { state } = useHostState(store);
  const roster = visibleGhosts(ghosts);
  const [text, setText] = useState('');
  const [criteria, setCriteria] = useState('');
  const [deadline, setDeadline] = useState('');
  const [slot, setSlot] = useState(''), [retrySlot, setRetrySlot] = useState('');
  const [mode, setMode] = useState<Mode>('talk');
  const [ghostId, setGhostId] = useState<string>();
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  /** Why the last chosen option could not apply; shown while that reason still holds. */
  const [blocked, setBlocked] = useState('');
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const modeButtons = useRef<(HTMLButtonElement | null)[]>([]);
  const fileInput = useRef<HTMLInputElement>(null);
  const attachments = useAttachments();
  const projects = useProjectMentions(text, setText, inputRef, [], sending);
  const target = roster.find(ghost => ghost.id === ghostId) ?? roster.find(ghost => ghost.isDefault) ?? roster[0];
  /** The project conversation this draft opened; a failed send reuses it instead of opening another. */
  const started = useRef<{ ghostId: string; scopeId: string; title: string; requestId: string; conversationId?: string } | null>(null);
  const pending = useRef<{ body: string; requestId: string } | null>(null);
  const inFlight = useRef(false);
  /** Model chosen for a project conversation, which does not exist until the request is sent. */
  const [picked, setPicked] = useState<ModelChoice | null>(null);

  const send = async (value: string) => {
    if (!target || inFlight.current) return;
    if (mode === 'talk' && attachments.uploading) { setError('첨부를 올리는 중입니다. 끝나면 보내 주세요.'); return; }
    if (mode === 'talk' && attachments.items.some(item => item.status === 'failed')) { setError('올리지 못한 첨부가 있습니다. 빼거나 다시 붙여 주세요.'); return; }
    inFlight.current = true;
    setSending(true); setError('');
    try {
      const scopeId = projects.scopeIds[0] ?? null;
      // A project has no Ghost-wide chat: the request opens a conversation bound to that project and lands there.
      let conversationId = target.directConversationId;
      if (scopeId) {
        const previous = started.current;
        const title = value.split(/\n/, 1)[0]!.trim().slice(0, 80);
        const attempt = previous?.ghostId === target.id && previous.scopeId === scopeId && (previous.conversationId || previous.title === title) ? previous : { ghostId: target.id, scopeId, title, requestId: crypto.randomUUID() };
        started.current = attempt;
        attempt.conversationId ??= (await client.send<{ conversationId: string }>({ type: 'conversation.create', ghostId: target.id, scopeId, ...(attempt.title ? { title: attempt.title } : {}) }, attempt.requestId)).conversationId;
        conversationId = attempt.conversationId;
      }
      const command: Command = mode === 'work' ? {
        type: 'work.create', ghostId: target.id, title: value.split(/\n/, 1)[0]!.slice(0, 256), brief: value, scopeId,
        ...(scopeId ? { originConversationId: conversationId } : {}), slot: slot || null, retry: retrySlot ? { slot: retrySlot } : null,
        ...(criteria.trim() ? { acceptance: { criteria: criteria.trim(), checks: [], reviewer: null } } : {}),
        ...(deadline ? { deadlineAt: new Date(deadline).getTime() } : {}),
      } : {
        type: 'message.send', conversationId, text: value, scopeId, ...(attachments.refs.length ? { attachments: attachments.refs } : {}),
      };
      const body = JSON.stringify(command);
      const attempt = pending.current?.body === body ? pending.current : { body, requestId: crypto.randomUUID() };
      pending.current = attempt;
      if (command.type === 'message.send' && scopeId && picked) await client.send({ type: 'conversation.update', conversationId, model: picked });
      const result = await client.send<{ workId: string }>(command, attempt.requestId);
      if (command.type === 'work.create') navigate(`/work/${encodeURIComponent(result.workId)}`);
      else {
        attachments.clear();
        navigate(scopeId ? `/scopes/${encodeURIComponent(scopeId)}?conversation=${encodeURIComponent(conversationId)}` : `/ghosts/${encodeURIComponent(target.id)}`);
      }
      started.current = null; pending.current = null; setPicked(null);
      setText(''); setCriteria(''); setDeadline('');
      projects.clear();
    } catch (e) { setError(e instanceof Error ? e.message : '보내지 못했습니다.'); }
    finally { inFlight.current = false; setSending(false); }
  };

  if (!target) return null;
  const assigning = mode === 'work';
  // work.create carries text only; files ride on message.send alone.
  const workBlocked = attachments.items.length > 0 ? '파일이 붙은 메시지는 일로 맡길 수 없습니다 · 대화로 보내세요' : null;
  const choose = (value: Mode, focusInput: boolean) => {
    if (value === 'work' && workBlocked) { setBlocked(workBlocked); return; }
    setMode(value); setBlocked('');
    if (focusInput) inputRef.current?.focus();
  };
  // WAI-ARIA radio group: arrows move and select, only the checked option sits in the tab order.
  const modes = ['talk', 'work'] as const;
  const modeKeys = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const next = modes[(modes.indexOf(mode) + step + modes.length) % modes.length];
    choose(next, false);
    if (next !== 'work' || !workBlocked) modeButtons.current[modes.indexOf(next)]?.focus();
  };
  // The first line becomes the Work title; the host keeps 256 characters of it.
  const titleCut = assigning && text.split(/\n/, 1)[0].length > 256;
  const hint = blocked && workBlocked ? blocked : titleCut ? '제목은 앞 256자만 씁니다' : null;
  return <div className="handoff">
    <input ref={fileInput} type="file" multiple hidden onChange={event => { attachments.add(Array.from(event.target.files ?? [])); event.target.value = ''; inputRef.current?.focus(); }}/>
    <Composer inputId="handoff-message" inputRef={inputRef} value={text} onValueChange={projects.onChange} onSubmit={value => void send(value)}
      onSelect={projects.onSelect} onKeyDown={projects.onKeyDown} above={projects.above} inputAria={projects.inputAria}
      onFiles={assigning ? undefined : attachments.add}
      tray={<>{projects.chips}<AttachmentTray items={attachments.items} onRemove={attachments.remove}/></>}
      label={`${target.name}에게 ${assigning ? '일 맡기기' : '메시지'}`}
      placeholder={assigning ? '맡길 일을 적어 주세요. 첫 줄이 제목이 됩니다.' : `${target.name}에게 메시지`}
      submitLabel={assigning ? '일 맡기기' : '보내기'} showSubmitLabel disabled={sending} pending={sending}
      header={<div className="handoff__head">
        <div className="handoff__mode" role="radiogroup" aria-label="보내는 방식" onKeyDown={modeKeys}>
          {modes.map((value, index) => { const reason = value === 'work' ? workBlocked : null; return <button key={value} ref={node => { modeButtons.current[index] = node; }}
            type="button" role="radio" aria-checked={mode === value} tabIndex={mode === value ? 0 : -1}
            aria-disabled={reason ? true : undefined} title={reason ?? undefined}
            onClick={() => choose(value, true)}>{value === 'talk' ? '대화' : '맡기기'}</button>; })}
        </div>
        <RecipientToken ghosts={roster} value={target} disabled={sending} onChange={id => { setGhostId(id); setPicked(null); inputRef.current?.focus(); }}/>
      </div>}
      extension={assigning && <div className="handoff__brief">
        <label className="handoff__field">
          <span>완료 기준</span>
          <input value={criteria} onChange={event => setCriteria(event.target.value)} maxLength={8192} disabled={sending} placeholder="무엇이 되면 끝난 것인지"/>
        </label>
        <label className="handoff__field">
          <span>기한</span>
          <input type="datetime-local" value={deadline} onChange={event => setDeadline(event.target.value)} disabled={sending}/>
        </label>
        <WorkModelFields slot={slot} retrySlot={retrySlot} onSlot={setSlot} onRetry={setRetrySlot}/>
      </div>}
      leading={!assigning && <Button type="button" variant="ghost" size="icon" aria-label="사진·파일 첨부" title="사진·파일 첨부"
        disabled={sending} onClick={() => fileInput.current?.click()}><Paperclip aria-hidden="true"/></Button>}
      footer={hint && <span className="composer-hint" role="status">{hint}</span>}
      trailing={!assigning && <ModelPicker conversationId={projects.scopeIds[0] ? undefined : target.directConversationId}
        value={picked ?? target.model} onChange={setPicked} disabled={sending}/>}/>
    {showStarters && !assigning && !text && <div className="handoff__starters" role="group" aria-label="대화 시작 제안">
      {conversationStarters(target.persona).map(({ label, prompt }) => <button type="button" key={label} className="link-quiet" disabled={sending}
        onClick={() => { projects.onChange(prompt); inputRef.current?.focus(); }}>{label}</button>)}
    </div>}
    {error && <InlineError className="mt-2">{error}</InlineError>}
  </div>;
}

/** Readdress the draft without losing its contents. */
function RecipientToken({ ghosts, value, onChange, disabled }: { ghosts: Ghost[]; value: Ghost; onChange(id: string): void; disabled: boolean }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);
  const searchable = ghosts.length > 8;
  const needle = query.trim().toLowerCase();
  const shown = ghosts.filter(ghost => !needle || ghost.name.toLowerCase().includes(needle)
    || ghost.persona.split('\n')[0]!.toLowerCase().includes(needle));
  return <Popover open={open} onOpenChange={next => { setOpen(next); if (!next) setQuery(''); }}>
    <PopoverTrigger asChild>
      <button type="button" className="recipient" disabled={disabled} aria-label={`받는 Ghost: ${value.name}`}>
        <DotAvatar profileId={value.id} tone={toneFor(value.id)} size={18}/>
        <span className="truncate">{value.name}</span>
        <ChevronDown size={13} aria-hidden="true"/>
      </button>
    </PopoverTrigger>
    <PopoverContent side="bottom" align="end" aria-label="받는 Ghost"
      className="grid w-60 gap-0.5 p-1.5 max-h-[min(320px,var(--radix-popover-content-available-height))]"
      onOpenAutoFocus={event => { if (searchable) { event.preventDefault(); searchRef.current?.focus(); } }}>
      {searchable && <input ref={searchRef} type="text" enterKeyHint="search" className="recipient-search" aria-label="Ghost 찾기"
        placeholder="Ghost 찾기" value={query} onChange={event => setQuery(event.target.value)}
        onKeyDown={event => { blurTouchSearchOnEnter(event); if (event.key === 'Escape') { event.preventDefault(); setQuery(''); } }}/>}
      {shown.map(ghost => <Row key={ghost.id} size="menu" aria-pressed={ghost.id === value.id}
        onClick={() => { onChange(ghost.id); setOpen(false); }}>
        <DotAvatar profileId={ghost.id} tone={toneFor(ghost.id)} size={20}/><span className="min-w-0 flex-1 truncate">{ghost.name}</span>
        {ghost.isDefault && <span className="presence-row__main-mark">메인</span>}
      </Row>)}
    </PopoverContent>
  </Popover>;
}
