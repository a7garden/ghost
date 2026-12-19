import { useEffect, useRef, useState } from 'react';
import type { Decision } from '@ghost/contract';
import { Hand, MousePointer2 } from 'lucide-react';
import { useHost } from '../host/context';
import { desktopInvoke, isDesktopShell } from '../host/desktop';
import { NativeBrowser } from './NativeBrowser';
import { Button, InlineError } from '../ui';
import { BrowserLiveView, type LiveInputQueue } from './BrowserLiveView';
import type { Gesture } from './AgentCursor';
import { browserHandoffProposal, returnBrowserAnswer } from './decisionText';

export function ActivityBrowser({ conversationId, action, gesture, transfer }: {
  conversationId: string; action: string; gesture?: Gesture; transfer?: Decision;
}) {
  const { client } = useHost();
  const [ticket, setTicket] = useState<string>();
  const [local, setLocal] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [revision, setRevision] = useState(0);
  const queue = useRef<LiveInputQueue>(null);
  const driving = !!transfer && local === transfer.id;
  const pending = transfer?.id;
  const reason = transfer && browserHandoffProposal(transfer);
  const [native, setNative] = useState<{panel:string; tab:string; decision:string} | null>();
  useEffect(() => {
    if (!pending || !isDesktopShell()) return;
    let current = true;
    void desktopInvoke<{id:string}>('browser_tab', {action:'panel',key:''}).then(async ({id}) => {
      const state = await client.browserPanel(id);
      if (current) setNative(state.conversationId === conversationId ? {panel:id, tab:state.tab, decision:pending} : null);
    }).catch(() => { if (current) setNative(null); });
    return () => { current = false; };
  }, [pending, conversationId, client]);
  // The ledger owns control across reconnects. Another device's handoff never
  // silently turns this device's read-only surface into an input target.
  useEffect(() => {
    setNote('');
    setTicket(undefined);
    setError('');
  }, [pending]);
  const retryOnAction = pending || ticket ? '' : action;
  useEffect(() => {
    if (pending || ticket) return;
    let active = true;
    void client.browserSessions().then(({ sessions }) => {
      if (active) setTicket(sessions.find(s => s.conversationId === conversationId)?.takeover);
    }).catch(() => { if (active) setError('브라우저 조작 권한을 확인하지 못했어요.'); });
    return () => { active = false; };
  }, [client, conversationId, pending, revision, ticket, retryOnAction]);

  async function take() {
    if (busy || !pending && !ticket) return;
    setBusy(true); setError('');
    try {
      setLocal(pending ?? (await client.browserTakeover(conversationId, ticket!)).decisionId);
    } catch (e) {
      setTicket(undefined); setRevision(n => n + 1);
      setError(e instanceof Error ? e.message : '브라우저를 넘겨받지 못했어요.');
    } finally { setBusy(false); }
  }
  async function giveBack() {
    if (!driving || busy) return;
    setBusy(true); setError('');
    try {
      await queue.current?.drain();
      const answer = returnBrowserAnswer(note);
      await client.send({ type: 'decision.resolve', decisionId: transfer.id, outcome: 'answer', answer });
      setLocal(undefined); setNote('');
      setRevision(n => n + 1);
    } catch (e) {
      setRevision(n => n + 1);
      setError(e instanceof Error ? e.message : '브라우저를 돌려주지 못했어요.');
    } finally { setBusy(false); }
  }

  return <>
    <div className="agent-view__status" role="status">
      {driving ? <Hand size={15}/> : <MousePointer2 size={15}/>}
      {driving ? '직접 조작 중' : '브라우저' + (action && !pending ? ' · ' + action : '')}
      <span>{driving ? 'Ghost 조작 대기 중' : '보기 전용'}</span>
      {!driving && (pending || ticket) && <Button variant="outline" type="button" disabled={busy} onClick={take}>
        {busy ? '전환 중…' : pending ? '직접 조작' : '넘겨받기'}
      </Button>}
    </div>
    {reason && !reason.ownerInitiated && <p className="agent-view__reason">{reason.reason}</p>}
    {error && <InlineError>{error}</InlineError>}
    <div className="agent-view__live" data-driving={driving || undefined} inert={busy}>
      {driving && native && native.decision === pending
        ? <NativeBrowser handoff visible={!busy} panel={native.panel} existing={native.tab} conversationId={conversationId}
            tabBar={null} previewPorts={[]} onAttach={()=>{}} onPreview={()=>{}} onRetire={()=>{}}/>
        : <BrowserLiveView conversationId={conversationId} observe={!driving} gesture={gesture} handoff={driving ? pending : undefined} queue={queue}/>}
    </div>
    {driving && <div className="agent-view__return">
      <input type="text" aria-label="Ghost에게 남길 말" placeholder="다음 지시 (선택)" maxLength={500}
        autoComplete="off" value={note} disabled={busy} onChange={event => setNote(event.target.value)}/>
      <Button type="button" disabled={busy} onClick={giveBack}>{busy ? '돌려주는 중…' : 'Ghost에게 돌려주기'}</Button>
    </div>}
  </>;
}
