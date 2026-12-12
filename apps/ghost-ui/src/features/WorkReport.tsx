import { useId } from 'react';
import type { Verdict, WorkDetail } from '@ghost/contract';
import { StateGlyph } from '../components/agent';
import { ArtifactPreview } from '../components/ArtifactPreview';
import { MessageBody } from '../components/MessageBody';
import { uiTerms } from '../uiText';
import { liveWork } from './ghostState';
import { absoluteTime } from './time';
import { readVerdict } from './workText';

function verdictText(verdict: Verdict) {
  if (verdict.outcome === 'revise') return verdict.source === 'owner' ? '수정 요청' : '수정 지시';
  if (verdict.outcome === 'fail') return '미달';
  if (verdict.source === 'host') return '자동 수용';
  return verdict.source === 'owner' ? '결과 수용' : '통과';
}

/** How a result was judged and by whom; what the judge said folds beneath when there is something to say. */
export function VerdictStamp({ verdict, judge, note }: { verdict: Verdict; judge: string; note: string | null }) {
  return <div className="verdict" data-outcome={verdict.outcome}>
    <span aria-hidden="true"><StateGlyph state={verdict.outcome === 'pass' ? 'done' : verdict.outcome === 'fail' ? 'failed' : 'attention'} size={15}/></span>
    <strong>{verdictText(verdict)}</strong>
    <span>{judge} · {absoluteTime(verdict.at)}</span>
    {note && <details><summary>사유</summary><p>{note}</p></details>}
  </div>;
}

/** The same evidence in the conversation pane and the full ledger. A superseded draft is not a result. */
export function WorkReport({ detail, id }: { detail: WorkDetail; id?: string }) {
  const generatedId = useId();
  const headingId = id ?? generatedId;
  const { work, decisions, artifacts } = detail;
  const verdict = work.verdict ? readVerdict(work.verdict, decisions) : null;
  const revising = liveWork(work) && work.verdict?.outcome === 'revise';
  const summary = revising ? null : work.result?.summary;
  // Only complete.artifacts belongs to the submitted result. Keep earlier publications accessible separately.
  const files = revising ? [] : work.result?.artifacts ?? [];
  const other = revising ? [] : artifacts.filter(item => !files.some(file => file.digest === item.digest && file.name === item.name));
  const hasReport = Boolean(verdict || summary || files.length);
  const tiles = (items: typeof files) => <div className="receipt__files">{items.map(file =>
    <ArtifactPreview key={`${file.digest}:${file.name}`} artifact={file}/>)}</div>;
  return <>
    {hasReport && <section className="work-section work-result" aria-labelledby={headingId}>
      <h2 id={headingId} className="section-title">{uiTerms.workResults}</h2>
      {work.verdict && verdict && <VerdictStamp verdict={work.verdict} judge={verdict.judge} note={verdict.note}/>}
      {summary && <div className="work-result__summary"><MessageBody text={summary}/></div>}
      {files.length > 0 && tiles(files)}
    </section>}
    {other.length > 0 && <details className="work-files">
      <summary>{work.result ? '결과에 포함되지 않은 파일' : '작업 중 남긴 파일'} {other.length}개</summary>
      {tiles(other)}
    </details>}
  </>;
}
