import { createContext, useContext, useEffect, useRef, useState } from 'react';
import type { BrowserInspection } from '@ghost/contract';
import { Check, Copy, MessageSquarePlus, X } from 'lucide-react';
import { useHost } from '../host/context';
import './BrowserInspector.css';

export const InspectionCoding = createContext<string | undefined>(undefined);
type Note = { target: string; text: string };

/** Delivery is synchronous and scoped. Never submit a draft, even if the
 * matching composer closed between selection and attachment. */
export function useBrowserNote(target: string | undefined, append: (text: string) => void) {
  useEffect(() => {
    if (!target) return;
    const receive = (event: Event) => {
      const { detail } = event as CustomEvent<Note>;
      if (event.defaultPrevented || target !== detail?.target) return;
      event.preventDefault();
      append(detail.text);
    };
    window.addEventListener('ghost:browser-note', receive);
    return () => window.removeEventListener('ghost:browser-note', receive);
  }, [target, append]);
}

export function BrowserInspector({ conversationId, frame, pointAt, close }: {
  conversationId: string; frame: { width: number; height: number };
  pointAt(x: number, y: number): { x: number; y: number } | null;
  close(): void;
}) {
  const { client } = useHost();
  const coding = useContext(InspectionCoding);
  const [element, setElement] = useState<BrowserInspection>();
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [copied, setCopied] = useState(false);
  const turn = useRef(0);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => { root.current?.focus({ preventScroll:true }); }, []);
  async function pick(x: number, y: number) {
    const point = pointAt(x,y);
    if (!point) return;
    const ticket = ++turn.current;
    setError(''); setCopied(false); setElement(undefined);
    try {
      const result = await client.browserInspect(conversationId, { ...frame, x: Math.floor(point.x), y: Math.floor(point.y) });
      if (ticket === turn.current) setElement(result);
    } catch (e) {
      if (ticket === turn.current) setError(e instanceof Error ? e.message : '요소를 확인하지 못했어요.');
    }
  }
  function attach(el: BrowserInspection) {
    const text = ['브라우저에서 선택한 요소: ' + el.selector,
      `화면 ${frame.width}×${frame.height} · 위치 (${el.x}, ${el.y}) · 크기 ${el.width}×${el.height}`,
      note.trim()].filter(Boolean).join('\n');
    const detail = { target: coding ? 'code:' + coding : 'chat:' + conversationId, text };
    if (window.dispatchEvent(new CustomEvent<Note>('ghost:browser-note', { detail, cancelable:true })))
      setError('해당 대화의 입력란이 닫혀 있어요. 선택자를 복사할 수 있습니다.');
    else close();
  }
  const el = element;
  return <div className="browser-inspector" tabIndex={-1} ref={root} onKeyDown={event => {
    event.stopPropagation();
    if (event.key === 'Escape' && !event.nativeEvent.isComposing) close();
  }} onKeyUp={e=>e.stopPropagation()} onWheel={e=>e.stopPropagation()}>
    <div className="browser-inspector__pick" onClick={event => void pick(event.clientX,event.clientY)}/>
    {el && <svg style={{ position:'absolute', inset:0, width:'100%', height:'100%', pointerEvents:'none' }}
      viewBox={`0 0 ${frame.width} ${frame.height}`} aria-hidden="true">
      <rect x={el.x} y={el.y} width={el.width} height={el.height} fill="var(--ghost-signal-ink)" fillOpacity=".14"
        stroke="var(--ghost-signal-ink)" strokeWidth="2" vectorEffect="non-scaling-stroke"/>
    </svg>}
    <div className="browser-inspector__panel">
      <header>
        <strong>{el ? `${el.width} × ${el.height} px` : '화면에서 요소를 선택하세요'}</strong>
        {el && <button type="button" aria-label="선택자 복사" onClick={()=>void navigator.clipboard.writeText(el.selector)
          .then(()=>setCopied(true),()=>setError('선택자를 직접 복사해 주세요.'))}>{copied ? <Check size={16}/> : <Copy size={16}/>}</button>}
        <button type="button" aria-label="요소 선택 종료" onClick={close}><X size={16}/></button>
      </header>
      {el && <>
        <code dir="ltr">{el.selector}</code>
        <details><summary>스타일 · 네트워크 · 성능</summary>
          <p>{el.display} · 글자 {el.fontSize}px · 안쪽 여백 {el.padding.join(' ')}px</p>
          <p>글자색 {el.color || '—'} · 배경 {el.background || '—'}</p>
          <p>리소스 {el.requests}개 · HTTP 오류 {el.failures}개 · {Math.round(el.transferred/1024)} KiB · 로드 {el.load || '—'} ms</p>
        </details>
        <form onSubmit={event => { event.preventDefault(); attach(el); }}>
          <input value={note} aria-label="요소 주석" placeholder="이 요소에 대한 요청" maxLength={2000} onChange={event => setNote(event.target.value)}/>
          <button type="submit"><MessageSquarePlus size={16}/>{coding ? '지시에 추가' : '대화에 추가'}</button>
        </form>
      </>}
      {error && <p role="alert">{error}</p>}
    </div>
  </div>;
}
