import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { Maximize2, Minimize2, X } from 'lucide-react';
import { useHost } from '../host/context';
import { desktopInvoke, isDesktopShell } from '../host/desktop';
import { AgentView, useAgentActivity } from './AgentView';
import { InspectionCoding } from './BrowserInspector';
import { NativeBrowser } from './NativeBrowser';
import { BrowserWorkspace } from './BrowserLiveView';

export const BrowserDockContext = createContext<{
  visible: boolean;
  watchingId?: string;
  open(codingId?: string): void;
  close(): void;
  setCoding(id: string | null): void;
  setHandoff(handler: { toggle(): void } | null): void;
} | null>(null);
export const useBrowserDock = () => useContext(BrowserDockContext);

export function BrowserDock({ conversation, coding, workActivity, visible, manual = false, resize, close, onWatch }: {
  manual?: boolean; resize: ReactNode;
  onWatch?(conversationId: string | undefined): void;
  visible: boolean; conversation?: string; coding?: string; workActivity?: string | null; close(): void;
}) {
  const { client } = useHost();
  const [native, setNative] = useState<{id:string; blank?:string}|null|undefined>(() => isDesktopShell() ? undefined : null);
  const [attached,setAttached] = useState<string>();
  const [previewPorts, setPreviewPorts] = useState<number[]>([]);
  const label = '작업 화면';
  const [tabBar, setTabBar] = useState<HTMLDivElement | null>(null);
  const [revision, setRevision] = useState(0);
  const [checked,setChecked] = useState<{id:string;remote:boolean; tab?:string; previewPort?:number}>();
  const [bound, setBound] = useState<{ session: string; id: string }>();
  const [error, setError] = useState('');
  const [wide, setWide] = useState(false);
  const panel = useRef<HTMLElement>(null);
  const id = coding ? bound?.session === coding ? bound.id : undefined : conversation;
  // A work's agent can be observed, but owner navigation is always in a direct conversation.
  const watchId = coding || workActivity === undefined ? id : workActivity;
  const scope = visible ? watchId ?? undefined : undefined;
  const activity = useAgentActivity(scope);
  const [owner, setOwner] = useState(manual);
  const [target, setTarget] = useState({ scope, manual, visible });
  if (target.scope !== scope || target.manual !== manual || target.visible !== visible) {
    setTarget({ scope, manual, visible });
    setOwner(manual);
  }
  const available = !!scope && !!(activity.source || activity.transfer);
  // A live handoff takes precedence over a manual dock. Opening it here
  // doesn't bypass the ledger's device-local "직접 조작" step.
  const shared = !!id && attached === id && scope === id && activity.source === 'browser';
  const watching = available && ((!owner && !shared) || !!activity.transfer);
  useEffect(() => {
    onWatch?.(scope);
  }, [scope, onWatch]);
  useEffect(() => {
    if (native !== undefined) return;
    let active = true;
    // Prepare only about:blank. Ghost can then open its first authorized URL
    // without the owner first opening the dock or sharing a cookie checkpoint.
    void (async () => {
      const shell = await desktopInvoke<{id:string}>('browser_tab', { action:'panel',key:'' });
      if (!active || !shell?.id) return null;
      const state = await client.browserPanel(shell.id);
      if (!active || state.conversationId) return shell;
      await desktopInvoke('browser_tab', {action:'prepare', key:state.tab});
      if (active) await client.browserPanel(shell.id, state.tab);
      return { ...shell, blank: state.tab };
    })().then(result => { if (active) setNative(result); }, () => { if (active) setNative(null); });
    return () => { active = false; };
  }, [native, client]);
  useEffect(()=>{
    if(!visible || !native || !id || attached || activity.transfer)return;
    let active=true;
    void Promise.all([client.browserSessions(), client.browserPanel(native.id)]).then(([{sessions, previewPorts}, panel])=>{
      if(!active)return;
      setPreviewPorts(previewPorts ?? []);
      const current=sessions.find(s=>s.conversationId===id);
      if (panel.conversationId === id) {
        setChecked({ id, remote:false, tab:panel.tab, previewPort:panel.previewPort });
        setAttached(id);
      } else setChecked({id,remote:!!current || !!panel.conversationId});
    },()=>{if(active)setChecked({id,remote:true})});
    return ()=>{active=false};
  },[visible,native,id,client,watching,attached,activity.source,activity.transfer,revision]);
  const local = !!native && !!id && (attached ? attached===id : checked?.id===id&&!checked.remote);
  const remote = visible && (native===null || !!native&&!local&&(!!attached||checked?.id===id));
  useEffect(() => {
    setError('');
    setBound(undefined);
    if (!visible || !coding) return;
    let current = true;
    void client.codingBrowser(coding).then(result => { if (current) setBound({ session: coding, id: result.conversationId }); })
      .catch(reason => { if (current) setError(reason instanceof Error ? reason.message : '브라우저를 열 수 없습니다.'); });
    return () => { current = false; };
  }, [client, coding, visible]);
  useEffect(() => {
    if (remote && !watching && id) panel.current?.querySelector<HTMLInputElement>('.browser-workspace input')?.focus({ preventScroll: true });
  }, [remote, id, watching]);
  const claim = (event: { target: EventTarget }) => {
    if (!watching && event.target instanceof Element && event.target.closest('.native-browser, .native-tabs, .browser-workspace, .browser-live__bar')) setOwner(true);
  };
  if (!visible && !native) return null;
  return <InspectionCoding.Provider value={coding}><aside ref={panel} hidden={!visible} className="browser-dock" aria-label={label} data-wide={wide || undefined}
    onPointerDownCapture={claim} onKeyDownCapture={claim} onInput={claim}
    onKeyDown={event => { if (event.key === 'Escape' && !event.defaultPrevented && !event.nativeEvent.isComposing) { event.stopPropagation(); close(); } }}>
    {!wide && resize}
    <header>
      <div className="browser-dock__title" ref={setTabBar}>
        {(watching || !local) && <strong>{watching ? 'Ghost 활동' : label}</strong>}
      </div>
      {available && !shared && !(watching && activity.transfer) && <button type="button" className="browser-dock__switch"
        onClick={() => setOwner(watching)}>{watching ? '브라우저 열기' : 'Ghost 활동 보기'}</button>}
      <button className="shell-icon-button browser-dock__expand" aria-label={wide ? '나란히 보기' : `${label} 확장`} onClick={() => setWide(!wide)}>{wide ? <Minimize2/> : <Maximize2/>}</button>
      <button className="shell-icon-button" aria-label={`${label} 닫기`} onClick={close}><X/></button>
    </header>
    {native && (attached || local) && <NativeBrowser key={checked?.tab ?? attached ?? id} tabBar={tabBar}
      standby={native.blank} existing={checked?.tab} previewPort={checked?.previewPort}
      onRetire={() => { setAttached(undefined); setNative(null); setChecked(undefined); }} panel={native.id} conversationId={(attached ?? id)!} onAttach={setAttached}
      previewPorts={attached ? [] : previewPorts} onPreview={() => setChecked({ id: id!, remote: true })}
      visible={visible && local && !watching}/>}
    {watching && scope && !error && <AgentView key={`activity:${scope}`} conversationId={scope} activity={activity}/>}
    {scope && !watching && activity.connection && activity.connection !== '연결 중…' &&
      <p role="status" className="browser-dock__notice">Ghost 활동 · {activity.connection}</p>}
    {visible && error && <p role="alert">{error}</p>}
    {remote && !error && (id ? <BrowserWorkspace nativeAvailable={isDesktopShell()} toolbar={tabBar} paused={watching} key={id} conversationId={id} onClosed={() => {setChecked(undefined); setRevision(n => n + 1);}}/> : <p role="status">브라우저 연결 중…</p>)}
  </aside></InspectionCoding.Provider>;
}
