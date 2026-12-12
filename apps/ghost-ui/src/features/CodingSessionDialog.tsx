import { useId, useRef, useState } from 'react';
import { ArrowDown, CircleHelp, KeyRound, ListChecks } from 'lucide-react';
import type { CodingDialog, CodingDialogAnswer } from '@ghost/contract';
import { Button, InlineError, Input } from '../ui';
import { codingDialogAnswer, codingError } from './CodingSessionModel';
import { CodingSessionPreview } from './CodingSessionPreview';
import { answerScrollFade } from '../ui/scroll-fade';
import '../ui/answer-panel.css';

export function CodingSessionDialog({ sessionId, dialog, disabled, onAnswer }: {
  sessionId: string; dialog: CodingDialog; disabled: boolean; onAnswer(answer: CodingDialogAnswer): Promise<unknown>;
}) {
  const label = useId();
  const name = useId();
  const [selected, setSelected] = useState('');
  const [text, setText] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const answering = useRef(false);
  const optionsRef = useRef<HTMLFieldSetElement>(null);
  const choices = dialog.kind === 'choices' || dialog.kind === 'select';
  const allowText = dialog.kind === 'input' || (dialog.kind === 'choices' && dialog.allowText);
  const gallery = dialog.kind === 'choices' && dialog.options?.some(option => option.image || option.html);
  const tool = dialog.kind === 'approval' ? dialog.tool : undefined;
  const answer = choices && selected ? codingDialogAnswer(dialog, { type: 'option', id: selected })
    : allowText ? codingDialogAnswer(dialog, { type: 'text', value: text }) : null;

  async function send(result: CodingDialogAnswer | null) {
    if (!result || answering.current || disabled) return;
    answering.current = true;
    setPending(true);
    setError('');
    try {
      await onAnswer(result);
      // Keep this answer locked while waiting for the session event to remove this dialog.
    } catch (reason) {
      answering.current = false;
      setPending(false);
      setError(codingError(reason, '응답을 보내지 못했습니다.'));
    }
  }

  function revealOptions() {
    const options = optionsRef.current;
    const body = options?.parentElement;
    if (!options || !body) return;
    body.scrollTop += options.getBoundingClientRect().top - body.getBoundingClientRect().top - 18;
    options.focus({ preventScroll: true });
  }

  const approval = dialog.kind === 'approval';
  const Icon = approval ? KeyRound : choices ? ListChecks : CircleHelp;
  return <section className="embedded-dialog answer-panel" aria-labelledby={label} aria-busy={pending || undefined}>
    <form onSubmit={event => { event.preventDefault(); void send(answer); }}>
      <header className="answer-panel__heading">
        <p className="answer-panel__status" data-tone={approval ? 'authority' : 'urgent'}>
          <Icon size={14} aria-hidden="true"/>{approval ? '승인 대기' : '답변 대기'}
        </p>
        {choices && dialog.message && <button type="button" className="embedded-dialog__to-options" onClick={revealOptions}>
          선택지 {dialog.options?.length}개<ArrowDown size={13} aria-hidden="true"/>
        </button>}
        <h3 id={label} className="answer-panel__title">{dialog.title}</h3>
      </header>
      <div ref={answerScrollFade} className="answer-panel__body scroll-fade" tabIndex={0} role="region" aria-label="요청 내용">
        {dialog.message && <p className="embedded-dialog__evidence">{dialog.message}</p>}
        {tool && <div className="embedded-dialog__command">
          <strong>{tool.name}</strong>
          {!dialog.message?.includes(tool.summary) && <pre><code>{tool.summary}</code></pre>}
        </div>}
        {choices && <fieldset tabIndex={-1} ref={optionsRef} className="embedded-choices answer-panel__choices" data-gallery={gallery || undefined}>
          <legend className="sr-only">선택지</legend>
          {dialog.options?.map(option => <div className="embedded-choice" key={option.id} data-selected={selected === option.id || undefined}>
            <label className="answer-panel__choice">
              <input type="radio" name={name} checked={selected === option.id} disabled={pending || disabled} onChange={() => { setSelected(option.id); setText(''); }}/>
              <span><strong>{option.label}</strong>{option.description && <small>{option.description}</small>}</span>
            </label>
            {(option.image || option.html) && <div className="embedded-choice__evidence">
              {option.image && <CodingSessionPreview id={sessionId} kind="image" path={option.image.path} label={option.image.label ?? `${option.label} 이미지`} thumbnail/>}
              {option.html && <CodingSessionPreview id={sessionId} kind="html" path={option.html} label={option.label} thumbnail/>}
            </div>}
          </div>)}
        </fieldset>}
      </div>
      <footer className="answer-panel__actions">
        {error && <InlineError>{error}</InlineError>}
        <div className="embedded-dialog__buttons">
          {allowText && <Input className="embedded-dialog__text" aria-label={choices ? '직접 답하기' : '응답'}
            value={text} placeholder={dialog.placeholder || (choices ? '직접 답하기' : '답변을 적어 주세요')} maxLength={8000}
            disabled={pending || disabled} onChange={event => { setText(event.target.value); setSelected(''); }}/>}
          {dialog.kind === 'confirm' || approval ? <>
            <Button type="button" variant="ghost" disabled={pending || disabled} onClick={() => void send(codingDialogAnswer(dialog, { type: 'confirm', yes: false }))}>{approval ? '거부' : '아니요'}</Button>
            <Button type="button" disabled={pending || disabled} onClick={() => void send(codingDialogAnswer(dialog, { type: 'confirm', yes: true }))}>{approval ? '한 번 허용' : '예'}</Button>
          </> : <>
            <Button type="button" variant="ghost" disabled={pending || disabled} onClick={() => void send(codingDialogAnswer(dialog, { type: 'cancel' }))}>{dialog.kind === 'choices' ? '해당 없음' : '취소'}</Button>
            <Button type="submit" disabled={!answer || pending || disabled}>{selected ? '선택 보내기' : '응답 보내기'}</Button>
          </>}
        </div>
      </footer>
    </form>
  </section>;
}
