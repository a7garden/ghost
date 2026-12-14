import { useRef, useState } from 'react';
import { SquarePen } from 'lucide-react';
import type { Conversation, Ghost } from '@ghost/contract';
import { useHost, useOptionalHost } from '../host/context';
import { Button, InlineError, Input } from '../ui';

/** A title is owner-authored, never copied from a potentially private first message. */
export function RenameConversation({ row, ghost, onSaved, onCancel }: {
  row: Conversation; ghost: Ghost; onSaved(): void; onCancel(): void;
}) {
  const { client } = useHost();
  const [original] = useState(row.title);
  const [value, setValue] = useState(original === ghost.name ? '' : original);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const title = value.trim();
  const changedElsewhere = row.title !== original && row.title !== title;
  const canSave = Boolean(title) && title !== original && title !== ghost.name && !changedElsewhere && !busy;
  const save = async () => {
    if (!canSave) return;
    setBusy(true);
    setError('');
    try {
      await client.send({ type: 'conversation.update', conversationId: row.id, title });
      onSaved();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '대화 이름을 저장하지 못했습니다.');
      setBusy(false);
    }
  };
  return <form className="conversation-menu__edit" onSubmit={event => { event.preventDefault(); void save(); }}>
    <label>대화 이름
      <Input className="h-11 text-base" autoFocus onFocus={e => e.currentTarget.select()} value={value} onChange={e => setValue(e.target.value)}
        disabled={busy} required maxLength={256} placeholder="예: 주간 보고 초안"/>
    </label>
    {title === ghost.name && <InlineError>Ghost의 이름과 다른 이름을 적어 주세요.</InlineError>}
    {(changedElsewhere || error) && <InlineError>{changedElsewhere ? '대화 이름이 바뀌었습니다. 다시 열어 확인해 주세요.' : error}</InlineError>}
    <footer>
      <Button type="button" variant="ghost" disabled={busy} onClick={onCancel}>취소</Button>
      <Button type="submit" disabled={!canSave}>{busy ? '저장 중…' : '저장'}</Button>
    </footer>
  </form>;
}

/** Keep the request ID on a retry, including a lost response after creation. */
export function useNewConversation(navigate: (path: string) => void) {
  const host = useOptionalHost();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const request = useRef<string>(undefined);
  const start = async () => {
    if (busy || !host) return;
    const origin = location.hash;
    request.current ??= crypto.randomUUID();
    setBusy(true);
    setError('');
    try {
      const { conversationId } = await host.client.send<{ conversationId: string }>({ type: 'conversation.create' }, request.current);
      if (!host.store.get().state?.conversations.some(row => row.id === conversationId)) await host.store.refresh();
      request.current = undefined;
      if (location.hash === origin) navigate(`/?conversation=${encodeURIComponent(conversationId)}`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '대화를 열지 못했습니다.');
    } finally { setBusy(false); }
  };
  return { start, busy, error, host };
}

export function NewConversation({ navigate, iconOnly = false }: { navigate(path: string): void; iconOnly?: boolean }) {
  const { start, busy, error, host } = useNewConversation(navigate);
  return <>
    <Button type="button" className="new-conversation" variant={iconOnly ? 'ghost' : 'default'} size={iconOnly ? 'icon' : 'default'}
      title="새 대화" aria-label="새 대화" aria-busy={busy} disabled={busy || !host} onClick={() => void start()}>
      <SquarePen aria-hidden="true"/>{!iconOnly && (busy ? '여는 중…' : '새 대화')}
    </Button>
    {error && <InlineError>{error}</InlineError>}
  </>;
}
