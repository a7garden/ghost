import { useEffect, useId, useRef, type RefObject } from 'react';
import { useBrowserDock } from '../features/BrowserDock';
import { BriefcaseBusiness, Globe, Folder, Inbox, MessageCircle, Plus, Settings2 } from 'lucide-react';
import { Navigation, NavigationGroup, NavigationItem, ScrollRail } from '../ui';
import type { Scope, State } from '@ghost/contract';
import type { Attention } from '../features/WorkbenchAttention';
import { AttentionMark } from '../features/WorkbenchPane';
import { scopeDigests, type ScopeDigest } from '../features/scopeState';
import { RosterProjectMenu } from './RosterProjectMenu';
import { routeLabels, uiTerms } from '../uiText';
import type { HostStatus } from '../features/hostStatus';
import { conversationDirectory } from '../features/conversationThreads';
import { NewConversation } from '../features/NewConversation';
import '../features/Roster.css';

/** Primary destinations stay put while projects scroll. */
export function WorkspaceSidebar({ state, section, currentConversationId, selectedScope, projectSignals, attentionCount, status, navigate }: {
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
  const browser = useBrowserDock();
  const hostStatusId = useId();
  const scopes = state?.scopes ?? [];
  const digests = state ? scopeDigests(state) : undefined;
  const recent = state ? conversationDirectory(state).filter(({ archived, row, ghost }) => !archived && row.id !== ghost?.directConversationId) : [];
  const currentIndex = recent.findIndex(item => item.row.id === currentConversationId);
  const shown = currentIndex >= 6 ? [...recent.slice(0, 5), recent[currentIndex]!] : recent.slice(0, 6);
  const hostTrouble = status.state !== 'connected' && !status.quiet;
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  useScrollEdges(scrollRef, contentRef);
  return <>
    <Navigation label="작업실" className="ghost-sidebar min-h-0 flex-1">
      <div className="sidebar-primary">
        <NavigationItem current={section === 'ghosts' && currentIndex < 0} onClick={() => navigate('/')}>
          <span className="sidebar-row-icon"><MessageCircle aria-hidden="true"/></span><span className="sidebar-row-label">{routeLabels.conversations}</span>
        </NavigationItem>
        <NavigationItem aria-expanded={!!browser?.visible} onClick={() => browser?.visible ? browser.close() : browser?.open()}>
          <span className="sidebar-row-icon"><Globe aria-hidden="true"/></span><span className="sidebar-row-label">브라우저</span>
        </NavigationItem>
        <NavigationItem current={section === 'inbox'} onClick={() => navigate('/inbox')}>
          <span className="sidebar-row-icon"><Inbox aria-hidden="true"/></span><span className="sidebar-row-label">{uiTerms.inbox}</span>
          {attentionCount > 0 && <span className="sidebar-count" data-tone="amber"><span className="sr-only">확인 필요 </span>{attentionCount}</span>}
        </NavigationItem>
        <NavigationItem current={section === 'work'} onClick={() => navigate('/work')}>
          <span className="sidebar-row-icon"><BriefcaseBusiness aria-hidden="true"/></span><span className="sidebar-row-label">{uiTerms.work}</span>
        </NavigationItem>
      </div>
      <div className="sidebar-scroll-frame">
        <div ref={scrollRef} className="sidebar-scroll">
          <div ref={contentRef}>
            {state && <NavigationGroup label="최근 대화" labelHref="#/conversations" className="sidebar-recents"
              action={<NewConversation navigate={navigate} iconOnly/>}>
              {shown.map(({ row, name, project, status, path }) => <NavigationItem key={row.id} current={row.id === currentConversationId}
                className="sidebar-recent" title={[project, name].filter(Boolean).join(' · ')} onClick={() => navigate(path)}>
                <span className="sidebar-recent__copy">
                  <span className={status === '확인 필요' ? 'line-clamp-2 whitespace-normal break-keep wrap-anywhere' : 'truncate'}>{name}</span>
                  {project && <small className="truncate">{project}</small>}
                </span>
                {status && <span className="conversation-status" data-waiting={status === '확인 필요' || undefined}>{status}</span>}
              </NavigationItem>)}
              <NavigationItem current={section === 'conversations'} className="sidebar-recent sidebar-recent--all" onClick={() => navigate('/conversations')}>
                전체 대화 기록
              </NavigationItem>
            </NavigationGroup>}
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
        <span className="sidebar-row-icon"><Settings2 aria-hidden="true"/></span><span className="sidebar-row-label">설정</span>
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
          <span className="sidebar-row-icon"><Folder aria-hidden="true"/></span>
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
