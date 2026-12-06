import { Folder, Inbox, LayoutList, Settings2 } from 'lucide-react';
import type { ReactNode } from 'react';
import type { Scope, State } from '@ghost/contract';
import { decisionHeading } from '../features/decisionText';
import type { ScopeDigest } from '../features/scopeState';
import { uiTerms } from '../uiText';
import { glyphLabel } from './agent';
import { RosterRowContext, RosterRowSummary } from './RosterRowContext';

function ProjectSummary({ scope, digest, state }: { scope: Scope; digest?: ScopeDigest; state: State }) {
  const work = digest?.liveWork ?? digest?.settledWork;
  const status = [scope.state === 'paused' && '일시 중지', digest?.waiting && `확인 필요 ${digest.waiting}건`,
    digest?.live && `맡긴 일 진행 중 ${digest.live}건`, !digest?.decision && !digest?.live && work && glyphLabel[work.state]].filter(Boolean).join(' · ');
  return <RosterRowSummary name={scope.name} icon={<Folder size={18}/>} status={status || '맡긴 일이 없습니다'}
    subject={digest?.decision ? decisionHeading(digest.decision, state) : work?.title}/>;
}

export function RosterProjectMenu({ scope, digest, state, onOpen, navigate, peek, children }: {
  scope: Scope;
  digest?: ScopeDigest;
  state: State;
  onOpen(): void;
  navigate(path: string): void;
  peek?: boolean;
  children: ReactNode;
}) {
  const path = `/scopes/${encodeURIComponent(scope.id)}`;
  const decision = digest?.decision;
  return <RosterRowContext name={scope.name} peek={peek} summary={<ProjectSummary scope={scope} digest={digest} state={state}/>}
    destinations={[
      { label: '프로젝트 열기', icon: Folder, open: onOpen },
      ...(decision ? [{ label: '확인할 일 열기', icon: Inbox, open: () => navigate(`/inbox?decision=${encodeURIComponent(decision.id)}`) }] : []),
      { label: uiTerms.work, icon: LayoutList, open: () => navigate(`${path}?view=work`) },
      { label: '프로젝트 설정', icon: Settings2, open: () => navigate(`${path}?view=settings`) },
    ]}>{children}</RosterRowContext>;
}
