import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, Check, History, Pencil, Plus, Sparkles, Trash2 } from 'lucide-react';
import type { Ghost, MemoryFile, MemoryRevision, MemoryView } from '@ghost/contract';
import { Button, InlineError, Input, SkeletonRows } from '../ui';
import { blurTouchSearchOnEnter } from '../ui/adaptive';
import { Modal } from '../components/Modal';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { useHost } from '../host/context';
import { HostError } from '../host/client';
import { relativeTime, useNow } from './time';

const runLabel: Record<MemoryView['runs'][number]['state'], string> = { running: '정리 중', done: '완료', failed: '실패' };
const authorLabel: Record<string, string> = { owner: '소유자', host: 'Host 정리', ghost: 'Ghost' };

/** One draft the owner edits against the stored version's hash; the content is the owner's until an explicit save. */
type Draft = { path: string; content: string; original: string; hash: string | null; isNew: boolean };

/** 서버가 받는 가상 경로와 같은 모양: .md로 끝나고, 빈·.·.. 구간과 공백·제어문자가 없으며 NFC 그대로다. */
export function validMemoryPath(path: string): boolean {
  if (path === '/owner.md') return true;
  if (!path.startsWith('/me/') && !path.startsWith('/team/')) return false;
  if (!path.endsWith('.md') || path !== path.normalize('NFC') || /[\\%\x00-\x20\x7f]/u.test(path)) return false;
  const segments = path.slice(1).split('/');
  // /team/<ghostId>/<이름>.md — team은 Ghost id 구간을 하나 더 요구한다.
  if (segments[0] === 'team' && segments.length < 3) return false;
  return segments.every(segment => segment !== '' && segment !== '.' && segment !== '..');
}

const draftIsDirty = (draft: Draft) => draft.isNew ? draft.path !== '/me/' || draft.content !== '' : draft.content !== draft.original;
const pageSize = 6;

/** Match every query term against the path or body of the loaded files, newest first. */
export function matchingMemoryFiles(files: readonly MemoryFile[], query: string): MemoryFile[] {
  const normalize = (text: string) => text.normalize('NFC').toLocaleLowerCase();
  const terms = normalize(query.trim()).split(/\s+/u).filter(Boolean);
  return files.filter(file => {
    if (!terms.length) return true;
    const text = normalize(`${file.path}\n${file.content}`);
    return terms.every(term => text.includes(term));
  }).sort((a, b) => b.updatedAt - a.updatedAt || a.path.localeCompare(b.path));
}

const memoryTitle = (path: string) => path === '/owner.md' ? '소유자 프로필' : (path.split('/').at(-1) ?? path).replace(/\.md$/u, '');
const memoryFolder = (path: string) => path.slice(0, path.lastIndexOf('/'));

/**
 * Search the Ghost's visible memory files. The reader holds onto the search and list position.
 * Refreshing the list never rewrites a draft; saves still compare the exact stored hash.
 */
