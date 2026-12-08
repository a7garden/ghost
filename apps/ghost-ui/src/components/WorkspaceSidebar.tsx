import { useEffect, useId, useRef, type RefObject } from 'react';
import { BriefcaseBusiness, CodeXml, Folder, House, Inbox, Plus, Settings2 } from 'lucide-react';
import { Navigation, NavigationGroup, NavigationItem, ScrollRail } from '../ui';
import type { Ghost, Scope, State } from '@ghost/contract';
import { ghostPresence, idlePresence, visibleGhosts } from '../features/ghostState';
import type { Attention } from '../features/WorkbenchAttention';
import { AttentionMark } from '../features/WorkbenchPane';
import { ghostAddPath } from '../features/ghostRoutes';
import { scopeDigests, type ScopeDigest } from '../features/scopeState';
import { workbenchPath } from '../features/workbenchRoute';
import { PresenceAvatar } from './agent';
import { RosterGhostMenu } from './RosterGhostMenu';
import { RosterProjectMenu } from './RosterProjectMenu';
import { routeLabels, uiTerms } from '../uiText';
import type { HostStatus } from '../features/hostStatus';
import '../features/Roster.css';

/**
 * Primary destinations stay put; the Ghost roster and project list scroll independently of the footer.
 * The main Ghost leads the roster. Projects belong to no Ghost and appear only once.
 */
export function WorkspaceSidebar({ state, section, openGhostId, selectedScope, projectSignals, attentionCount, status, navigate, openGhost }: {
  state: State | null;
  section: string;
  /** Ghost whose conversation is on screen; null on workspace pages. */
  openGhostId: string | null;
  /** Project on screen: null is the unscoped workbench, undefined means no selected project. */
  selectedScope?: string | null;
  projectSignals?: ReadonlyMap<string | null, Attention | undefined>;
  attentionCount: number;
  status: HostStatus;
  navigate(path: string): void;
  openGhost(id: string): void;
}) {
  const hostStatusId = useId();
  const scopes = state?.scopes ?? [];
  const digests = state ? scopeDigests(state) : undefined;
  const hostTrouble = status.state !== 'connected' && !status.quiet;
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  useScrollEdges(scrollRef, contentRef);
  // Opening a Ghost from elsewhere (a card, search) brings its row into view.
  useEffect(() => {
    if (!openGhostId) return;
    scrollRef.current?.querySelector<HTMLElement>('.presence-row__main[aria-current="page"]')?.scrollIntoView({ block: 'nearest' });
  }, [openGhostId]);
  // Removed Ghosts leave the roster.
  const roster = visibleGhosts(state?.ghosts ?? []);
  const main = roster.find(ghost => ghost.isDefault);
  const installed = roster.filter(ghost => !ghost.isDefault);
  const presence = new Map(roster.map(ghost => [ghost.id, state ? ghostPresence(ghost, state) : idlePresence]));

  const row = (ghost: Ghost) => {
    const now = presence.get(ghost.id)!;
    const open = () => openGhost(ghost.id);
    return <RosterGhostMenu key={ghost.id} ghost={ghost} presence={now} onOpen={open} navigate={navigate} peek>
      <button type="button" className="presence-row__main" data-tone={now.state}
        data-dimmed={ghost.state === 'paused' && now.state === 'idle' ? '' : undefined}
        aria-current={ghost.id === openGhostId ? 'page' : undefined} onClick={open}
        data-rail={now.state !== 'idle' || ghost.id === openGhostId ? 'ghost' : undefined}
        data-rail-tone={now.state === 'attention' ? 'amber' : now.state === 'working' ? 'signal' : ghost.id === openGhostId ? 'muted' : undefined}
        data-rail-label={now.line ? `${ghost.name} · ${now.line}` : ghost.name}>
        <PresenceAvatar ghostId={ghost.id} state={now.state} size={26}/>
        <span className="presence-row__copy">
          <span className="presence-row__name"><span className="truncate">{ghost.name}</span>{ghost.isDefault && installed.length > 0 && <span className="presence-row__main-mark">메인</span>}</span>
          {ghost.state === 'paused' && <span className="presence-row__line">일시 중지</span>}
        </span>
      </button>
    </RosterGhostMenu>;
  };

  return <>
    <Navigation label="작업실" className="ghost-sidebar min-h-0 flex-1">
      <div className="sidebar-primary">
        <NavigationItem current={section === 'home'} onClick={() => navigate('/')}>
          <span className="sidebar-row-icon"><House aria-hidden="true"/></span><span className="sidebar-row-label">{routeLabels.home}</span>
        </NavigationItem>
        <NavigationItem current={section === 'inbox'} onClick={() => navigate('/inbox')}>
          <span className="sidebar-row-icon"><Inbox aria-hidden="true"/></span><span className="sidebar-row-label">{uiTerms.inbox}</span>
          {attentionCount > 0 && <span className="sidebar-count" data-tone="amber"><span className="sr-only">확인 필요 </span>{attentionCount}</span>}
        </NavigationItem>
        <NavigationItem current={section === 'work'} onClick={() => navigate('/work')}>
          <span className="sidebar-row-icon"><BriefcaseBusiness aria-hidden="true"/></span><span className="sidebar-row-label">{uiTerms.work}</span>
        </NavigationItem>
        <NavigationItem current={section === 'coding'} onClick={() => navigate(workbenchPath(null))}>
          <span className="sidebar-row-icon"><CodeXml aria-hidden="true"/></span><span className="sidebar-row-label">{routeLabels.coding}</span>
        </NavigationItem>
      </div>
      <div className="sidebar-scroll-frame">
        <div ref={scrollRef} className="sidebar-scroll">
          <div ref={contentRef}>
            {state && <NavigationGroup label={routeLabels.ghosts} className="sidebar-ghosts"
              action={<button type="button" className="sidebar-group-action" data-empty={roster.length === 0 ? '' : undefined} aria-label="Ghost 추가" title="Ghost 추가"
                onClick={() => navigate(ghostAddPath)}><Plus size={14} aria-hidden="true"/></button>}>
              {main && row(main)}
              {installed.map(row)}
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
