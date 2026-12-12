import { useEffect, useState } from 'react';
import { ChevronDown, X } from 'lucide-react';
import { useHost } from '../host/context';
import { Button, InlineError } from '../ui';
import { codingError } from './CodingSessionModel';
import { directoryName } from './CodingModel';

type ShellView = { id: string; Pane: typeof import('./TerminalPane').TerminalPane };

/** The owner's shell for a pane. Hiding detaches the view; 종료 ends the shell. */
export function WorkbenchTerminal({ cwd, slot, onHide, focusHide }: { cwd: string; slot: string; onHide(): void; focusHide?: boolean }) {
  const { client } = useHost();
  const [view, setView] = useState<ShellView | null>(null);
  const [exited, setExited] = useState(false);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setView(null); setExited(false); setError('');
    // Keep xterm out of chat startup. Never start a shell if its view failed to load or was closed.
    void import('./TerminalPane').then(async ({ TerminalPane }) => {
      if (controller.signal.aborted) return;
      const terminal = await client.createTerminal({ cwd, slot, cols: 80, rows: 24 });
      if (!controller.signal.aborted) setView({ id: terminal.id, Pane: TerminalPane });
    }, () => {
      if (!controller.signal.aborted) setError('터미널 화면을 불러오지 못했습니다. 연결을 확인한 뒤 다시 열어 주세요.');
    }).catch(reason => {
      if (!controller.signal.aborted) setError(codingError(reason, '터미널을 열지 못했습니다.'));
    });
    return () => controller.abort();
  }, [client, cwd, slot, attempt]);

  async function end() {
    try {
      if (view) await client.closeTerminal(view.id);
      onHide();
    } catch (reason) {
      setError(codingError(reason, '터미널을 종료하지 못했습니다.'));
    }
  }

  return <section className="workbench-terminal" aria-label="터미널">
    <header>
      <h2 title={cwd}>터미널 <small>{directoryName(cwd)}</small></h2>
      {exited && <Button variant="ghost" size="sm" type="button" onClick={() => setAttempt(value => value + 1)}>다시 열기</Button>}
      <Button variant="ghost" size="icon" type="button" aria-label="터미널 숨기기" title="숨기기" autoFocus={focusHide} onClick={onHide}><ChevronDown aria-hidden="true"/></Button>
      <Button variant="ghost" size="icon" type="button" aria-label="터미널 종료" title="종료" disabled={!view} onClick={() => void end()}><X aria-hidden="true"/></Button>
    </header>
    <div className="workbench-terminal__body">
      {error ? <InlineError onRetry={() => setAttempt(value => value + 1)} retryLabel="다시 열기">{error}</InlineError>
        : view ? <view.Pane key={view.id} terminalId={view.id} onExit={() => setExited(true)}/>
        : <p className="workbench-empty" role="status">터미널 여는 중…</p>}
    </div>
  </section>;
}
