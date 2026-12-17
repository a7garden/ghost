import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { CircleCheck, KeyRound, Lock } from 'lucide-react';
import type { BrowserLoginShelf, LoginChoice, ShadeLogin } from '@ghost/contract';
import { Button, InlineError, Input } from '../ui';
import { useHost } from '../host/context';
import './HandoffPanel.css';

const SHELF_POLL_MS = 2000;
const FILLED_MS = 2500;

type Field = 'username' | 'password' | 'totp';
const fieldLabel: Record<Field, string> = { username: '아이디', password: '비밀번호', totp: '인증 코드' };

/** Where the handoff page lives, without the scheme; falls back to the text when the URL does not parse. */
export function handoffHost(url: string): string {
  try { return new URL(url).host; } catch { return url; }
}

/** The line under the login shelf, or null: what happened to the login the owner just completed. */
export function savedLine(saved: NonNullable<BrowserLoginShelf['saved']>): string {
  return `${saved.created ? '로그인 정보를 금고에 저장했어요' : '저장된 로그인으로 로그인했어요'} · ${saved.username || handoffHost(saved.origin)}${saved.shade ? ' · Shade에도 저장' : ''}`;
}

/** Why Shade offers nothing, in the owner's terms; null when Shade is ready or absent. */
export function shadeHint(shelf: BrowserLoginShelf): string | null {
  if (shelf.items.length > 0 || shelf.shade.items.length > 0) return null;
  const { state } = shelf.shade.status;
  return state === 'locked' ? 'Shade 잠금을 풀면 저장된 로그인을 쓸 수 있어요' : state === 'agent_off' ? 'Shade에서 에이전트 접근을 켜 주세요' : null;
}

/**
 * The page the owner is on while a Ghost waits: the saved logins for this very site, one tap per field into the
 * focused page field, Shade logins to bring along, and a line when the Host has saved the login the owner completed.
 * The shelf is metadata; typing a value goes Host → page and never through this component.
 */
function useLoginShelf(conversationId: string) {
  const { client } = useHost();
  const [shelf, setShelf] = useState<BrowserLoginShelf | null>(null);
  const [failed, setFailed] = useState(false);
  const [refreshTick, setRefreshTick] = useState(0);
  useEffect(() => {
    let disposed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      if (document.visibilityState === 'visible') {
        // The card works without the shelf: a Host without Shade, or a stream that has not started, is not an error here.
        try { const next = await client.browserLogin(conversationId); if (!disposed) { setShelf(next); setFailed(false); } }
        catch { if (!disposed) { setShelf(null); setFailed(true); } }
      }
      if (!disposed) timer = setTimeout(() => void tick(), SHELF_POLL_MS);
    };
    void tick();
    return () => { disposed = true; clearTimeout(timer); };
  }, [client, conversationId, refreshTick]);
  const refresh = useCallback(() => setRefreshTick(value => value + 1), []);
  return { shelf, refresh, failed };
}

function SaveLogin({ conversationId, origin, refresh, empty }: { conversationId: string; origin: string; refresh(): void; empty: boolean }) {
  const { client } = useHost();
  const [adding, setAdding] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    if (saving) return;
    setSaving(true); setError('');
    try {
      await client.saveBrowserLogin(conversationId, { origin, username: String(data.get('username')), password: String(data.get('password')) });
      form.reset(); setAdding(false); setSaved(true); refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '저장하지 못했어요.');
    } finally { setSaving(false); }
  };
  if (!adding) return <>
    {empty && !saved && <p className="handoff__hint">저장된 로그인이 없어요. 이 페이지에서 직접 로그인하거나 아래에서 추가하세요.</p>}
    {saved && <p role="status" className="handoff__saved"><CircleCheck size={15}/>금고에 저장했어요.</p>}
    <button type="button" className="browser-login__add" onClick={() => { setAdding(true); setSaved(false); setError(''); }}>로그인 추가</button>
  </>;
  return <form className="browser-login__form" onSubmit={submit} autoComplete="off">
    <p className="handoff__hint">Ghost가 이 사이트에서 쓸 수 있도록 금고에 저장합니다. 사이트에 바로 전송하지 않습니다.</p>
    <Input name="username" aria-label="저장할 아이디" placeholder="아이디 또는 이메일" required maxLength={512} spellCheck={false} autoCapitalize="off" autoComplete="off"/>
    <Input name="password" aria-label="저장할 비밀번호" placeholder="비밀번호" type="password" required maxLength={2000} autoComplete="new-password"/>
    {error && <InlineError>{error}</InlineError>}
    <div>
      <Button variant="ghost" type="button" disabled={saving} onClick={() => setAdding(false)}>취소</Button>
      <Button type="submit" disabled={saving}>{saving ? '저장 중…' : '금고에 저장'}</Button>
    </div>
  </form>;
}

