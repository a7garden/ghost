import { useId, useLayoutEffect, useRef, useState } from 'react';
import { Pencil } from 'lucide-react';
import { Button, InlineError } from '../ui';

/** An excerpt, not an interpretation of the instructions. The full text is left untouched. */
export function instructionExcerpt(text: string) {
  const lines = text.trim().split(/\r?\n/);
  const first = Array.from(lines[0] ?? '');
  const clipped = first.length > 120;
  return { text: first.slice(0, 120).join('').trimEnd() + (clipped ? '…' : ''), shortened: lines.length > 1 || clipped };
}

export function GhostInstruction({ title, text, description, maxLength, hint, onSave }: {
  title: string; text: string; description: string; maxLength: number;
  hint?: string; onSave(text: string): Promise<unknown>;
}) {
  const id = useId();
  const [mode, setMode] = useState<'summary' | 'read' | 'edit'>('summary');
  const [draft, setDraft] = useState(text);
  const [base, setBase] = useState(text);
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const [saved, setSaved] = useState(false);
  const flight = useRef(false);
  const area = useRef<HTMLTextAreaElement>(null);
  const reader = useRef<HTMLDivElement>(null);
  const edit = useRef<HTMLButtonElement>(null);
  const open = useRef<HTMLButtonElement>(null);
  const focus = useRef<'open' | 'edit' | 'reader' | 'area' | null>(null);
  const excerpt = instructionExcerpt(text);
  const beforeEdit = useRef<'summary' | 'read'>('summary');
  const stale = mode === 'edit' && base !== text;
  const valid = draft !== base && !!draft.trim() && !stale;
  useLayoutEffect(() => {
    const target = { open: open.current ?? edit.current, edit: edit.current, reader: reader.current, area: area.current };
    if (focus.current) { target[focus.current]?.focus(); focus.current = null; }
  }, [mode]);

  function show(next: typeof mode, target: typeof focus.current) {
    setError(''); focus.current = target; setMode(next);
  }
  async function commit() {
    if (flight.current) return;
    flight.current = true; setPending(true); setError(''); setSaved(false);
    try {
      await onSave(draft);
      setSaved(true);
      show('summary', 'edit');
    } catch (reason) { setError(reason instanceof Error ? reason.message : '저장하지 못했습니다.'); }
    finally { flight.current = false; setPending(false); }
  }
  const cancel = () => show(beforeEdit.current, beforeEdit.current === 'read' ? 'reader' : 'edit');
  const begin = () => {
    beforeEdit.current = mode === 'read' ? 'read' : 'summary';
    setBase(text); setDraft(text); setSaved(false); show('edit', 'area');
  };
  return <section className="ghost-instruction" aria-labelledby={`${id}-title`} data-mode={mode} aria-busy={pending}>
    <header className="ghost-instruction__head">
      <div>
        <h3 id={`${id}-title`}>{title}</h3>
        <p>{description}</p>
      </div>
      {mode !== 'edit' && <div className="ghost-instruction__actions">
        {(excerpt.shortened || mode === 'read') && <Button ref={open} type="button" size="sm" variant="ghost" disabled={pending}
          aria-expanded={mode === 'read'} aria-controls={`${id}-text`} aria-label={`${title} ${mode === 'read' ? '접기' : '전문 보기'}`}
          onClick={() => mode === 'read' ? show('summary', 'open') : show('read', 'reader')}>{mode === 'read' ? '접기' : '전문 보기'}</Button>}
        <Button ref={edit} type="button" size="sm" variant="outline" disabled={pending} aria-label={`${title} 편집`} onClick={begin}><Pencil aria-hidden="true"/>편집</Button>
      </div>}
    </header>
    {mode === 'edit' ? <form className="ghost-instruction__editor" onSubmit={event => { event.preventDefault(); if (valid) void commit(); }}>
      <textarea ref={area} aria-labelledby={`${id}-title`} aria-describedby={hint ? `${id}-hint` : undefined} rows={6} value={draft} maxLength={maxLength}
        readOnly={pending} onChange={event => setDraft(event.target.value)}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing || pending) return;
          if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); cancel(); }
          if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') { event.preventDefault(); if (valid) void commit(); }
        }}/>
      {hint && <p className="ghost-instruction__meta" id={`${id}-hint`}>{hint}</p>}
      {stale && <InlineError>편집하는 동안 저장된 내용이 바뀌었습니다. 취소한 뒤 최신 내용을 확인해 주세요.</InlineError>}
      {error && <InlineError>{error}</InlineError>}
      <div className="ghost-instruction__actions">
        <span className="ghost-instruction__count">{draft.length.toLocaleString('ko-KR')} / {maxLength.toLocaleString('ko-KR')}자</span>
        <Button type="button" variant="outline" size="sm" disabled={pending} onClick={cancel}>취소</Button>
        <Button type="submit" size="sm" disabled={pending || !valid}>{pending ? '저장 중…' : '저장'}</Button>
      </div>
    </form> : <>
      <div ref={reader} id={`${id}-text`} className="ghost-instruction__text" data-empty={!text.trim() || undefined}
        tabIndex={mode === 'read' ? 0 : undefined} role={mode === 'read' ? 'region' : undefined}
        aria-label={mode === 'read' ? `${title} 전문` : undefined}
        onKeyDown={event => { if (event.key === 'Escape' && mode === 'read') { event.stopPropagation(); show('summary', 'open'); } }}>
        {mode === 'read' ? text : excerpt.text}
      </div>
      {error && <InlineError>{error}</InlineError>}
      <p className="ghost-instruction__meta" role="status">{saved ? '저장됨' : ''}</p>
    </>}
  </section>;
}
