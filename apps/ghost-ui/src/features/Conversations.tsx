import { Archive, MessageCircle, Plus } from 'lucide-react';
import { useRef, useState } from 'react';
import { useHost } from '../host/context';
import { Button, InlineError } from '../ui';
import type { State } from '@ghost/contract';
import { conversationName } from './GhostChat';
import { relativeTime, useNow } from './time';
import { routeLabels, uiTerms } from '../uiText';
import './Roster.css';

const destinations = [['/scopes', routeLabels.scopes], ['/work', uiTerms.work], ['/goals', uiTerms.goals], ['/mail', routeLabels.mail]] as const;

export function Conversations({ state, navigate }: { state: State; navigate(path: string): void }) {
  const now = useNow();
  const { client, store } = useHost();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const request = useRef<string>(undefined);
  const start = async () => {
    if (busy) return;
    request.current ??= crypto.randomUUID();
    setBusy(true); setError('');
    try {
      const { conversationId } = await client.send<{ conversationId: string }>({ type: 'conversation.create' }, request.current);
      if (!store.get().state?.conversations.some(row => row.id === conversationId)) await store.refresh();
      navigate(`/?conversation=${encodeURIComponent(conversationId)}`);
    } catch (reason) { setError(reason instanceof Error ? reason.message : '대화를 열지 못했습니다.'); }
    finally { setBusy(false); }
  };
  const ghosts = new Map(state.ghosts.map(ghost => [ghost.id, ghost]));
  const rows = state.conversations.filter(row => row.kind === 'direct').sort((a, b) => b.lastActivityAt - a.lastActivityAt);
  return <section className="conversations" aria-labelledby="conversations-heading">
    <nav className="roster-links" aria-label="작업실">
      {destinations.map(([path, label]) => <a key={path} className="roster-link" href={`#${path}`}
        onClick={event => { if (!event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) { event.preventDefault(); navigate(path); } }}>{label}</a>)}
    </nav>
    <header className="roster-projects__head"><h1 id="conversations-heading">대화 기록</h1>
      <Button variant="outline" size="sm" disabled={busy} onClick={() => void start()}><Plus size={14} aria-hidden="true"/>새 대화</Button>
    </header>
    {error && <InlineError>{error}</InlineError>}
    {rows.length ? <ul className="roster-list" aria-label="대화 기록">
      {rows.map(row => {
        const ghost = ghosts.get(row.ghostId);
        const archived = !ghost?.isDefault;
        const base = archived ? `/ghosts/${encodeURIComponent(row.ghostId)}` : '/';
        const path = row.id === ghost?.directConversationId ? base : `${base}?conversation=${encodeURIComponent(row.id)}`;
        const project = state.scopes.find(scope => scope.id === row.scopeId)?.name;
        const detail = [project, archived ? `보관됨 · ${ghost?.name ?? '이전 Ghost'}` : null].filter(Boolean).join(' · ');
        return <li key={row.id}><a className="roster-row" href={`#${path}`}>
          <span className="roster-row__glyph">{archived ? <Archive size={18} aria-hidden="true"/> : <MessageCircle size={18} aria-hidden="true"/>}</span>
          <span className="roster-row__copy"><span className="roster-row__name">{conversationName(row, ghost)}</span>
            {detail && <span className="roster-row__meta">{detail}</span>}</span>
          <time className="roster-row__value" dateTime={new Date(row.lastActivityAt).toISOString()}>{relativeTime(row.lastActivityAt, now)}</time>
        </a></li>;
      })}
    </ul> : <p role="status">아직 대화가 없습니다.</p>}
  </section>;
}
