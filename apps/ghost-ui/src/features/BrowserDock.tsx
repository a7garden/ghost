import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { Globe, Maximize2, Minimize2, X } from 'lucide-react';
import { useHost } from '../host/context';
import { BrowserWorkspace } from './BrowserLiveView';

export const BrowserDockContext = createContext<{
  visible: boolean;
  open(codingId?: string): void;
  close(): void;
  setCoding(id: string | null): void;
  setHandoff(handler: { toggle(): void } | null): void;
} | null>(null);
export const useBrowserDock = () => useContext(BrowserDockContext);

export function BrowserDock({ conversation, coding, close }: { conversation?: string; coding?: string; close(): void }) {
  const { client } = useHost();
  const [bound, setBound] = useState<string>();
  const [error, setError] = useState('');
  const [wide, setWide] = useState(false);
  const panel = useRef<HTMLElement>(null);
  const id = coding ? bound : conversation;
  useEffect(() => {
    if (!coding) return;
    let current = true;
    void client.codingBrowser(coding).then(result => { if (current) setBound(result.conversationId); })
      .catch(reason => { if (current) setError(reason instanceof Error ? reason.message : '브라우저를 열 수 없습니다.'); });
    return () => { current = false; };
  }, [client, coding]);
  useEffect(() => {
    if (id) panel.current?.querySelector('input')?.focus({ preventScroll: true });
  }, [id]);
  return <aside ref={panel} className="browser-dock" aria-label="브라우저" data-wide={wide || undefined}
    onKeyDown={event => { if (event.key === 'Escape' && !event.defaultPrevented && !event.nativeEvent.isComposing) { event.stopPropagation(); close(); } }}>
    <header><Globe size={16}/><strong>브라우저</strong>
      <button className="shell-icon-button browser-dock__expand" aria-label={wide ? '나란히 보기' : '브라우저 확장'} onClick={() => setWide(!wide)}>{wide ? <Minimize2/> : <Maximize2/>}</button>
      <button className="shell-icon-button" aria-label="브라우저 닫기" onClick={close}><X/></button>
    </header>
    {error ? <p role="alert">{error}</p> : id ? <BrowserWorkspace key={id} conversationId={id}/> : <p role="status">브라우저 연결 중…</p>}
  </aside>;
}
