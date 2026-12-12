import { useId } from 'react';
import type { Verdict, WorkDetail } from '@ghost/contract';
import { StateGlyph } from '../components/agent';
import { ArtifactPreview } from '../components/ArtifactPreview';
import { MessageBody } from '../components/MessageBody';
import { uiTerms } from '../uiText';
import { liveWork } from './ghostState';
import { absoluteTime } from './time';
import { readVerdict } from './workText';

const verdictText: Record<Verdict['outcome'], string> = { pass: '통과', revise: '수정 지시', fail: '미달' };

/** How a result was judged and by whom; what the judge said folds beneath when there is something to say. */
export function VerdictStamp({ verdict, judge, note }: { verdict: Verdict; judge: string; note: string | null }) {
  return <div className="verdict" data-outcome={verdict.outcome}>
    <span aria-hidden="true"><StateGlyph state={verdict.outcome === 'pass' ? 'done' : verdict.outcome === 'fail' ? 'failed' : 'attention'} size={15}/></span>
    <strong>{verdictText[verdict.outcome]}</strong>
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
  const files = revising ? [] : artifacts;
  if (!verdict && !summary && !files.length) return null;
  return <section className="work-section work-result" aria-labelledby={headingId}>
    <h2 id={headingId} className="section-title">{uiTerms.workResults}</h2>
    {work.verdict && verdict && <VerdictStamp verdict={work.verdict} judge={verdict.judge} note={verdict.note}/>}
    {summary && <div className="work-result__summary"><MessageBody text={summary}/></div>}
    {files.length > 0 && <div className="receipt__files">{files.map(artifact => <ArtifactPreview key={artifact.digest} artifact={artifact}/>)}</div>}
  </section>;
}
