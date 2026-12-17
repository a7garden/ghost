import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { Globe, Maximize2, Minimize2, MousePointer2, X } from 'lucide-react';
import { useHost } from '../host/context';
import { desktopInvoke, isDesktopShell } from '../host/desktop';
import { AgentView } from './AgentView';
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

export function BrowserDock({ conversation, coding, workActivity, visible, close, onWatch }: {
  onWatch?(conversationId: string | undefined): void;
  visible: boolean; conversation?: string; coding?: string; workActivity?: string | null; close(): void;
}) {
  const { client } = useHost();
  const [native, setNative] = useState<{id:string}|null|undefined>(() => isDesktopShell() ? undefined : null);
  const [attached,setAttached] = useState<string>();
  const [previewPorts, setPreviewPorts] = useState<number[]>([]);
  const [watching, setWatching] = useState(false);
  const [checked,setChecked] = useState<{id:string;remote:boolean}>();
  useEffect(() => {
    if (visible && native === undefined) void desktopInvoke<{id:string}>('browser_tab', { action:'panel',key:'' })
      .then(result=>setNative(result?.id?result:null),()=>setNative(null));
  }, [visible,native]);
  const [bound, setBound] = useState<{ session: string; id: string }>();
  const [error, setError] = useState('');
  const [wide, setWide] = useState(false);
  const panel = useRef<HTMLElement>(null);
  const id = coding ? bound?.session === coding ? bound.id : undefined : conversation;
  // A work's agent can be observed, but owner navigation is always in a direct conversation.
  const watchId = coding || workActivity === undefined ? id : workActivity;
  useEffect(() => {
    onWatch?.(visible && watching ? watchId ?? undefined : undefined);
  }, [visible, watching, watchId, onWatch]);
  useEffect(()=>{
    if(!visible||!native||!id||watching)return;
    let active=true;
    void client.browserSessions().then(({sessions, previewPorts})=>{
      if(!active)return;
      setPreviewPorts(previewPorts ?? []);
      const current=sessions.find(s=>s.conversationId===id);
      setChecked({id,remote:!!current&&!current.embedded});
    },()=>{if(active)setChecked({id,remote:true})});
    return ()=>{active=false};
  },[visible,native,id,client,watching]);
  const local = !!native && !!id && (attached ? attached===id : checked?.id===id&&!checked.remote);
  const remote = visible && !watching && (native===null || !!native&&!local&&(!!attached||checked?.id===id));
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
    if (remote && id) panel.current?.querySelector<HTMLInputElement>('.browser-workspace input')?.focus({ preventScroll: true });
  }, [remote, id]);
  if (!visible && !native) return null;
  return <aside ref={panel} hidden={!visible} className="browser-dock" aria-label="브라우저" data-wide={wide || undefined}
    onKeyDown={event => { if (event.key === 'Escape' && !event.defaultPrevented && !event.nativeEvent.isComposing) { event.stopPropagation(); close(); } }}>
    <header>
      <div className="browser-dock__switch">
        <button type="button" aria-pressed={!watching} onClick={() => setWatching(false)}><Globe size={15}/>브라우저</button>
        <button type="button" aria-pressed={watching} onClick={() => setWatching(true)}><MousePointer2 size={15}/>Ghost 활동</button>
      </div>
      <button className="shell-icon-button browser-dock__expand" aria-label={wide ? '나란히 보기' : '브라우저 확장'} onClick={() => setWide(!wide)}>{wide ? <Minimize2/> : <Maximize2/>}</button>
      <button className="shell-icon-button" aria-label="브라우저 닫기" onClick={close}><X/></button>
    </header>
    {native && (attached || local) && <NativeBrowser panel={native.id} conversationId={(attached ?? id)!} onAttach={setAttached}
      previewPorts={attached ? [] : previewPorts} onPreview={() => setChecked({ id: id!, remote: true })}
      visible={visible && local && !watching}/>}
    {visible && watching && !error && (watchId ? <AgentView key={watchId} conversationId={watchId}/>
      : <p role="status">{watchId === null ? '아직 이 일을 시작하지 않았어요.' : '연결 중…'}</p>)}
    {visible && error && <p role="alert">{error}</p>}
    {remote && !error && (id ? <BrowserWorkspace key={id} conversationId={id} onClosed={() => setChecked({ id, remote: false })}/> : <p role="status">브라우저 연결 중…</p>)}
  </aside>;
}
