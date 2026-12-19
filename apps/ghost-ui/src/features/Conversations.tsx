import { Search } from 'lucide-react';
import { SearchField } from '../ui/search-field';
import { useRef } from 'react';
import { Button, EmptyState, Page } from '../ui';
import type { State } from '@ghost/contract';
import { searchKey, useLedgerVisit } from '../components/LedgerSearch';
import { conversationDirectory } from './conversationThreads';
import { ProjectIcon } from '../ui/ProjectIcon';
import { ObjectIcon } from '../ui/ObjectIcon';
import { relativeTime, useNow } from './time';
import { routeLabels, uiTerms } from '../uiText';
import './Roster.css';

const destinations = [
  ['/scopes', routeLabels.scopes, 'projects'], ['/work', uiTerms.activity, 'toolbox'],
  ['/goals', uiTerms.goals, 'target'], ['/mail', routeLabels.mail, 'mail'],
] as const;

export function Conversations({ state, navigate }: { state: State; navigate(path: string): void }) {
  const now = useNow();
  const search = useRef<HTMLInputElement>(null);
  const { query, setQuery, visit, selectedRow, remember } = useLedgerVisit<HTMLAnchorElement>('conversationHistory');
  const key = searchKey(query);
  const rows = conversationDirectory(state);
  const projects = new Map(state.scopes.map(scope => [scope.id, scope]));
  const matches = rows.filter(({ name, project, ghost }) => !key || [name, project, ghost?.name].some(value => value && searchKey(value).includes(key)));
  return <Page className="conversations" width="reading" role="region" aria-labelledby="conversations-heading">
    <nav className="roster-links" aria-label="모아보기 바로가기">
      {destinations.map(([path, label, icon]) => <a key={path} className="roster-link" ref={visit?.selectedId === path ? selectedRow : undefined} href={`#${path}`}
        onClick={event => { if (!event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) { event.preventDefault(); remember(path); navigate(path); } }}>
        <ObjectIcon name={icon} size={24}/>{label}
      </a>)}
    </nav>
    <header className="roster-projects__head">
      <h1 id="conversations-heading">대화 기록</h1>
    </header>
    {rows.length > 0 && <SearchField label="대화 제목이나 프로젝트 검색" inputRef={search} value={query} onValueChange={setQuery}/>}
    {matches.length ? <ul className="roster-list" aria-label="대화 기록">
      {matches.map(({ row, name, path, archived, ghost, project, status }) => {
        const detail = [project, archived ? `보관됨 · ${ghost?.name ?? '이전 Ghost'}` : null].filter(Boolean).join(' · ');
        const inProject = row.scopeId && projects.has(row.scopeId)
          ? `/scopes/${encodeURIComponent(row.scopeId)}?conversation=${encodeURIComponent(row.id)}` : null;
        return <li key={row.id}><a className="roster-row" href={`#${path}`} ref={visit?.selectedId === row.id ? selectedRow : undefined}
          onClick={() => remember(row.id)}>
          <span className="roster-row__glyph">{project && !archived ? <ProjectIcon art={projects.get(row.scopeId ?? '')?.art}/> : <ObjectIcon name={archived ? 'archive' : 'chat'}/>}</span>
          <span className="roster-row__copy">
            <span className="roster-row__name">{name}</span>
            {detail && <span className="roster-row__meta">{detail}</span>}
            {status && <span className="conversation-status" data-waiting={status === '확인 필요' || undefined}>{status}</span>}
          </span>
          <time className="roster-row__value" dateTime={new Date(row.lastActivityAt).toISOString()}>{relativeTime(row.lastActivityAt, now)}</time>
        </a>
        {inProject && <a className="conversation-project" href={`#${inProject}`} title="프로젝트에서 이 대화 열기"
          aria-label={`${project} 프로젝트에서 ‘${name}’ 열기`} ref={visit?.selectedId === inProject ? selectedRow : undefined}
          onClick={() => remember(inProject)}><ProjectIcon art={projects.get(row.scopeId ?? '')?.art}/></a>}
        </li>;
      })}
    </ul> : <EmptyState page role="status" icon={rows.length ? <Search/> : <ObjectIcon name="chat" size={56}/>}
      title={rows.length ? '검색어와 일치하는 대화가 없습니다.' : '아직 대화가 없습니다.'}
      action={rows.length ? <Button variant="outline" onClick={() => { setQuery(''); search.current?.focus(); }}>검색 초기화</Button>
        : <Button onClick={() => navigate("/")}>대화로 돌아가기</Button>}/>}
  </Page>;
}
