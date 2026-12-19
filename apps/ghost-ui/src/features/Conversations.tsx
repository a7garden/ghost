import { Archive, BriefcaseBusiness, Folder, Mail, MessageCircle, Target } from 'lucide-react';
import { Page } from '../ui';
import type { State } from '@ghost/contract';
import { LedgerSearch, searchKey, useLedgerVisit } from '../components/LedgerSearch';
import { conversationDirectory } from './conversationThreads';
import { NewConversation } from './NewConversation';
import { relativeTime, useNow } from './time';
import { routeLabels, uiTerms } from '../uiText';
import './Roster.css';

const destinations = [
  ['/scopes', routeLabels.scopes, Folder], ['/work', uiTerms.activity, BriefcaseBusiness],
  ['/goals', uiTerms.goals, Target], ['/mail', routeLabels.mail, Mail],
] as const;

export function Conversations({ state, navigate }: { state: State; navigate(path: string): void }) {
  const now = useNow();
  const { query, setQuery, visit, selectedRow, remember } = useLedgerVisit<HTMLAnchorElement>('conversationHistory');
  const key = searchKey(query);
  const rows = conversationDirectory(state);
  const matches = rows.filter(({ name, project, ghost }) => !key || [name, project, ghost?.name].some(value => value && searchKey(value).includes(key)));
  return <Page className="conversations" width="reading" role="region" aria-labelledby="conversations-heading">
    <nav className="roster-links" aria-label="모아보기 바로가기">
      {destinations.map(([path, label, Icon]) => <a key={path} className="roster-link" ref={visit?.selectedId === path ? selectedRow : undefined} href={`#${path}`}
        onClick={event => { if (!event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) { event.preventDefault(); remember(path); navigate(path); } }}>
        <Icon size={17} aria-hidden="true"/>{label}
      </a>)}
    </nav>
    <header className="roster-projects__head">
      <h1 id="conversations-heading">대화 기록</h1>
      <NewConversation navigate={navigate}/>
    </header>
    <LedgerSearch label="대화 제목이나 프로젝트 검색" value={query} onChange={setQuery}/>
    {matches.length ? <ul className="roster-list" aria-label="대화 기록">
      {matches.map(({ row, name, path, archived, ghost, project, status }) => {
        const detail = [project, archived ? `보관됨 · ${ghost?.name ?? '이전 Ghost'}` : null].filter(Boolean).join(' · ');
        return <li key={row.id}><a className="roster-row" href={`#${path}`} ref={visit?.selectedId === row.id ? selectedRow : undefined}
          onClick={() => remember(row.id)}>
          <span className="roster-row__glyph">{archived ? <Archive size={18} aria-hidden="true"/> : <MessageCircle size={18} aria-hidden="true"/>}</span>
          <span className="roster-row__copy">
            <span className="roster-row__name">{name}</span>
            {detail && <span className="roster-row__meta">{detail}</span>}
            {status && <span className="conversation-status" data-waiting={status === '확인 필요' || undefined}>{status}</span>}
          </span>
          <time className="roster-row__value" dateTime={new Date(row.lastActivityAt).toISOString()}>{relativeTime(row.lastActivityAt, now)}</time>
        </a></li>;
      })}
    </ul> : <p role="status">{rows.length ? '검색어와 일치하는 대화가 없습니다.' : '아직 대화가 없습니다.'}</p>}
  </Page>;
}
