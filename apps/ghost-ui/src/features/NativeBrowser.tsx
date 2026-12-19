import { developmentAddress, PreviousTabs, resumeSessionCookies, WindowChoice } from './PreviousTabs';
import { BrowserLiveView } from './BrowserLiveView';
import { ArrowLeft, ArrowRight, Globe, MousePointerSquareDashed, Plus, RotateCw, Search, X } from 'lucide-react';
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react';
import { desktopInvoke } from '../host/desktop';
import { useHost } from '../host/context';
import { BrowserSearch, webDestination, type SearchHit } from './BrowserSearch';
import { useBrowserLogins } from './BrowserLogins';
import { browserStatus } from './browserStatus';
import { createPortal } from 'react-dom';
import { Popover, PopoverContent, PopoverTrigger } from '../ui';
import './NativeBrowser.css';

type Status = { statusEvents?: boolean; url: string | null; title: string | null; loading: boolean; back: boolean; forward: boolean; error: string | null };
type Tab = { key: string; previous?: string; page?: Status; draft?: string; hits?: SearchHit[]; error?: string };
const fresh = (): Tab => ({ key: crypto.randomUUID() });
const invoke = (key: string, action: string, args?: Record<string, unknown>) => desktopInvoke<Status | null>('browser_tab', { key, action, ...args });

