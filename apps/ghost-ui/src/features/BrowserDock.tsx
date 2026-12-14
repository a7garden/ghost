import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { Globe, Maximize2, Minimize2, X } from 'lucide-react';
import { useHost } from '../host/context';
import { desktopInvoke, isDesktopShell } from '../host/desktop';
import { NativeBrowser } from './NativeBrowser';
import { BrowserWorkspace } from './BrowserLiveView';

export const BrowserDockContext = createContext<{
  visible: boolean;
  open(codingId?: string): void;
  close(): void;
  setCoding(id: string | null): void;
  setHandoff(handler: { toggle(): void } | null): void;
} | null>(null);
export const useBrowserDock = () => useContext(BrowserDockContext);

export function BrowserDock({ conversation, coding, visible, close }: { visible: boolean; conversation?: string; coding?: string; close(): void }) {
  const { client } = useHost();
  const [native, setNative] = useState<boolean | undefined>(() => isDesktopShell() ? undefined : false);
  const [automation, setAutomation] = useState(false);
  const remote = visible && (native === false || automation);
  useEffect(() => {
    if (visible && native === undefined) void desktopInvoke('browser_tab', { action: 'hide', key: '' })
      .then(() => setNative(true), () => setNative(false));
  }, [visible, native]);
  const [bound, setBound] = useState<{ session: string; id: string }>();
  const [error, setError] = useState('');
  const [wide, setWide] = useState(false);
  const panel = useRef<HTMLElement>(null);
  const id = coding ? bound?.session === coding ? bound.id : undefined : conversation;
  useEffect(() => {
    setError('');
    setBound(undefined);
    if (!remote || !coding) return;
    let current = true;
    void client.codingBrowser(coding).then(result => { if (current) setBound({ session: coding, id: result.conversationId }); })
      .catch(reason => { if (current) setError(reason instanceof Error ? reason.message : '브라우저를 열 수 없습니다.'); });
    return () => { current = false; };
  }, [client, coding, remote]);
  useEffect(() => {
    if (remote && id) panel.current?.querySelector<HTMLInputElement>('.browser-workspace input')?.focus({ preventScroll: true });
  }, [remote, id]);
  if (!visible && !native) return null;
  return <aside ref={panel} hidden={!visible} className="browser-dock" aria-label="브라우저" data-wide={wide || undefined}
    onKeyDown={event => { if (event.key === 'Escape' && !event.defaultPrevented && !event.nativeEvent.isComposing) { event.stopPropagation(); close(); } }}>
    <header><Globe size={16}/><strong>브라우저</strong>
      {native && <div className="browser-dock__modes">
        <button aria-pressed={!automation} onClick={() => setAutomation(false)}>내 탭</button>
        <button aria-pressed={automation} onClick={() => setAutomation(true)}>Ghost 화면</button>
      </div>}
      <button className="shell-icon-button browser-dock__expand" aria-label={wide ? '나란히 보기' : '브라우저 확장'} onClick={() => setWide(!wide)}>{wide ? <Minimize2/> : <Maximize2/>}</button>
      <button className="shell-icon-button" aria-label="브라우저 닫기" onClick={close}><X/></button>
    </header>
    {native && <NativeBrowser visible={visible && !automation}/>}
    {remote && (error ? <p role="alert">{error}</p> : id ? <BrowserWorkspace key={id} conversationId={id}/> : <p role="status">브라우저 연결 중…</p>)}
  </aside>;
}
