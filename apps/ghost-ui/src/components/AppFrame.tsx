import { createContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { usePanelWidths } from './PanelWidths';
import { BrowserDock, BrowserDockContext } from '../features/BrowserDock';
import { ObjectIcon, type ObjectName } from '../ui/ObjectIcon';
import { Ellipsis, Menu, Monitor, PanelLeft, PanelsTopLeft, Search, Settings } from 'lucide-react';
import { CommandPalette, Dialog, DialogContent, DialogTitle, Popover, PopoverContent, PopoverTrigger, TitleBar, type CommandItem } from '../ui';
import { useCompact, useNarrowPhone } from '../ui/adaptive';
import { routeLabels } from '../uiText';
import { shortcut } from '../ui/keys';

export const CompactTitleSlot = createContext<HTMLDivElement | null>(null);
export const ChatIdentitySlot = createContext<HTMLDivElement | null>(null);
export const ChatNavigationSlot = createContext<HTMLSpanElement | null>(null);
const SIDEBAR_KEY = 'ghost.sidebar';

/**
 * The title bar stays in place while the sidebar opens below it.
 */
export function AppFrame({ desktop, detached, macOSInset, location, island, portrait, duty, themeToggle, callTray, browserConversation, workActivity, sidebar, fill, commands, searchCommands, paletteOpen, onPaletteOpenChange, section, attentionCount, navigate, hideDock, children }: {
  /** Keep native window dragging and traffic-light clearance in the navigation controls. */
  desktop: boolean;
  detached?: boolean;
  macOSInset: number;
  /** Where the owner is: back/forward and the page's trail. */
  location: ReactNode;
  /** Live activity across Ghosts; renders nothing while the workspace is quiet. */
  island: ReactNode;
  /** 출근 · 퇴근 원버튼. */
  duty?: ReactNode;
  portrait: ReactNode;
  themeToggle: ReactNode;
  callTray?: ReactNode;
  browserConversation?: string;
  workActivity?: string | null;
  sidebar: ReactNode;
  /** The page owns its height and scrolling (conversations, settings). */
  fill: boolean;
  commands: CommandItem[];
  searchCommands(query: string, signal: AbortSignal): Promise<CommandItem[]>;
  paletteOpen: boolean;
  onPaletteOpenChange(open: boolean): void;
  section: string;
  attentionCount: number;
  navigate(path: string): void;
  hideDock: boolean;
  children: ReactNode;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const compact = useCompact();
  const narrow = useNarrowPhone();
  const focusedCoding = compact && section === 'coding' && hideDock;
  const focusedChat = compact && section === 'ghosts';
  // On small phones keep the back button, page name and live status visible together.
  const overflow = narrow && !focusedChat && !focusedCoding;
  const [titleSlot, setTitleSlot] = useState<HTMLDivElement | null>(null);
  const [identitySlot, setIdentitySlot] = useState<HTMLDivElement | null>(null);
  const [chatNavigationSlot, setChatNavigationSlot] = useState<HTMLSpanElement | null>(null);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [preference, setPreference] = useState<'shown' | 'hidden' | null>(() => {
    try { const stored = localStorage.getItem(SIDEBAR_KEY); return stored === 'hidden' || stored === 'shown' ? stored : null; } catch { return null; }
  });
  const sidebarHidden = preference === 'hidden';
  const [preview, setPreview] = useState(false);
  const hiddenNow = useRef(sidebarHidden);
  hiddenNow.current = sidebarHidden;
  const toggleSidebar = () => {
    const next = hiddenNow.current ? 'shown' : 'hidden';
    try { localStorage.setItem(SIDEBAR_KEY, next); } catch { /* The choice still holds for this visit. */ }
    setPreview(false);
    setPreference(next);
  };
  useEffect(() => {
    if (detached) return;
    const onKey = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey || event.key !== '\\') return;
      event.preventDefault();
      toggleSidebar();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [detached]);
  const search = <button type="button" className="shell-search" aria-label="명령 검색" title={`명령 검색 · ${shortcut('K')}`} onClick={() => onPaletteOpenChange(true)}>
    <Search aria-hidden="true"/><span className="shell-search__label">검색</span><kbd>{shortcut('K')}</kbd>
  </button>;
  const destinations: { id: string; path: string; label: string; icon: ObjectName; sections: string[] }[] = [
    { id: 'conversations', path: '/', label: routeLabels.conversations, icon: 'chat', sections: ['ghosts'] },
    { id: 'workspace', path: '/conversations', label: routeLabels.workspace, icon: 'workspace', sections: ['conversations', 'workspace', 'scopes', 'coding', 'goals', 'mail'] },
    { id: 'work', path: '/work', label: routeLabels.work, icon: 'toolbox', sections: ['work', 'inbox'] },
  ];
  const settings = !desktop && <button type="button" className="shell-icon-button min-[56rem]:hidden" aria-label={routeLabels.settings} title={routeLabels.settings}
    aria-current={section === 'settings' ? 'page' : undefined} onClick={() => navigate('/settings')}><Settings aria-hidden="true"/></button>;
  const [watchingId, setWatchingId] = useState<string>();
  const [handoff, setHandoff] = useState<{ toggle(): void } | null>(null);
  const [coding, setCoding] = useState<string | null>(null);
  const widths = usePanelWidths(detached || sidebarHidden);
  const [dock, setDock] = useState<{ manual: boolean; requested?: string; active: string | null } | null>(null);
  // An explicit /browser can come from a pane before it receives focus.
  // After focus moves, follow the visible session rather than the original command.
  if (dock && dock.active !== coding) setDock({ manual: dock.manual, active: coding });
  const close = () => setDock(null);
  const open = (id?: string, manual = true) => {
    setMenuOpen(false);
    if (handoff && !id) { handoff.toggle(); return; }
    setDock({ manual, requested: id, active: coding });
  };
  useEffect(() => {
    if (!desktop) return;
    const toggleBrowser = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.repeat || event.code !== 'KeyB'
        || !event.metaKey || !event.shiftKey || event.altKey || event.ctrlKey
        || document.querySelector('dialog[open], [aria-modal="true"]')) return;
      event.preventDefault();
      if (dock) close();
      else open();
    };
    window.addEventListener('keydown', toggleBrowser);
    return () => window.removeEventListener('keydown', toggleBrowser);
  }, [desktop, dock, handoff, coding]);
  const dockButtons = <button type="button" className="shell-icon-button" aria-label="작업 화면" title={desktop ? '작업 화면 · 브라우저 ⌘⇧B' : '작업 화면'} aria-expanded={!!dock}
    onClick={() => dock ? close() : open(undefined, false)}><Monitor aria-hidden="true"/></button>;
  const right = <div className="shell-actions" data-chat-actions={!compact && section === 'ghosts' || undefined}>
    {section !== 'ghosts' && island}{!compact && section === 'ghosts' && <div className="chat-wide-tools" ref={setTitleSlot}/>}
    {settings}{duty}{search}{!compact && themeToggle}<div className="shell-browser-action">{dockButtons}</div>
  </div>;
  const sidebarToggle = <button type="button" className="shell-icon-button max-[56rem]:hidden" aria-label={sidebarHidden ? '사이드바 펼치기' : '사이드바 접기'}
    aria-expanded={!sidebarHidden} title={`${sidebarHidden ? '사이드바 펼치기' : '사이드바 접기'} · ${shortcut('\\')}`} onClick={toggleSidebar}><PanelLeft aria-hidden="true"/></button>;
  const left = <>{!detached && <div className="shell-rail-tools">
    {desktop && <button type="button" className="shell-icon-button min-[56rem]:hidden" aria-label="전체 메뉴" onClick={() => setMenuOpen(true)}><Menu aria-hidden="true"/></button>}
    {sidebarToggle}
  </div>}{location}{section === 'ghosts' && <span className="chat-navigation-slot" ref={setChatNavigationSlot}/>}</>;
  const identity = <>
    {section === 'scopes' && <div ref={setIdentitySlot} className="chat-title-identity"/>}
    {!compact && <div className="shell-portrait">
      {section === 'ghosts' && <div ref={setIdentitySlot} className="chat-title-identity"/>}
      <span aria-hidden="true">{portrait}</span>
    </div>}
  </>;
  return <BrowserDockContext.Provider value={{ visible: !!dock, open, close, setCoding, setHandoff,
    watchingId: dock ? watchingId : undefined,
  }}><div className="shell" style={widths.style} data-section={section} data-sidebar={detached || sidebarHidden ? 'hidden' : undefined} data-fill={fill || undefined}>
      {desktop
        ? <TitleBar aria-label="Ghost" macOSInset={macOSInset} left={left} center={identity} right={right}/>
        : <header className="ghost-titlebar shell-header" data-focused-coding={focusedCoding || undefined} data-focused-chat={focusedChat || undefined}>
          <div className="ghost-titlebar__slot ghost-titlebar__slot--left">{left}</div>
          <div className="ghost-titlebar__slot ghost-titlebar__slot--center">{focusedChat ? <div ref={setTitleSlot} className="chat-title-tools"/> : identity}</div>
          <div className="ghost-titlebar__slot ghost-titlebar__slot--right">
            {(focusedCoding || focusedChat || overflow) && dockButtons}
            {overflow && <div className="shell-actions">{island}</div>}
            {focusedCoding || focusedChat || overflow ? <Popover open={toolsOpen} onOpenChange={setToolsOpen}>
              <PopoverTrigger asChild><button type="button" className="shell-icon-button" aria-label="더보기 메뉴"><Ellipsis aria-hidden="true"/></button></PopoverTrigger>
              <PopoverContent aria-label="더보기 메뉴">
                {focusedChat && island}
                <div className="workspace-menu__rows">
                  {duty}
                  {focusedChat && <button type="button" onClick={() => { setToolsOpen(false); navigate('/workspace'); }}><PanelsTopLeft aria-hidden="true"/><span>{routeLabels.workspace}</span></button>}
                  <button type="button" onClick={() => { setToolsOpen(false); onPaletteOpenChange(true); }}><Search aria-hidden="true"/><span>명령 검색</span></button>
                  <button type="button" onClick={() => { setToolsOpen(false); navigate('/settings'); }}><Settings aria-hidden="true"/><span>설정</span></button>
                </div>
              </PopoverContent>
            </Popover> : right}</div>
        </header>}
    {!detached && !compact && <div className="shell-rail" data-preview={preview || undefined} onPointerLeave={() => setPreview(false)}>
      {sidebarHidden && !preview && <div className="shell-edge" onPointerEnter={() => setPreview(true)}/>}
      <div className="shell-navigation">
        <aside className="shell-sidebar" aria-label="작업실 탐색" inert={sidebarHidden && !preview}>{sidebar}</aside>
        {!sidebarHidden && widths.sidebar}
      </div>
    </div>}
    {callTray}
    <div className="shell-body">
      <main id="main-content" tabIndex={-1} className="shell-sheet" data-fill={fill || undefined}>
        <CompactTitleSlot.Provider value={titleSlot}>
          <ChatIdentitySlot.Provider value={identitySlot}>
            <ChatNavigationSlot.Provider value={chatNavigationSlot}>{children}</ChatNavigationSlot.Provider>
          </ChatIdentitySlot.Provider>
        </CompactTitleSlot.Provider>
      </main>
      <BrowserDock resize={widths.dock} visible={!!dock} manual={dock?.manual}
        coding={dock ? dock.requested ?? coding ?? undefined : undefined}
        conversation={browserConversation} workActivity={workActivity} close={close} onWatch={setWatchingId}/>
    </div>
    {!desktop && <nav className="compact-dock" aria-label="주요 화면" data-hidden={hideDock || undefined}>
      {destinations.map(item => <button key={item.id} type="button" aria-current={item.sections.includes(section) ? 'page' : undefined} onClick={() => navigate(item.path)}>
        <span className="compact-dock__icon">
          <ObjectIcon name={item.icon} size={24}/>
          {item.id === 'work' && !item.sections.includes(section) && attentionCount > 0 && <span className="compact-dock__badge">{attentionCount}<span className="sr-only">개 확인 요청</span></span>}
        </span>
        <span>{item.label}</span>
      </button>)}
    </nav>}
    {desktop && !detached && <Dialog open={menuOpen} onOpenChange={setMenuOpen}>
      <DialogContent closeLabel="닫기" aria-describedby={undefined} className="shell-menu max-h-[86dvh] w-[min(340px,calc(100vw-24px))] p-0"
        onClick={event => { if ((event.target as Element).closest('button[aria-current], .ghost-navigation-item, .presence-row__main, .sidebar-group-link, .sidebar-group-action, .roster-context__destination')) setMenuOpen(false); }}>
        <DialogTitle className="sr-only">전체 메뉴</DialogTitle>
        <div className="flex max-h-[86dvh] flex-col">{sidebar}</div>
      </DialogContent>
    </Dialog>}
    <CommandPalette items={commands} search={searchCommands} open={paletteOpen} onOpenChange={onPaletteOpenChange}
      strings={{ ariaLabel: '명령', searchPlaceholder: 'Ghost, 화면, 맡긴 일, 확인 요청 검색…', emptyTitle: '일치하는 항목이 없습니다',
        emptyHint: '다른 이름이나 단어로 검색해 주세요.', closeLabel: '닫기',
        searching: '끝난 일 검색 중…', searchFailed: '끝난 일을 검색하지 못했습니다.' }}/>
  </div></BrowserDockContext.Provider>;
}
