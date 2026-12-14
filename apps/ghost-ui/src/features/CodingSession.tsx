import { useEffect, useEffectEvent, useReducer, useRef, useState, type ReactNode } from 'react';
import type { CodingSession as Session } from '@ghost/contract';
import type { CodingSessionPatch } from '../host/client';
import { useHost } from '../host/context';
import { Conversation, InlineError, SkeletonText } from '../ui';
import { Globe, X } from 'lucide-react';
import { BrowserWorkspace } from './BrowserLiveView';
import { CodingModelChip } from './CodingModelChip';
import { CodingSessionComposer } from './CodingSessionComposer';
import { CodingSessionDialog } from './CodingSessionDialog';
import { useCodingSessionLive } from './CodingSessionLive';
import { codingError } from './CodingSessionModel';
import { CodingSessionTranscript } from './CodingSessionTranscript';
import { PiSessionSettings } from './PiConfig';
import './CodingSession2.css';

/** One agent's transcript and composer. Project sessions place their identity and tools in the reading column. */
export function CodingSession({ id, onUpdate, onNew, readingHeader, changesRevision: onChangesRevision }: {
  id: string; onUpdate(session: Session): void;
  onNew?(session: Session): void;
  readingHeader?: ReactNode;
  /** Reports when the agent's changes may have moved, so an open changes view can refresh. */
  changesRevision?(revision: number): void;
}) {
  const { client } = useHost();
  const { session, items, ready, connected, error, reconnect, changesRevision, refreshChanges, applyResponse } = useCodingSessionLive(id);
  const [pending, setPending] = useState(false);
  const browser = useRef<HTMLDialogElement>(null);
  const [browserId, setBrowserId] = useState('');
  const openBrowser = () => {
    const panel = browser.current;
    if (!panel || panel.open) return;
    panel.showModal();
    void client.codingBrowser(id).then(({ conversationId }) => {
      if (panel.open && panel === browser.current) setBrowserId(conversationId);
    }).catch(reason => {
      panel.close();
      setActionError(codingError(reason, '브라우저를 열 수 없습니다.'));
    });
  };
  const [actionError, setActionError] = useState('');
  const [follow, followLatest] = useReducer((value: number) => value + 1, 0);
  const active = useRef(false);
  const publish = useEffectEvent(onUpdate);
  const publishChanges = useEffectEvent((revision: number) => onChangesRevision?.(revision));
  useEffect(() => { if (session) publish(session); }, [session]);
  useEffect(() => { publishChanges(changesRevision); }, [changesRevision]);

  async function command(before: Session, act: () => Promise<Session>, failure: string, refresh = true) {
    if (active.current) return;
    active.current = true;
    setPending(true);
    setActionError('');
    try {
      applyResponse(before, await act());
      if (refresh) refreshChanges();
    } catch (reason) {
      setActionError(codingError(reason, failure));
    } finally {
      active.current = false;
      setPending(false);
    }
  }

  const closed = session?.state === 'closed';
  const patch = (input: CodingSessionPatch) => session && command(session, () => client.patchCodingSession(id, input), '세션 설정을 저장하지 못했습니다.', false);
  const notices = session && (error || actionError) ? <div className="embedded-workspace__head">
    {error && <InlineError onRetry={reconnect} retryLabel="다시 연결">{error}</InlineError>}
    {actionError && <InlineError>{actionError}</InlineError>}
  </div> : undefined;
  const dialog = session?.pendingDialog;
  const empty = ready && !items.length && !dialog;

  return <><Conversation className="embedded-workspace" label="내장 코딩 세션" transcriptLabel="코딩 기록" jumpToLatestLabel="최신 기록"
    standaloneNavigation={closed} navigationEnabled={items.length > 0}
    header={readingHeader ? <>{readingHeader}{notices}</> : notices} followKey={follow}
    composer={session && !closed && <>
      {dialog && <CodingSessionDialog key={dialog.id} sessionId={id} dialog={dialog} disabled={!connected}
        onAnswer={answer => client.answerCodingSession(id, dialog.id, answer)}/>}
      <CodingSessionComposer sessionId={id}
        onNew={onNew && !session.ghostId ? () => onNew(session) : undefined}
        onBrowser={!session.ghostId ? openBrowser : undefined}
        leadingTools={!session.ghostId && <button type="button" aria-label="브라우저 열기" title="브라우저 열기" onClick={openBrowser}><Globe size={17}/></button>} state={session.state} disabled={!ready || !connected} stopping={pending}
        promptHistory={() => items.flatMap(item => item.kind === 'user' ? [item.text] : [])}
        start={empty && session.state === 'idle' && !error}
        model={<CodingModelChip value={{ model: session.model, thinking: session.thinking }} disabled={!connected || pending}
          onChange={next => void patch({ ...(next.model && { model: next.model }), ...(next.thinking && { thinking: next.thinking }) })}
          extra={<PiSessionSettings key={`${session.id}:${session.model.provider}:${session.model.model}:${session.thinking}`} session={session} disabled={!connected || pending}/>}/>}
        onAbort={() => void command(session, () => client.abortCodingSession(id), '작업을 중단하지 못했습니다.')}
        onPrompt={async prompt => {
          followLatest();
          return client.promptCodingSession(id, prompt);
        }}/>
    </>}
  >
    {!session && error && <InlineError onRetry={reconnect} retryLabel="다시 연결">{error}</InlineError>}
    {!ready && !error && <SkeletonText label="코딩 기록을 불러오는 중…" lines={4} className="py-2"/>}
    {empty && closed && <p className="embedded-muted">기록 없음</p>}
    <CodingSessionTranscript id={id} items={items} approval={dialog?.kind === 'approval' ? dialog.tool : undefined}/>
  </Conversation>
    <dialog className="coding-browser" aria-label="브라우저" ref={browser} onClose={() => setBrowserId('')}>
      <header>브라우저<button type="button" aria-label="브라우저 닫기" onClick={() => browser.current?.close()}><X size={18}/></button></header>
      {browserId && <BrowserWorkspace key={browserId} conversationId={browserId}/>}
    </dialog>
  </>;
}