/** The main Mac panel uses a native CEF child. React draws only the browser chrome. */
export function NativeBrowser({ tabBar, visible, panel, conversationId, onAttach, previewPorts, onPreview,
  standby, existing, previewPort, onRetire, handoff = false }: {
  standby?: string; existing?: string; previewPort?: number; onRetire(): void; handoff?: boolean;
  tabBar: HTMLElement | null; visible: boolean; panel: string; conversationId: string; onAttach(id: string): void; previewPorts: number[]; onPreview(): void;
}) {
  const {client}=useHost();
  const opening=useRef(false);
  const [busy,setBusy]=useState(false);
  const [separate, setSeparate] = useState(false);
  const [tools, setTools] = useState(false);
  const [inspectKey, setInspectKey] = useState<string>();
  const [preview, setPreview] = useState(!!previewPort);
  const [tabs, setTabs] = useState<Tab[]>(() => existing ? [{
    key: existing, page: { url:null, title:null, loading:true, back:false, forward:false, error:null },
  }] : [standby ? { key: standby } : fresh()]);
  const [index, setIndex] = useState(0);
  const tab = tabs[index] ?? tabs[0];
  const { key, page } = tab;
  const [preparing, setPreparing] = useState<string | null>(null);
  const inspecting = !!page && !tab.hits && inspectKey === key && visible;
  const presenting = !inspecting && (preparing === key || (!!page && !tab.hits));
  const empty = !tabs.some(t=>t.page);
  useEffect(() => { setInspectKey(undefined); }, [key,visible]);
  const logins = useBrowserLogins(conversationId, visible && presenting && !preview && !handoff ? page?.url : null, key);
  const [showTabs, setShowTabs] = useState(false);
  const canvas = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const active = useRef(key);
  active.current = key;
  function patch(id: string, next: Partial<Tab>) {
    setTabs(items => items.map(item => item.key === id ? { ...item, ...next } : item));
  }
  async function search(query: string) {
    if (opening.current) return;
    opening.current = true;
    setBusy(true);
    try {
      const hits = await client.browserSearch(conversationId, query);
      patch(key, { hits, error: undefined });
    } catch (reason) { patch(key, { error: String(reason) }); }
    finally { opening.current = false; setBusy(false); }
  }
  async function command(action: string, url?: string) {
    try {
      if (action==='open'&&url) {
        if(opening.current)return;
        opening.current=true;
        setBusy(true);
        try {
          setInspectKey(undefined);
          const dev = developmentAddress(url);
          if (empty && (separate || (dev && tools))) {
            await client.browserOpen(conversationId, url, { nativeWindow: true, openDevTools: dev && tools, resumeCookies: !dev && resumeSessionCookies() });
            onPreview();
            return;
          }
          if (!page) {
            await invoke(key, 'prepare');
            // The standby may just have been claimed by another conversation.
            // Do not show it until Host has verified the binding.
            if (key !== standby) setPreparing(key);
          }
          await client.browserOpen(conversationId, url, { embedded: panel, tab: key, resumeCookies: !dev && resumeSessionCookies() });
          if (dev) {
            setPreview(true);
            setTabs(items => items.filter(item => item.key === key));
            setIndex(0);
          }
          onAttach(conversationId);
          const status = await invoke(key, 'status');
          if (status) patch(key, { page: status, previous: undefined, hits: undefined, draft: undefined, error: undefined });
        } finally {opening.current=false;setBusy(false);setPreparing(null);}
        return;
      }
      const result = await invoke(key, action);
      if (result) patch(key, { page: result, hits: undefined, draft: undefined, error: undefined });
    } catch (reason) { patch(key, { error: String(reason) }); }
  }
  async function select(i:number) {
    if (opening.current || i===index) return;
    if (!tabs[i].page) { setIndex(i);return; }
    opening.current=true;
    setBusy(true);
    try {
      await client.browserSelect(conversationId,panel,tabs[i].key);
      setIndex(i);
    } catch(reason) { patch(key,{error:String(reason)}); }
    finally {opening.current=false;setBusy(false);}
  }
  function add() {
    if (preview || tabs.length >= 12 || opening.current) return;
    setShowTabs(false);
    setTabs([...tabs, fresh()]);
    setIndex(tabs.length);
  }
  async function close(i: number) {
    if(opening.current)return;
    const rest = tabs.filter((_, j) => j !== i);
    const next=Math.max(0, Math.min(rest.length - 1, index - Number(i < index)));
    opening.current=true;
    setBusy(true);
    try {
      if (preview) {
        await client.closePreview(conversationId);
        onRetire();
        return;
      }
      if(i===index&&rest[next]?.page)await client.browserSelect(conversationId,panel,rest[next].key);
      // A rejected first navigation may already have allocated a blank view.
      if(tabs[i].page) await invoke(tabs[i].key,'close');
      else if (tabs[i].key !== standby) await invoke(tabs[i].key,'close').catch(()=>{});
      setTabs(rest.length ? rest : [fresh()]);
      setIndex(next);
    } catch(reason){patch(key,{error:String(reason)});}
    finally {opening.current=false;setBusy(false);}
  }
  const shortcut = useEffectEvent((key: string) => {
    if (!visible || handoff) return;
    if (key === 'l') { setShowTabs(false); field.current?.focus(); field.current?.select(); }
    if (key === 't') add();
    if (key === 'w') close(index);
    if (key === 'r' && page) void command('reload');
    if (key === '=' && page) void command('larger');
    if (key === '-' && page) void command('smaller');
    if (key === '0' && page) void command('actual');
    if (key === '[' && page?.back) void command('back');
    if (key === ']' && page?.forward) void command('forward');
  });
  useEffect(() => {
    const native = (e: Event) => shortcut((e as CustomEvent<string>).detail);
    const local = (e: KeyboardEvent) => {
      if (!e.metaKey || e.altKey || e.shiftKey || e.ctrlKey || !['l', 't', 'w', 'r', '[', ']', '=', '-', '0'].includes(e.key)) return;
      if (!(e.target instanceof Element) || !e.target.closest('.native-browser, .native-tabs')) return;
      e.preventDefault();
      shortcut(e.key);
    };
    window.addEventListener('ghost:browser-key', native);
    window.addEventListener('keydown', local, true);
    return () => { window.removeEventListener('ghost:browser-key', native); window.removeEventListener('keydown', local, true); };
  }, []);
  useEffect(() => {
    const dispose = () => { void invoke('', 'dispose').catch(() => {}); };
    window.addEventListener('pagehide', dispose);
    return () => window.removeEventListener('pagehide', dispose);
  }, []);
  const pageReady = !!page;
  const watchReady = useRef<(() => void) | null>(null);
  useLayoutEffect(() => {
    if (pageReady) watchReady.current?.();
  }, [pageReady]);
  useLayoutEffect(() => {
    if (!visible) return;
    setShowTabs(false);
    if (!presenting) {
      if (!tab.hits && !inspecting) field.current?.focus();
      return;
    }
    const element = canvas.current;
    if (!element) return;
    let alive = true;
    let last = '';
    const watcher = browserStatus(() => invoke(key, 'status'), status => {
      if (active.current !== key) return;
      setTabs(items => items.map(item => item.key !== key || JSON.stringify(item.page) === JSON.stringify(status) ? item : { ...item, page: status }));
    });
    // The prepared CEF view is already visible. Enabling status notifications
    // after navigation must not hide, detach and show that same view again.
    let ready = pageReady;
    watchReady.current = () => {
      ready = true;
      watcher.show(last !== 'hidden');
    };
    const position = () => {
      if (!alive) return;
      const box = element.getBoundingClientRect();
      const rect = [box.left, box.top, box.width, box.height];
      const covered = document.hidden || !box.width || !box.height || !!document.querySelector('[aria-modal="true"],dialog[open],[data-radix-popper-content-wrapper]');
      const stamp = covered ? 'hidden' : rect.join(':');
      if (last === stamp) return;
      last = stamp;
      void invoke(key, covered ? 'hide' : 'show', { rect }).catch(reason => { if (alive) patch(key, { error: String(reason) }); });
      watcher.show(!covered && ready);
    };
    const resize = new ResizeObserver(position);
    resize.observe(element);
    const overlays = new MutationObserver(position);
    overlays.observe(document.body, { childList: true, subtree: true, attributeFilter: ['open', 'aria-modal'] });
    document.addEventListener('visibilitychange', position);
    window.addEventListener('resize', position);
    window.addEventListener('ghost:browser-status', watcher.refresh);
    position();
    return () => {
      alive = false;
      watchReady.current = null;
      window.removeEventListener('ghost:browser-status', watcher.refresh);
      watcher.dispose();
      resize.disconnect(); overlays.disconnect();
      window.removeEventListener('resize', position);
      document.removeEventListener('visibilitychange', position);
      void invoke(key, 'hide').catch(() => {});
    };
  }, [key, visible, presenting, Boolean(tab.hits), tabBar]);
  const error = tab.error || page?.error;
  if (handoff) return <div className="native-browser">
    {error && <p role="alert">{error}</p>}
    <div className="native-viewport" ref={canvas}/>
  </div>;
  return <div className="native-browser" hidden={!visible} onKeyDown={event => {
    if (event.key !== 'Escape' || event.nativeEvent.isComposing || (!tab.hits && (tab.draft === undefined || event.target !== field.current))) return;
    event.stopPropagation();
    if (!busy) patch(key, { draft: undefined, hits: undefined, error: undefined });
  }}>
    {visible && tabBar && createPortal(<div className="native-tabs">
      <Popover open={showTabs} onOpenChange={setShowTabs}>
        <PopoverTrigger asChild><button className="native-count" aria-label={`탭 목록 ${tabs.length}개`} title={page?.title || '탭 목록'}><span>{tabs.length}</span></button></PopoverTrigger>
        <PopoverContent aria-label="브라우저 탭" className="native-tab-menu">
      <div role="tablist" aria-label="브라우저 탭" aria-orientation="vertical">
        {tabs.map((item, i) => {
          const title = item.page?.title || item.page?.url || item.previous || '새 탭';
          return <div key={item.key} className="native-tab" data-selected={i === index || undefined}>
            <button role="tab" aria-selected={i === index} title={title} disabled={busy} onClick={() => { setShowTabs(false); void select(i); }}><Globe size={13}/><span>{title}</span></button>
            <button aria-label={preview ? '보기 종료' : `${title} 닫기`} title={preview ? '보기 종료' : undefined} onClick={() => close(i)}><X size={13}/></button>
          </div>;
        })}
      </div>
        </PopoverContent>
      </Popover>
      {!preview && <button aria-label="새 탭 열기" title="새 탭 · ⌘T" disabled={tabs.length >= 12} onClick={add}><Plus size={17}/></button>}
    <form className="native-address" aria-busy={busy} onSubmit={event => {
      event.preventDefault();
      const url = webDestination(field.current?.value ?? '');
      if (url === null) void search(field.current!.value.trim());
      else if (url) void command('open', url);
    }}>
      {page && <>
        <button type="button" aria-label="뒤로" disabled={!page.back} onClick={() => void command('back')}><ArrowLeft size={17}/></button>
        <button type="button" aria-label="앞으로" disabled={!page.forward} onClick={() => void command('forward')}><ArrowRight size={17}/></button>
        <button type="button" aria-label={page.loading ? '로드 중지' : '새로고침'} onClick={() => void command(page.loading ? 'stop' : 'reload')}>{page.loading ? <X size={16}/> : <RotateCw size={16}/>}</button>
      </>}
      <label><Search size={16}/><input key={key} ref={field} aria-label="웹 주소" autoComplete="off" spellCheck={false} placeholder="웹 검색 또는 주소 입력" value={tab.draft ?? page?.url ?? tab.previous ?? ''}
        onFocus={event => event.currentTarget.select()} onChange={event => patch(key, { draft: event.target.value })}/>
        <button type="submit" disabled={busy} aria-label="이동"><ArrowRight size={16}/></button></label>
      {logins.button}
      {page && !tab.hits && <button type="button" aria-label="요소 선택" aria-pressed={inspecting} title="요소 선택"
        onClick={()=>setInspectKey(inspecting ? undefined : key)}><MousePointerSquareDashed size={16}/></button>}
    </form>
    </div>, tabBar)}
    {logins.panel}
    {error && <p role="alert">{error}</p>}
    {tab.previous && !preparing && !tab.hits && <div className="preview-links">
      <button type="button" disabled={busy} onClick={()=>void command('open', tab.previous)}>이 탭 열기</button>
    </div>}
    {empty && tabs.length === 1 && !tab.previous && !preparing && !tab.hits && !busy && visible && <PreviousTabs conversationId={conversationId}
      open={url=>void command('open',url)}
      restore={separate ? undefined : urls=>{ setTabs(urls.map(previous=>({...fresh(),previous}))); setIndex(0); }}/>}
    {empty && !tab.hits && !preparing && !tab.previous && <WindowChoice value={tab.draft ?? ''} separate={separate}
      setSeparate={setSeparate} tools={tools} setTools={setTools}/>}
    {inspecting && <BrowserLiveView conversationId={conversationId} embedded observe onInspectEnd={()=>setInspectKey(undefined)}/>}
    {empty && !inspecting && !presenting && !tab.hits && previewPorts.length > 0 && <div className="preview-links">개발 서버
      {previewPorts.map(port => <button key={port} disabled={busy} onClick={() => void command('open', 'http://127.0.0.1:' + port)}>localhost:{port}</button>)}
    </div>}
    {presenting ? <div className="native-viewport" ref={canvas}/> : tab.hits && <BrowserSearch hits={tab.hits} busy={busy} open={url => void command('open', url)}
      close={() => patch(key, { hits: undefined, draft: undefined })}/>}
  </div>;
}