export function GhostMemory({ ghost }: { ghost: Ghost }) {
  const { client } = useHost();
  const now = useNow();
  const [view, setView] = useState<MemoryView | null>(null);
  const [loadError, setLoadError] = useState('');
  const [loading, setLoading] = useState(true);
  const [actionError, setActionError] = useState('');
  const [notice, setNotice] = useState('');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [conflict, setConflict] = useState<MemoryFile | null>(null);
  const [pendingClose, setPendingClose] = useState<'editor' | 'file' | null>(null);
  const [revisionsFor, setRevisionsFor] = useState<string | null>(null);
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [showRuns, setShowRuns] = useState(false);
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const search = useRef<HTMLInputElement>(null);
  const [confirming, setConfirming] = useState<MemoryFile | null>(null);
  const [busy, setBusy] = useState(false);
  const [awaiting, setAwaiting] = useState<number | null>(null);

  /** 새로고침은 화면의 읽기 값만 갱신한다. 편집 중인 draft는 절대 닫지 않는다. */
  const reload = useCallback(async (): Promise<MemoryView | null> => {
    try {
      const fresh = await client.memory(ghost.id);
      setView(fresh);
      setLoadError('');
      return fresh;
    } catch (reason) {
      setLoadError(reason instanceof Error ? reason.message : '기억을 불러오지 못했습니다.');
      return null;
    } finally {
      setLoading(false);
    }
  }, [client, ghost.id]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const editable = ghost.state === 'active';
  const files = view?.files ?? [];
  const matches = useMemo(() => matchingMemoryFiles(view?.files ?? [], query), [view, query]);
  const lastPage = Math.max(0, Math.ceil(matches.length / pageSize) - 1);
  const currentPage = Math.min(page, lastPage);
  const first = currentPage * pageSize;
  const selectedFile = files.find(file => file.path === selectedPath);
  const runs = view?.runs ?? [];
  const running = runs.some(row => row.state === 'running');

  /** 정리가 돼 있거나 방금 요청했으면 3초마다 다시 읽는다. 요청 뒤 1분이 지나면 조용히 포기한다. */
  const latestRunAt = runs[0]?.startedAt ?? 0;
  useEffect(() => {
    if (!running && awaiting === null) return;
    const timer = setInterval(() => {
      if (awaiting !== null && Date.now() - awaiting > 60_000) setAwaiting(null);
      else void reload();
    }, 3000);
    return () => clearInterval(timer);
  }, [running, awaiting, reload]);
  useEffect(() => {
    if (awaiting !== null && latestRunAt >= awaiting) setAwaiting(null);
  }, [awaiting, latestRunAt]);

  const editFile = (next: Draft) => { setConflict(null); setActionError(''); setNotice(''); setDraft(next); };
  const finishClose = (target: 'editor' | 'file') => {
    setDraft(null); setConflict(null); setActionError('');
    if (target === 'file' || draft?.isNew) setSelectedPath(null);
  };
  const requestClose = (target: 'editor' | 'file') => {
    if (busy) return;
    if (draft && draftIsDirty(draft)) setPendingClose(target);
    else finishClose(target);
  };

  const fail = (reason: unknown, reloadAfter = true) => {
    const message = reason instanceof Error && reason.message ? `요청을 처리하지 못했습니다 · ${reason.message}` : '요청을 처리하지 못했습니다.';
    setActionError(message);
    if (reloadAfter) void reload();
  };

  /** 저장은 항상 명시적이다: 성공하면 draft의 기준 해시를 저장 결과로 옮기고, 실패하면 내용을 그대로 둔다. */
  const saveDraft = async (expectedHash: string | null) => {
    if (!draft) return;
    setBusy(true); setActionError(''); setNotice('');
    try {
      const saved = await client.memoryWrite(ghost.id, { path: draft.path, content: draft.content, expectedHash });
      if (saved === null) {
        setActionError('요청을 처리하지 못했습니다 · 파일이 저장되지 않았습니다.');
        await reload();
        return;
      }
      setView(previous => previous ? { ...previous, files: [...previous.files.filter(file => file.path !== saved.path), saved] } : previous);
      setSelectedPath(saved.path);
      setDraft(null); setConflict(null);
      setNotice(draft.isNew ? '기억을 추가했습니다.' : '변경을 저장했습니다.');
      await reload();
    } catch (reason) {
      if (reason instanceof HostError && reason.code === 'conflict') {
        const fresh = await reload();
        const server = fresh?.files.find(file => file.path === draft.path) ?? null;
        setConflict(server);
        setActionError(server
          ? '다른 변경이 먼저 반영되어 저장하지 못했습니다. 내용은 그대로 남겼습니다 — 서버 내용과 비교해 아래에서 고르세요.'
          : '다른 변경이 먼저 반영되어 저장하지 못했습니다. 파일이 서버에 더 이상 없는 것 같습니다.');
      } else {
        fail(reason);
      }
    } finally {
      setBusy(false);
    }
  };

  const requestDream = async () => {
    setBusy(true); setActionError(''); setNotice('');
    try {
      await client.memoryDream(ghost.id);
      setAwaiting(Date.now());
      setNotice('정리를 요청했습니다. 할 일이 없을 때 진행됩니다.');
      await reload();
    } catch (reason) {
      fail(reason);
    } finally {
      setBusy(false);
    }
  };

  const removeFile = async (file: MemoryFile) => {
    setBusy(true); setActionError(''); setNotice('');
    try {
      await client.memoryDelete(ghost.id, file.path, file.hash);
      setView(previous => previous ? { ...previous, files: previous.files.filter(item => item.path !== file.path) } : previous);
      finishClose('file');
      setNotice('기억을 삭제했습니다. 버전 기록은 남습니다.');
      void reload();
      window.requestAnimationFrame(() => search.current?.focus({ preventScroll: true }));
    } catch (reason) {
      void reload();
      throw reason;
    } finally {
      setBusy(false);
    }
  };

  const showingFile = selectedPath !== null || draft !== null;
  const feedback = <>
    {actionError && <InlineError>{actionError}</InlineError>}
    {notice && <p className="memory-notice" role="status"><Check size={14} aria-hidden="true"/>{notice}</p>}
  </>;
  return <div className="memory" aria-busy={busy}>
    {loadError && <InlineError pending={loading} onRetry={() => { setLoading(true); void reload(); }} retryLabel="다시 불러오기">{loadError}</InlineError>}
    {!showingFile && !showRuns && feedback}
    <div className="memory-toolbar">
      <Input ref={search} type="search" aria-label="기억 검색" placeholder="파일명이나 본문 검색" value={query} enterKeyHint="search"
        onKeyDown={blurTouchSearchOnEnter} onChange={event => { setQuery(event.target.value); setPage(0); }}/>
      {editable && <Button type="button" variant="outline" disabled={!view} onClick={() => editFile({ path: '/me/', content: '', original: '', hash: null, isNew: true })}>
        <Plus aria-hidden="true"/>기억 추가
      </Button>}
    </div>
    {loading && !view && !loadError && <SkeletonRows label="기억 파일을 불러오는 중…" rows={2}/>}
    {view && <>
      <div className="memory-list-head">
        <p role="status">{query.trim() ? `검색 결과 ${matches.length}개` : `최근 수정 · 전체 ${files.length}개`}</p>
        {!editable && <span>읽기 전용</span>}
      </div>
      {!matches.length && <p className="memory-empty">{files.length ? '일치하는 기억이 없습니다.' : '아직 저장된 기억이 없습니다.'}</p>}
      {!!matches.length && <ul className="memory-list" aria-label="기억 목록">
        {matches.slice(first, first + pageSize).map(file => <li key={file.path}>
          <button type="button" className="memory-list__row" aria-label={`${memoryTitle(file.path)} 열기`} title={file.path} onClick={() => {
            setSelectedPath(file.path); setActionError(''); setNotice('');
          }}>
            <span className="memory-list__name">{memoryTitle(file.path)}</span>
            {memoryFolder(file.path).length > 3 && <span className="memory-list__path">{memoryFolder(file.path)}</span>}
            <span className="memory-list__time">{relativeTime(file.updatedAt, now)}</span><ArrowRight aria-hidden="true"/>
          </button>
        </li>)}
      </ul>}
      {lastPage > 0 && <nav className="memory-pagination" aria-label="기억 목록 페이지">
        <Button type="button" variant="ghost" size="sm" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}>이전</Button>
        <span role="status">{first + 1}–{Math.min(first + pageSize, matches.length)} / {matches.length}</span>
        <Button type="button" variant="ghost" size="sm" disabled={currentPage === lastPage} onClick={() => setPage(currentPage + 1)}>다음</Button>
      </nav>}
    </>}
    <div className="memory-maintenance">
      <Button type="button" variant="ghost" size="sm" onClick={() => { setShowRuns(true); setActionError(''); setNotice(''); }}><History aria-hidden="true"/>정리 기록</Button>
      {(running || awaiting !== null) && <span role="status">{running ? '정리 중' : '시작 대기 중'}</span>}
    </div>

    {showingFile && <Modal title={draft?.isNew ? '기억 추가' : memoryTitle(selectedPath ?? '')} className="memory-reader sm:max-w-[640px]" focusClose onClose={() => requestClose('file')}>
      {feedback}
      {draft ? <MemoryDraft draft={draft} busy={busy} editable={editable} conflict={conflict} now={now}
        onChange={setDraft} onSave={() => void saveDraft(draft.hash)}
        onOverwrite={() => void saveDraft(conflict?.hash ?? draft.hash)}
        onLoadServer={() => {
          if (!conflict) return;
          setDraft({ ...draft, content: conflict.content, original: conflict.content, hash: conflict.hash });
          setConflict(null); setActionError('');
        }}
        onCloseRequest={() => requestClose('editor')}/>
        : selectedFile ? <>
          <p className="memory-reader__meta">{selectedFile.path} · v{selectedFile.revision}</p>
          <pre className="memory-reader__text">{selectedFile.content}</pre>
          <div className="memory-reader__actions">
            <Button type="button" variant="ghost" size="sm" onClick={() => setRevisionsFor(selectedFile.path)}><History aria-hidden="true"/>버전 기록</Button>
            {editable && <>
              <Button type="button" variant="ghost" size="sm" onClick={() => setConfirming(selectedFile)}><Trash2 aria-hidden="true"/>삭제</Button>
              <Button type="button" variant="outline" size="sm" onClick={() => editFile({ path: selectedFile.path, content: selectedFile.content, original: selectedFile.content, hash: selectedFile.hash, isNew: false })}><Pencil aria-hidden="true"/>편집</Button>
            </>}
          </div>
        </> : <p className="memory-empty">이 기억은 더 이상 목록에 없습니다.</p>}
    </Modal>}
    {showRuns && <Modal title="기억 정리 기록" className="sm:max-w-[560px]" focusClose onClose={() => { if (!busy) setShowRuns(false); }}>
      {feedback}
      <div className="memory-runs">
        <div className="memory-runs__head">
          {loadError && <InlineError onRetry={() => void reload()} retryLabel="다시 불러오기">{loadError}</InlineError>}
          {!loadError && view && !runs.length && <p className="memory-runs__empty">아직 정리 기록이 없습니다.</p>}
          {editable && <Button type="button" variant="secondary" size="sm" disabled={busy || running || awaiting !== null} onClick={() => void requestDream()}>
            <Sparkles aria-hidden="true"/>지금 정리하기
          </Button>}
        </div>
        {runs.map(run => <div key={run.id} className="memory-run" data-state={run.state}>
          <p className="memory-run__line"><span className="memory-run__state">{runLabel[run.state]}</span><span className="memory-run__at">{relativeTime(run.startedAt, now)}</span></p>
          {(run.report || run.error) && <pre className="memory-run__report">{run.error ?? run.report}</pre>}
        </div>)}
      </div>
    </Modal>}
    {revisionsFor !== null && <RevisionHistory ghostId={ghost.id} path={revisionsFor} now={now} onClose={() => setRevisionsFor(null)}/>}
    {confirming && <ConfirmDelete file={confirming} busy={busy} onConfirm={() => removeFile(confirming)} onClose={() => setConfirming(null)}/>}
    {pendingClose && <ConfirmDialog title="편집 버리기" confirmLabel="버리고 닫기" tone="destructive"
      onConfirm={() => { finishClose(pendingClose); setPendingClose(null); }}
      onClose={() => setPendingClose(null)}>저장하지 않은 편집 내용은 남지 않습니다.</ConfirmDialog>}
  </div>;
}

