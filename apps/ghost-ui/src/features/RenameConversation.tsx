import { useState } from 'react';
import type { Conversation, Ghost } from '@ghost/contract';
import { useHost } from '../host/context';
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
