import { useEffect, useState } from 'react';
import type { AgentActivity } from '@ghost/contract';
import { Monitor } from 'lucide-react';
import { HostError } from '../host/client';
import { useHost } from '../host/context';
import { useHostState } from '../host/store';
import { ActivityBrowser } from './ActivityBrowser';
import { browserHandoffProposal } from './decisionText';
import { AgentCursor, type Gesture } from './AgentCursor';
import './AgentView.css';

type Desktop = Extract<AgentActivity, { source: 'desktop' }>;
type Frame = { id: string; image: NonNullable<Desktop['image']> };
const labels = {
  open: '페이지 열기', inspect: '페이지 확인', move: '포인터 이동', click: '클릭', input: '입력', navigate: '페이지 이동',
  scroll: '스크롤', wait: '조건 확인', closed: '브라우저 종료', observe: '창 확인',
  drag: '드래그', focus: '창 전환', protected: '보호된 창',
};

export function useAgentActivity(conversationId?: string) {
  const { client, store } = useHost();
  const { state } = useHostState(store);
  const transfer = state?.decisions.find(d => d.conversationId === conversationId && d.state === 'pending' && browserHandoffProposal(d)?.live);
  const [source, setSource] = useState<'browser' | 'desktop'>();
  const [action, setAction] = useState('');
  const [frame, setFrame] = useState<Frame>();
  const [gesture, setGesture] = useState<Gesture>();
  const [connection, setConnection] = useState('연결 중…');
  const [scope, setScope] = useState(conversationId);
  if (scope !== conversationId) {
    setScope(conversationId);
    setSource(undefined); setFrame(undefined); setGesture(undefined); setAction(''); setConnection('연결 중…');
  }
  useEffect(() => {
    if (!conversationId) return;
    let active = true, serial = 0, delay = 600;
    let controller: AbortController | undefined;
    let retry: number, fade: number, expiry: number;
    let last: Frame | undefined;
    let receivedAction = false;
    let previous: 'browser' | 'desktop' | undefined;
    const clear = () => {
      clearTimeout(fade); clearTimeout(expiry);
      receivedAction = false;
      previous = undefined;
      last = undefined;
      setFrame(undefined); setGesture(undefined); setSource(undefined); setAction('');
    };
    const receive = (event: AgentActivity) => {
      if (event.source === 'connected') {
        setConnection('');
        // An existing session may be the owner's tab, not a Ghost action.
        const stream = controller;
        if (event.browser) void client.browserSessions().then(({ sessions }) => {
          if (active && !stream?.signal.aborted && !receivedAction && sessions.some(s => s.conversationId === conversationId && s.takeover)) {
            setSource('browser');
          }
        }).catch(() => {});

        return;
      }
      delay = 600;
      if (event.action === 'closed') clear();
      receivedAction = true;
      if (event.action === 'closed') return;
      if (event.source !== previous) setGesture(undefined);
      previous = event.source;
      setSource(event.source);
      setAction(labels[event.action]);
      if (event.source === 'desktop' && event.frame && event.image) {
        last = { id: event.frame, image: event.image };
        setFrame(last);
        clearTimeout(expiry);
        expiry = window.setTimeout(() => { last = undefined; setFrame(undefined); }, 90_000);
      } else if (event.source !== 'desktop' || event.frame !== last?.id) {
        last = undefined;
        setFrame(undefined);
      }
      if (event.point && (event.source === 'browser' || last && last.id === event.frame)) {
        setGesture({ point: event.point, serial: ++serial });
        clearTimeout(fade);
        fade = window.setTimeout(() => setGesture(undefined), 1350);
      } else if (event.source === 'desktop' || event.action === 'open' || event.action === 'navigate') setGesture(undefined);
    };
    const connect = () => {
      clearTimeout(retry);
      controller?.abort();
      clear();
      if (!active || document.hidden) return;
      setConnection('연결 중…');
      const current = controller = new AbortController();
      void client.watchAgent(conversationId, receive, current.signal).catch(error => {
        if (current.signal.aborted || !(error instanceof HostError) || error.code === 'network') return;
        current.abort();
        clear();
        setConnection(error.message);
      }).finally(() => {
        if (!active || current.signal.aborted) return;
        clear();
        setConnection('다시 연결 중…');
        retry = window.setTimeout(connect, delay);
        delay = Math.min(delay * 2, 12_000);
      });
    };
    document.addEventListener('visibilitychange', connect);
    connect();
    return () => {
      active = false;
      document.removeEventListener('visibilitychange', connect);
      controller?.abort();
      clearTimeout(retry); clearTimeout(fade); clearTimeout(expiry);
    };
  }, [client, conversationId]);

  return { source, action, frame, gesture, connection, transfer };
}

export function AgentView({ conversationId, activity }: { conversationId: string; activity: ReturnType<typeof useAgentActivity> }) {
  const { source, action, frame, gesture, connection, transfer } = activity;
  return <section className="agent-view" aria-label="Ghost 활동">
    {source === 'desktop' && !transfer && <div className="agent-view__status" role="status">
      <Monitor size={15}/>Mac{action && ' · ' + action}
      <span>{frame ? '마지막 관찰 화면' : '동작만 표시'}</span>
    </div>}
    {source === 'browser' || transfer
      ? <ActivityBrowser conversationId={conversationId} action={source === 'browser' ? action : ''} gesture={source === 'browser' ? gesture : undefined} transfer={transfer}/>
      : frame ? <div className="agent-view__frame">
        <img src={'data:image/jpeg;base64,' + frame.image.data} alt="Ghost가 마지막으로 확인한 Mac 창"/>
        <AgentCursor gesture={gesture} width={frame.image.width} height={frame.image.height}/>
      </div> : <p className="agent-view__empty" role="status">{connection || (source === 'desktop'
        ? action === labels.protected ? '보호된 입력란이 있어 화면을 숨겼어요.' : 'Ghost가 창을 캡처하면 여기에 표시됩니다.'
        : '이 대화에서 Ghost가 브라우저나 Mac을 사용하면 여기에 표시됩니다.')}</p>}
  </section>;
}