/** 열린 편집기: 저장은 그 해시로만 통하고, 충돌하면 서버 내용을 나란히 보여 명시적으로 고른다. */
function MemoryDraft({ draft, busy, editable, conflict, now, onChange, onSave, onOverwrite, onLoadServer, onCloseRequest }: {
  draft: Draft;
  busy: boolean;
  editable: boolean;
  conflict: MemoryFile | null;
  now: number;
  onChange(next: Draft): void;
  onSave(): void;
  onOverwrite(): void;
  onLoadServer(): void;
  onCloseRequest(): void;
}) {
  const area = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { if (!draft.isNew) area.current?.focus({ preventScroll: true }); }, [draft.isNew]);
  const pathOk = !draft.isNew || validMemoryPath(draft.path);
  return <div className="memory-editor">
    {draft.isNew
      ? <label className="memory-editor__field"><span className="sr-only">기억 파일 경로</span>
        <Input value={draft.path} placeholder="/me/주제.md" spellCheck={false} disabled={!editable || busy}
          onChange={event => onChange({ ...draft, path: event.target.value })}/>
        {!pathOk && <InlineError>/me/나 /team/ 아래 .md 경로로 지어 주세요. 빈 칸이나 <code>..</code>는 쓸 수 없습니다.</InlineError>}
      </label>
      : <p className="memory-editor__path">{draft.path}</p>}
    <div className="persona-note">
      <textarea ref={area} aria-label={`${draft.path} 내용`} value={draft.content} rows={5} maxLength={32768}
        disabled={!editable || busy} onChange={event => onChange({ ...draft, content: event.target.value })}/>
      <div className="persona-note__actions">
        <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={onCloseRequest}>취소</Button>
        <Button type="button" size="sm" disabled={busy || !editable || !pathOk || conflict !== null} onClick={onSave}>저장</Button>
      </div>
    </div>
    {conflict && <div className="memory-conflict">
      <p className="memory-conflict__title">서버의 최신 내용 (v{conflict.revision} · {relativeTime(conflict.updatedAt, now)})</p>
      <pre>{conflict.content}</pre>
      <div className="memory-conflict__actions">
        <Button type="button" variant="secondary" size="sm" disabled={busy} onClick={onOverwrite}>이 화면의 내용으로 저장</Button>
        <Button type="button" variant="secondary" size="sm" disabled={busy} onClick={onLoadServer}>서버 내용 불러오기</Button>
      </div>
    </div>}
  </div>;
}