/** Mounted only on demand. Closing the tab/shelf destroys any unsaved password. */
export function useBrowserLogins(conversationId: string, page?: string | null, tab?: string) {
  const [open, setOpen] = useState(false);
  const url = page && URL.canParse(page) ? new URL(page) : null;
  const origin = url?.protocol === 'https:' ? url.origin : null;
  useEffect(() => { setOpen(false); }, [conversationId, origin, tab]);
  return {
    button: origin && <button className="browser-live__icon" type="button" title="로그인 정보" aria-label="로그인 정보"
      aria-expanded={open} onClick={() => setOpen(value => !value)}><KeyRound size={16}/></button>,
    panel: open && origin && <section className="browser-login" aria-label="로그인 정보">
      <strong dir="ltr">{origin}</strong>
      <HandoffLoginShelf key={conversationId+origin+(tab ?? '')} conversationId={conversationId} busy={false} origin={origin}/>
    </section>,
  };
}

export function HandoffLoginShelf({ conversationId, busy, origin }: { conversationId: string; busy: boolean; origin?: string }) {
  const { client } = useHost();
  const { shelf, refresh, failed } = useLoginShelf(conversationId);
  const [filled, setFilled] = useState<Record<string, true>>({});
  const [working, setWorking] = useState<string | null>(null);
  const [error, setError] = useState('');
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  useEffect(() => () => { for (const timer of timers.current) clearTimeout(timer); }, []);

  const fill = async (item: LoginChoice, field: Field) => {
    const key = `${item.id}:${field}`;
    setWorking(key); setError('');
    try {
      await client.browserFill(conversationId, { itemId: item.id, field });
      setFilled(prev => ({ ...prev, [key]: true }));
      timers.current.push(setTimeout(() => setFilled(prev => { const { [key]: _done, ...rest } = prev; return rest; }), FILLED_MS));
    } catch (reason) { setError(reason instanceof Error ? reason.message : '입력하지 못했어요.'); }
    finally { setWorking(null); }
  };
  const bringIn = async (item: ShadeLogin) => {
    setWorking(`shade:${item.id}`); setError('');
    try { await client.importShadeLogin(conversationId, item.id); refresh(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Shade에서 가져오지 못했어요.'); }
    finally { setWorking(null); }
  };

  if (!shelf) return origin ? <p role="status">{failed ? '로그인 정보를 불러올 수 없어요.' : '로그인 확인 중…'}</p> : null;
  if (origin && origin !== shelf.origin) return <p role="status">현재 탭의 주소를 확인하고 있어요.</p>;
  const hint = shadeHint(shelf);
  return <>
    {shelf.items.length > 0 && <p className="handoff__hint">브라우저에서 입력할 칸을 누른 뒤, 아래에서 채울 값을 고르세요.</p>}
    {(shelf.items.length > 0 || shelf.shade.items.length > 0) && <ul className="handoff__logins" aria-label="이 사이트의 저장된 로그인">
      {shelf.items.map(item => <li key={item.id} className="handoff__login">
        <KeyRound size={14} aria-hidden="true"/>
        <span className="handoff__who">{item.username || item.title}</span>
        <span className="handoff__fields" role="group" aria-label={`${item.username || item.title} 입력`}>
          {([['username', Boolean(item.username)], ['password', item.hasPassword], ['totp', item.hasTotp]] as const).filter(([, has]) => has).map(([field]) => {
            const key = `${item.id}:${field}`;
            return <button key={field} type="button" className="handoff__chip" data-done={filled[key] || undefined}
              disabled={busy || working !== null} aria-label={`${item.username || item.title} ${fieldLabel[field]} 입력`}
              onClick={() => void fill(item, field)}>{filled[key] ? '입력함' : fieldLabel[field]}</button>;
          })}
        </span>
      </li>)}
      {shelf.shade.items.map(item => <li key={`shade:${item.id}`} className="handoff__login" data-source="shade">
        <KeyRound size={14} aria-hidden="true"/>
        <span className="handoff__who">{item.username || item.title}<span className="handoff__source">Shade</span></span>
        <span className="handoff__fields">
          <button type="button" className="handoff__chip" disabled={busy || working !== null} aria-label={`${item.username || item.title} Shade에서 가져오기`}
            onClick={() => void bringIn(item)}>{working === `shade:${item.id}` ? '가져오는 중…' : '가져오기'}</button>
        </span>
      </li>)}
    </ul>}
    {hint && !origin && <p className="handoff__hint"><Lock size={13} aria-hidden="true"/>{hint}</p>}
    {error && <InlineError>{error}</InlineError>}
    {origin && <SaveLogin conversationId={conversationId} origin={origin} refresh={refresh}
      empty={shelf.items.length === 0 && shelf.shade.items.length === 0}/>}
    {shelf.saved && (!origin || shelf.saved.origin === origin) && <p className="handoff__saved" role="status"><CircleCheck size={15} aria-hidden="true"/>{savedLine(shelf.saved)}</p>}
  </>;
}
