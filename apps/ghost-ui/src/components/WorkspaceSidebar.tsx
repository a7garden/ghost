import { useEffect, useId, useRef, type ReactNode, type RefObject } from 'react';
import { Plus } from 'lucide-react';
import { ProjectIcon } from '../ui/ProjectIcon';
import { ObjectIcon } from '../ui/ObjectIcon';
import { Navigation, NavigationGroup, NavigationItem, ScrollRail } from '../ui';
import type { Scope, State } from '@ghost/contract';
import type { Attention } from '../features/WorkbenchAttention';
import { AttentionMark } from '../features/WorkbenchPane';
import { scopeDigests, type ScopeDigest } from '../features/scopeState';
import { RosterProjectMenu } from './RosterProjectMenu';
import { routeLabels, uiTerms } from '../uiText';
import type { HostStatus } from '../features/hostStatus';

import '../features/Roster.css';

/** Primary destinations stay put while projects scroll. */
export function WorkspaceSidebar({ state, section, currentConversationId, selectedScope, projectSignals, attentionCount, status, navigate, sessions }: {
  sessions?: ReactNode;
  state: State | null;
  section: string;
  currentConversationId?: string;
  /** Project on screen: null is the unscoped workbench, undefined means no selected project. */
  selectedScope?: string | null;
  projectSignals?: ReadonlyMap<string | null, Attention | undefined>;
  attentionCount: number;
  status: HostStatus;
  navigate(path: string): void;
}) {
  const hostStatusId = useId();
  const scopes = state?.scopes ?? [];
  const digests = state ? scopeDigests(state) : undefined;
  const personal = state?.ghosts.find(ghost => ghost.isDefault)?.directConversationId;
  const inHistory = section === 'ghosts' && currentConversationId && currentConversationId !== personal;
  const hostTrouble = status.state !== 'connected' && !status.quiet;
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  useScrollEdges(scrollRef, contentRef);
  return <>
    <Navigation label="작업실" className="ghost-sidebar min-h-0 flex-1">
      <div className="sidebar-primary">
        <NavigationItem current={section === 'ghosts' && !inHistory} onClick={() => navigate('/')}>
          <span className="sidebar-row-icon"><ObjectIcon name="chat"/></span><span className="sidebar-row-label">{routeLabels.conversations}</span>
        </NavigationItem>
        {(attentionCount > 0 || section === 'inbox') && <NavigationItem current={section === 'inbox'} onClick={() => navigate('/inbox')}>
          <span className="sidebar-row-icon"><ObjectIcon name="inbox"/></span><span className="sidebar-row-label">{uiTerms.inbox}</span>
          {attentionCount > 0 && <span className="sidebar-count" data-tone="amber">{attentionCount}<span className="sr-only">건</span></span>}
        </NavigationItem>}
        <NavigationItem current={section === 'work'} onClick={() => navigate('/work')}>
          <span className="sidebar-row-icon"><ObjectIcon name="toolbox"/></span><span className="sidebar-row-label">{uiTerms.activity}</span>
        </NavigationItem>
        <NavigationItem current={section === 'conversations' || Boolean(inHistory)} onClick={() => navigate('/conversations')}>
          <span className="sidebar-row-icon"><ObjectIcon name="history"/></span><span className="sidebar-row-label">전체 대화 기록</span>
        </NavigationItem>
      </div>
      <div className="sidebar-scroll-frame">
        <div ref={scrollRef} className="sidebar-scroll">
          <div ref={contentRef}>
            {sessions}
            {state && <NavigationGroup label={routeLabels.scopes} labelHref="#/scopes"
              action={<button type="button" className="sidebar-group-action" data-empty={scopes.length === 0 ? '' : undefined} aria-label="새 프로젝트" title="새 프로젝트"
                onClick={() => navigate('/scopes?new=1')}><Plus size={14} aria-hidden="true"/></button>}>
              <SidebarProjectList state={state} scopes={scopes} digests={digests} selectedScope={selectedScope}
                signals={projectSignals} quietSelection={section === 'scopes'} navigate={navigate}/>
            </NavigationGroup>}
          </div>
        </div>
        <ScrollRail viewportRef={scrollRef} contentRef={contentRef}/>
      </div>
    </Navigation>
    <div className="sidebar-foot">
      <NavigationItem className="w-full" current={section === 'settings'} aria-describedby={hostTrouble ? hostStatusId : undefined}
        onClick={() => navigate(hostTrouble ? '/settings?tab=host' : '/settings')}>
        <span className="sidebar-row-icon"><ObjectIcon name="settings"/></span><span className="sidebar-row-label">설정</span>
        {hostTrouble && <span className="sidebar-count" data-tone={status.state === 'offline' ? 'danger' : 'amber'} id={hostStatusId}>{status.label}</span>}
      </NavigationItem>
    </div>
  </>;
}

function SidebarProjectList({ state, scopes, digests, selectedScope, signals, quietSelection, navigate }: {
  state: State;
  scopes: readonly Scope[];
  /** What each project has in flight and waiting on the owner (`scopeDigests`); omitted where only coding signals are known. */
  digests?: ReadonlyMap<string, ScopeDigest>;
  quietSelection?: boolean;
  selectedScope?: string | null;
  signals?: ReadonlyMap<string | null, Attention | undefined>;
  navigate(path: string): void;
}) {
  return <div className="sidebar-projects">
    {scopes.map(scope => {
      const digest = digests?.get(scope.id);
      const current = scope.id === selectedScope;
      const waiting = quietSelection && current ? 0 : (digest?.waiting ?? 0);
      const live = digest?.live ?? 0;
      const signal = current ? undefined : signals?.get(scope.id);
      const open = () => navigate(`/scopes/${encodeURIComponent(scope.id)}`);
      return <RosterProjectMenu key={scope.id} scope={scope} digest={digest} state={state} onOpen={open} navigate={navigate} peek>
        <NavigationItem className="sidebar-project" current={current} onClick={open}>
          <span className="sidebar-row-icon"><ProjectIcon art={scope.art}/></span>
          <span className="presence-row__copy">
            <span className="truncate">{scope.name}</span>
            {scope.state === 'paused' && <span className="presence-row__line">일시 중지</span>}
          </span>
          {(live > 0 || waiting > 0 || signal) && <span className="sidebar-project__indicators">
            {live > 0 && <span className="sidebar-count" title="맡긴 일 진행 중"><span className="sr-only">맡긴 일 진행 중 </span>{live}</span>}
            <AttentionMark signal={signal}/>
            {waiting > 0 && <span className="sidebar-count" data-tone="amber"><span className="sr-only">확인 필요 </span>{waiting}</span>}
          </span>}
        </NavigationItem>
      </RosterProjectMenu>;
    })}
  </div>;
}

/** Marks a scroller with `data-more-below` while content continues past its bottom edge. */
function useScrollEdges(ref: RefObject<HTMLElement | null>, contentRef: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const update = () => {
      const more = element.scrollTop + element.clientHeight < element.scrollHeight - 2;
      if (more) element.dataset.moreBelow = ''; else delete element.dataset.moreBelow;
    };
    const resize = new ResizeObserver(update);
    resize.observe(element);
    if (contentRef.current) resize.observe(contentRef.current);
    element.addEventListener('scroll', update, { passive: true });
    update();
    return () => { resize.disconnect(); element.removeEventListener('scroll', update); };
  }, [ref, contentRef]);
}
