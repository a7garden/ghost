import { useContext } from 'react';
import { Monitor } from 'lucide-react';
import type { BrowserHandoff, Decision } from '@ghost/contract';
import { Button } from '../ui';
import { BrowserLiveView } from './BrowserLiveView';
import { BrowserPaneContext } from './BrowserPaneContext';
import { HandoffLoginShelf, handoffHost } from './BrowserLogins';

export function HandoffPanel({ decision, handoff, busy }: { decision: Decision; handoff: BrowserHandoff; busy: boolean }) {
  const browserPane = useContext(BrowserPaneContext);
  const host = handoffHost(handoff.url ?? '');
  return <div className="handoff">
    {!handoff.live && <p className="handoff__site">
      <Monitor size={14} aria-hidden="true"/>
      <span className="handoff__host">{host || 'Mac의 Chrome 창'}</span>
      <span className="handoff__where">Mac의 Chrome 창에서 마무리해 주세요</span>
    </p>}
    {handoff.reason.trim() && !decision.detail.split(/\n{2,}/).some(part => part.trim() === handoff.reason.trim()) && <p className="decision__request-reason">{handoff.reason}</p>}
    {decision.state === 'pending' && handoff.live && (browserPane?.conversationId === decision.conversationId
      ? <Button type="button" variant="outline" className="justify-self-start rounded-pill" disabled={busy} onClick={browserPane.open}>브라우저 화면 열기</Button>
      : <>
        <BrowserLiveView conversationId={decision.conversationId} handoff={decision.id} compact/>
        <HandoffLoginShelf conversationId={decision.conversationId} busy={busy}/>
      </>)}
  </div>;
}