/** 버전 기록: 지워진 버전까지 전부 남는다. */
function RevisionHistory({ ghostId, path, now, onClose }: { ghostId: string; path: string; now: number; onClose(): void }) {
  const { client } = useHost();
  const [revisions, setRevisions] = useState<MemoryRevision[] | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let alive = true;
    setRevisions(null); setError('');
    client.memoryRevisions(ghostId, path)
      .then(found => { if (alive) setRevisions(found); })
      .catch(reason => { if (alive) setError(reason instanceof Error ? reason.message : '버전 기록을 불러오지 못했습니다.'); });
    return () => { alive = false; };
  }, [client, ghostId, path, attempt]);
  return <Modal title={`${path} 버전 기록`} onClose={onClose} className="sm:max-w-[560px]">
    {error && <InlineError onRetry={() => setAttempt(value => value + 1)} retryLabel="다시 불러오기">{error}</InlineError>}
    {!revisions && !error && <SkeletonRows label="버전 기록을 불러오는 중…" rows={3}/>}
    {revisions?.length === 0 && <p className="m-0 text-caption text-ink-2">기록이 없습니다.</p>}
    {revisions?.map(revision => <div key={revision.revision} className="memory-revision">
      <p className="memory-revision__line">
        <span>v{revision.revision}</span>
        <span>{relativeTime(revision.at, now)}</span>
        <span>{authorLabel[revision.author.split(':')[0]] ?? revision.author}</span>
        <span>{revision.reason}</span>
      </p>
      <pre>{revision.content ?? '삭제됨'}</pre>
    </div>)}
  </Modal>;
}

/** 삭제 확인: 모든 버전이 남는다는 사실을 함께 말한다. */
function ConfirmDelete({ file, busy, onConfirm, onClose }: {
  file: MemoryFile;
  busy: boolean;
  onConfirm(): Promise<unknown>;
  onClose(): void;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const remove = async () => {
    setPending(true); setError('');
    try { await onConfirm(); onClose(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : '삭제하지 못했습니다.'); setPending(false); }
  };
  return <Modal title={`${file.path} 삭제`} onClose={onClose} className="sm:max-w-[440px]">
    <div className="grid gap-2 text-ink-2">
      <p className="m-0">이 기억 파일을 삭제합니다. 이후 Ghost가 이 내용을 쓰지 않으며, 모든 버전 기록은 남습니다.</p>
    </div>
    {error && <InlineError>{error}</InlineError>}
    <div className="mt-4 flex justify-end gap-2">
      <Button type="button" variant="secondary" size="sm" disabled={pending || busy} onClick={onClose}>취소</Button>
      <Button type="button" variant="destructive" size="sm" disabled={pending || busy} onClick={() => void remove()}>삭제</Button>
    </div>
  </Modal>;
}
