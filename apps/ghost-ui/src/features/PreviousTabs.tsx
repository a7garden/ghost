import { useEffect, useState } from 'react';
import { useHost } from '../host/context';

export const developmentAddress = (value: string) => /^(?:http:\/\/)?(?:localhost|127\.0\.0\.1):[0-9]+(?:[/?#]|$)/i.test(value.trim());

const cookiePreference = 'ghost.browser.resumeCookies';
export function resumeSessionCookies() {
  try { return localStorage.getItem(cookiePreference) !== 'no'; } catch { return false; }
}
export function setResumeSessionCookies(enabled: boolean) {
  localStorage.setItem(cookiePreference, enabled ? 'yes' : 'no');
}

export function WindowChoice({ value, separate, setSeparate, tools, setTools }: {
  value: string; separate: boolean; setSeparate(value: boolean): void; tools: boolean; setTools(value: boolean): void;
}) {
  return <>
    <label className="browser-choice"><input type="checkbox" checked={separate} onChange={e=>{
      setSeparate(e.target.checked);
      if (!e.target.checked) setTools(false);
    }}/>독립 Chromium 창에서 열기</label>
    {separate && developmentAddress(value) && <label className="browser-choice"><input type="checkbox" checked={tools} onChange={e=>setTools(e.target.checked)}/>독립 창에 개발자 도구도 열기</label>}
  </>;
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
