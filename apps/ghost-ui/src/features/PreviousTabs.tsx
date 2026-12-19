import { useEffect, useState } from 'react';
import { useHost } from '../host/context';

export const developmentAddress = (value: string) => /^(?:http:\/\/)?(?:localhost|127\.0\.0\.1):[0-9]+(?:[/?#]|$)/i.test(value.trim());

export function useSessionCookies(conversationId: string) {
  const key = 'ghost.browser.resumeCookies.' + conversationId;
  const [enabled, setEnabled] = useState(() => {
    try { return localStorage.getItem(key) === 'yes'; } catch { return false; }
  });
  function change(value: boolean) {
    setEnabled(value);
    try {
      if (value) localStorage.setItem(key, 'yes');
      else localStorage.removeItem(key);
    } catch { /* This window can still opt in without persistent preferences. */ }
  }
  return { enabled, choice: <label className="browser-choice">
    <input type="checkbox" checked={enabled} onChange={e=>change(e.target.checked)}/>
    이 대화에서 세션 쿠키 24시간 유지
  </label> };
}

export function WindowChoice({ value, separate, setSeparate, tools, setTools }: {
  value: string; separate: boolean; setSeparate(value: boolean): void; tools: boolean; setTools(value: boolean): void;
}) {
  return developmentAddress(value)
    ? <label className="browser-choice"><input type="checkbox" checked={tools} onChange={e=>setTools(e.target.checked)}/>독립 창에 개발자 도구도 열기</label>
    : <label className="browser-choice"><input type="checkbox" checked={separate} onChange={e=>setSeparate(e.target.checked)}/>독립 Chromium 창에서 열기</label>;
}

/** Restoring a strip must not perform an unsolicited navigation. */
export function PreviousTabs({ conversationId, restore, open }: {
  conversationId: string; restore?(tabs: string[]): void; open(url: string): void;
}) {
  const { client } = useHost();
  const [tabs, setTabs] = useState<string[]>([]);
  useEffect(() => {
    let current = true;
    void client.previousBrowserTabs(conversationId).then(result => {
      if (current && Array.isArray(result.tabs)) setTabs(result.tabs);
    }).catch(()=>{}); // Older Hosts do not expose a checkpoint.
    return () => { current = false; };
  }, [client, conversationId]);
  if (!tabs.length) return null;
  return <div className="preview-links">
    {restore ? <button type="button" onClick={()=>restore(tabs)}>이전 탭 {tabs.length}개 복원</button> : '이전 탭'}
    {!restore && tabs.map((url,i)=><button type="button" key={i} onClick={()=>open(url)}>{url}</button>)}
  </div>;
}
