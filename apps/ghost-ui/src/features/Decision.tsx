import { useDecisionDraft } from './decisionDrafts';
import { conversationWorks } from './conversationThreads';
import { haptic } from '../host/shell';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { ArrowRight, ArrowUp, ArrowUpRight, ChevronLeft, ChevronRight, CircleAlert, CircleCheck, CircleHelp, FileText, Flag, KeyRound,
  ListChecks, Lock, MousePointerClick, PenLine, type LucideIcon } from 'lucide-react';
import { Button, Checkbox, FormField, InlineError, Input } from '../ui'
import { DESTRUCTIVE_RISK, reviewOf, type ActivityConfig, type Decision, type SecureFormRequest, type State, type VaultItemKind, type WorkResult } from '@ghost/contract';
import { executionLabel, policySummary, sourceSummary } from './activity-config';
import { toolLabels } from './toolLabels';
import { DotAvatar } from '../components/DotAvatar';
import { ArtifactPreview } from '../components/ArtifactPreview';
import { DocumentProposalPreview } from '../components/DocumentProposalPreview';
import { HandoffPanel } from './HandoffPanel';
import { MessageBody } from '../components/MessageBody';
import { useHost } from '../host/context';
import { answerScrollFade } from '../ui/scroll-fade';
import { browserEffectEvidence, browserHandoffProposal, decisionChip, decisionHeading, decisionTitle, decisionTone, emptySecureForm, goalProposal, handoffDoneAnswer,
  secureFormBody, secureFormProposal, type SecureFormValues } from './decisionText';
import { goalError } from './goals/goalError';
import { GoalClauses } from './goals/GoalStatement';
import { pendingDecisions, toneFor } from './ghostState';
import { deferDecision, fullTextOpen, ownerOrder, setFullTextOpen, useLater } from './decisionQueue';
import { relativeTime, useNow } from './time';
import { uiTerms } from '../uiText';
import { isMac, modKey } from '../ui/keys';

type DocumentProposal = { scopeId?: string; scope_id?: string; title?: string; body?: string; profile?: string; pageId?: string | null; page_id?: string | null };

/** The proposal payload of a document decision, in either spelling the ledger has used. */
export function documentProposal(decision: Decision): DocumentProposal | null {
  if (decision.kind !== 'document_review' || !decision.proposal) return null;
  const proposal = decision.proposal;
  return typeof proposal === 'object' ? proposal as DocumentProposal : null;
}

/** The result a Ghost submitted for acceptance, when the host attached it. */
function acceptanceProposal(decision: Decision): { result: WorkResult | null; criteria: string } {
  const proposal = decision.kind === 'accept_result' ? decision.proposal as { result?: WorkResult; criteria?: string } | null : null;
  return { result: proposal?.result ?? null, criteria: proposal?.criteria ?? '' };
}

/** How long until a pending decision settles on its own (the Host's review, 2026-11-10); null when it waits for the owner however long it takes. */
function settleSpan(decision: Decision, now: number): { soon: true } | { soon: false; span: string } | null {
  const review = reviewOf(decision.proposal);
  if (decision.state !== 'pending' || !review || review.expiresAt === null) return null;
  const minutes = Math.ceil((review.expiresAt - now) / 60_000);
  return minutes <= 0 ? { soon: true } : { soon: false, span: minutes < 60 ? `${minutes}분` : `${Math.round(minutes / 60)}시간` };
}

/** What a pending decision settles to when the owner does not reply in time, as one line for the card. */
export function autoSettleText(decision: Decision, now: number): string | null {
  const left = settleSpan(decision, now);
  if (!left) return null;
  const when = left.soon ? '곧' : `${left.span} 뒤`;
  const review = reviewOf(decision.proposal);
  return review?.recommend === 'answer' ? `답이 없으면 ${when} 「${review.answer}」(으)로 답합니다.` : `답이 없으면 ${when} 추천대로 승인합니다.`;
}

/** The same deadline shortened for a folded row: 「마감 12분」. Null exactly when the card has no automatic line. */
export function deadlineText(decision: Decision, now: number): string | null {
  const left = settleSpan(decision, now);
  return !left ? null : left.soon ? '곧 마감' : `마감 ${left.span}`;
}

/** The shape that names a decision's kind, so the kind never depends on color alone. */
function kindIcon(decision: Decision): LucideIcon {
  switch (decision.kind) {
    case 'accept_result': return CircleCheck;
    case 'document_review': return FileText;
    case 'approve_effect': return KeyRound;
    case 'reconcile_effect': return CircleAlert;
    case 'question':
      if (secureFormProposal(decision)) return Lock;
      if (browserHandoffProposal(decision)) return MousePointerClick;
      if (goalProposal(decision)) return Flag;
      return decision.options.length > 0 ? ListChecks : CircleHelp;
  }
}

/** The recommended answer of a question, shown first and marked on its tile. */
export function recommendedOption(decision: Decision): string | null {
  const review = reviewOf(decision.proposal);
  return review?.recommend === 'answer' && review.answer && decision.options.includes(review.answer) ? review.answer : null;
}

/**
 * The exact command a resolution sends. Pure, so tests pin what each kind puts
 * on the wire; the card only renders and calls this. A question needs an
 * answer; every kind can also be approved or denied.
 */
export function decisionCommand(decision: Decision, outcome: 'approve' | 'deny' | 'answer', answer?: string):
  { type: 'decision.resolve'; decisionId: string; outcome: 'approve' | 'deny' | 'answer'; answer?: string } | { error: string } {
  if (decision.state !== 'pending') return { error: '이미 처리된 결정입니다.' };
  if (outcome === 'answer') {
    // A secure-form question answers through the vault route only; typed text never carries its values.
    if (secureFormProposal(decision)) return { error: '이 결정은 금고 화면에서만 답합니다.' };
    const text = (answer ?? '').trim();
    if (!text) return { error: '답변을 적어 주세요.' };
    return { type: 'decision.resolve', decisionId: decision.id, outcome: 'answer', answer: text };
  }
  // A deny may carry the owner's reason; the host hands it to the Ghost (revise reason, reconcile note, review note).
  const reason = outcome === 'deny' ? (answer ?? '').trim() : '';
  if (reason) return { type: 'decision.resolve', decisionId: decision.id, outcome, answer: reason };
  return { type: 'decision.resolve', decisionId: decision.id, outcome };
}

const actionLabels: Record<Decision['kind'], { approve: string; deny: string }> = {
  approve_effect: { approve: '실행 승인', deny: '실행 안 함' },
  question: { approve: '승인', deny: '거부' },
  accept_result: { approve: '결과 수용', deny: '수정 요청' },
  document_review: { approve: '저장 승인', deny: '거부' },
  reconcile_effect: { approve: '네, 됐어요', deny: '아니요, 안 됐어요' },
};

/**
 * Kinds whose deny the host passes on with the owner's words (decisions.ts followUp); their deny
 * opens a reason step first. Effect approvals and questions ignore a reason, so they deny at once.
 */
export const denyReasonPrompt: Partial<Record<Decision['kind'], { label: string; placeholder: string }>> = {
  accept_result: { label: '무엇을 고칠지', placeholder: '무엇을 고칠지 적어 주세요. 비워 두면 고칠 점 없이 다시 하라고만 전합니다.' },
  document_review: { label: '거부 이유', placeholder: '거부하는 이유 (선택)' },
  reconcile_effect: { label: '확인한 내용', placeholder: '확인한 내용 (선택)' },
};

// The host has no risk level, only the Ghost's own risk text (plus a host-added "삭제:" for rm).
// Words of loss in it (DESTRUCTIVE_RISK, shared with the Host) mark the command high-risk; a false match only costs one more press.

/** A host command whose stated risk speaks of loss: it approves only on a second press. */
export function highRiskApproval(decision: Decision): boolean {
  return decision.kind === 'approve_effect' && Boolean(decision.proposal) && commandRiskIsHigh(decision.proposal!);
}

function commandRiskIsHigh(proposal: Record<string, unknown>): boolean {
  // A protected card fill: which site gets which card, and which fields it will type into.
  if (Array.isArray(proposal.fields) && proposal.fields.length > 0) return true;
  // Current Host browser approvals are used for commit clicks and protected card fields.
  if (typeof proposal.url === 'string' && (proposal.element || typeof proposal.itemTitle === 'string')) return true;
  return typeof proposal.command === 'string' && typeof proposal.risk === 'string' && DESTRUCTIVE_RISK.test(proposal.risk);
}

/**
 * The context under the heading: the result summary moves to the receipt, and a detail that opens by
 * repeating the heading (questions asked before 2026-11-10 carried the whole question) loses that line.
 */
export function cardDetail(decision: Decision, heading: string, resultSummary: string | null): string {
  let detail = (resultSummary ? decision.detail.replace(resultSummary, '') : decision.detail).trim();
  const head = heading.trim();
  if (head && (detail === head || detail.startsWith(`${head}\n`))) detail = detail.slice(head.length).trim();
  const policy = decision.proposal?.policy && typeof decision.proposal.policy === 'object'
    ? decision.proposal.policy as { evaluation?: { reason?: unknown } }
    : null;
  const policyReason = typeof policy?.evaluation?.reason === 'string' ? policy.evaluation.reason.trim() : '';
  if (policyReason && detail) {
    detail = detail.split(/\n{2,}/).map(part => part.trim()).filter(part => part && part !== policyReason).join('\n\n');
  }
  return detail;
}

/** Proposals whose preview already shows every fact of the text detail. */
export function previewCoversDetail(decision: Decision): boolean {
  const proposal = decision.proposal;
  if (goalProposal(decision)) return true;
  if (decision.kind !== 'approve_effect' || !proposal) return false;
  return typeof proposal.command === 'string' || typeof proposal.merchant === 'string' || typeof proposal.itemTitle === 'string';
}

/** The acknowledgement after a resolution, said in what the owner did. */
export function resolvedText(kind: Decision['kind'], outcome: 'approve' | 'deny' | 'answer'): string {
  if (outcome === 'answer') return '답했습니다';
  if (kind === 'accept_result') return outcome === 'approve' ? '결과를 수용했습니다' : '수정을 요청했습니다';
  if (kind === 'reconcile_effect') return outcome === 'approve' ? '됐다고 Ghost에게 알렸습니다' : '안 됐다고 Ghost에게 알렸습니다';
  if (kind === 'document_review' && outcome === 'approve') return '저장을 승인했습니다';
  return outcome === 'approve' ? '승인했습니다' : '거부했습니다';
}

/**
 * One decision: the question or consequence first, evidence underneath, and a
 * separate response area that stays reachable while long evidence scrolls.
 */
export function DecisionCard({ decision, ghostName, projectName, workTitle, onResolved, onOpenWork, autoFocus = false, docked = false, inWork = false }: {
  decision: Decision;
  ghostName: string;
  projectName?: string | null;
  workTitle?: string;
  onResolved(outcome: 'approve' | 'deny' | 'answer'): void;
  onOpenWork?(workId: string): void;
  autoFocus?: boolean;
  docked?: boolean;
  /** The work title already heads this panel. */
  inWork?: boolean;
}) {
  const { client } = useHost();
  const now = useNow();
  const [draft, remember] = useDecisionDraft(decision);
  const [answer, setAnswerText] = useState(decision.kind === 'question' ? draft : '');
  const setAnswer = (text: string) => { setAnswerText(text); remember(text); };
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const savedReason = decision.kind === 'accept_result' ? draft : '';
  const [revising, setRevising] = useState(Boolean(savedReason));
  const [reason, setReason] = useState(savedReason);
  const [armedAt, setArmedAt] = useState<number | null>(null);
  const [customOpen, setCustomOpen] = useState(Boolean(answer));
  const armed = armedAt !== null;
  const cardRef = useRef<HTMLElement>(null);
  const reasonRef = useRef<HTMLTextAreaElement>(null);
  const mountedAt = useRef(Date.now());
  useEffect(() => { if (autoFocus) cardRef.current?.focus({ preventScroll: true }); }, [autoFocus, decision.id]);
  const wasRevising = useRef(revising);
  useEffect(() => {
    if (revising && !wasRevising.current) reasonRef.current?.focus();
    wasRevising.current = revising;
  }, [revising]);
  // An armed approval lapses on its own: a later stray press must not run a high-risk command.
  useEffect(() => {
    if (!armed) return;
    const timer = setTimeout(() => setArmedAt(null), 4000);
    return () => clearTimeout(timer);
  }, [armedAt]);
  const resolve = (outcome: 'approve' | 'deny' | 'answer', text?: string) => {
    setBusy(true); setError('');
    const command = decisionCommand(decision, outcome, text);
    if ('error' in command) { setError(command.error); setBusy(false); return; }
    void client.send(command)
      // Once decided, the result card's full report folds again the next time it is shown.
      .then(() => { haptic(); remember(''); setFullTextOpen(decision.id, false); onResolved(outcome); })
      .catch(e => { setError(goalProposal(decision) ? goalError(e) : e instanceof Error ? e.message : '결정을 전달하지 못했습니다. 다시 시도해 주세요.'); setBusy(false); });
  };
  const reasonPrompt = denyReasonPrompt[decision.kind];
  const highRisk = highRiskApproval(decision);
  // High risk: the first press arms, a second within 4s approves. Everything else approves at once.
  const approve = () => {
    if (highRisk) {
      const now = Date.now();
      if (armedAt === null || now - armedAt >= 4000) { setArmedAt(now); return; }
      // A single double-click must not be treated as deliberate confirmation.
      if (now - armedAt < 400) return;
    }
    setArmedAt(null); resolve('approve');
  };
  const deny = () => reasonPrompt ? setRevising(true) : resolve('deny');
  const backOut = () => { remember(''); setRevising(false); cardRef.current?.focus({ preventScroll: true }); };
  const proposal = documentProposal(decision);
  const acceptance = acceptanceProposal(decision);
  const isQuestion = decision.kind === 'question';
  const secureForm = secureFormProposal(decision);
  const handoff = browserHandoffProposal(decision);
  const proposedGoal = goalProposal(decision);
  const labels = actionLabels[decision.kind];
  const isResult = decision.kind === 'accept_result';
  const heading = decisionTitle(decision, workTitle);
  const detail = cardDetail(decision, heading, acceptance.result?.summary ?? null);
  // A structured preview (command, checkout click, card fill) says what the text detail says for text-only clients.
  // A result card carries its whole detail in the report below.
  const showDetail = detail && !isResult && !previewCoversDetail(decision);
  const fallback = autoSettleText(decision, now);
  const review = reviewOf(decision.proposal);
  // A result card reads the main Ghost's summary first; the Ghost's own report (and the reviewer's note) is the full text.
  const summary = isResult ? review?.mainNote?.trim() || null : null;
  const reportText = isResult ? cardDetail(decision, heading, null) || acceptance.result?.summary.trim() || '' : '';
  const artifacts = acceptance.result?.artifacts ?? [];
  const criteria = acceptance.criteria.trim();
  const hasReport = Boolean(reportText || artifacts.length || criteria);
  const [, redraw] = useState(0);
  const fullOpen = fullTextOpen(decision);
  const recommended = recommendedOption(decision);
  // The recommended answer leads; the digit keys follow what is shown.
  const options = recommended ? [recommended, ...decision.options.filter(option => option !== recommended)] : decision.options;
  // The Host marks a reported result reversible so the main may settle it, but nobody recommended accepting it.
  // Unknown browser effects are never recommended for blind approval.
  const recommendsApproval = review?.recommend === 'approve' && !isResult && !browserEffectEvidence(decision);
  // Digits pick a suggested answer; ⌘/Ctrl+Enter approves; D opens the reason step. Typing in a field is never
  // intercepted, and a held key (repeat) never resolves.
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    // The reason step owns its keys: ⌘/Ctrl+Enter there must deny with the note, never approve.
    if (revising) return;
    if (busy || event.repeat || event.nativeEvent.isComposing || (event.target as Element).closest('textarea, input, select, [contenteditable]')) return;
    // A card that just replaced a resolved one ignores resolving keys briefly, so a double press never resolves two cards.
    const fresh = Date.now() - mountedAt.current < 400;
    if (isQuestion && !secureForm && !handoff && /^[1-9]$/.test(event.key)) {
      if (fresh) { event.preventDefault(); return; }
      const option = options[Number(event.key) - 1];
      if (option) { event.preventDefault(); resolve('answer', option); }
    } else if (!isQuestion && event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault(); if (!fresh) approve();
    } else if (reasonPrompt && event.code === 'KeyD' && !event.metaKey && !event.ctrlKey && !event.altKey) {
      // By key position, so a Korean layout (ㅇ) works too.
      event.preventDefault(); setRevising(true);
    }
  };
  const approveKeys = isMac ? 'Meta+Enter' : 'Control+Enter';
  const title = <h3 className={docked ? 'decision__title answer-panel__title' : 'decision__title'}>{proposedGoal ? '이 방향을 목표로 등록할까요?' : heading}</h3>;

  return <article ref={cardRef} tabIndex={-1} onKeyDown={onKeyDown} data-decision-kind={decision.kind} aria-label={heading} className={docked ? 'decision answer-panel' : 'decision'}
    data-editing={Boolean(answer || revising || armed || busy || secureForm) || undefined}
    onBlur={event => { if (armed && !event.currentTarget.contains(event.relatedTarget as Node | null)) setArmedAt(null); }}>
    <header className={docked ? 'decision__heading answer-panel__heading' : 'decision__heading'}>
    <div className="decision__meta">
      <KindMark decision={decision}/>
      <DotAvatar profileId={decision.ghostId} tone={toneFor(decision.ghostId)} size={20}/>
      <span className="decision__who">{ghostName}</span>
      {projectName && <span className="decision__who">{projectName}</span>}
      <time className="decision__time tabular">{relativeTime(decision.createdAt, now)}</time>
      {decision.workId && onOpenWork && <button type="button" className="decision__work" onClick={() => onOpenWork(decision.workId!)}>
        <span className="truncate">{workTitle && workTitle !== heading ? workTitle : uiTerms.work}</span><ArrowUpRight size={13} aria-hidden="true"/>
      </button>}
    </div>
    {!(inWork && isResult && heading === workTitle) && title}
    </header>
    <div ref={docked ? answerScrollFade : undefined} className={docked ? 'decision__body answer-panel__body scroll-fade' : 'decision__body'}
      tabIndex={docked ? 0 : undefined} role={docked ? 'region' : undefined} aria-label={docked ? '요청 내용' : undefined}>
    {showDetail && <div className="decision__detail decision__detail--md"><MessageBody text={detail}/></div>}
    {proposedGoal && <div className="decision__goal">
      <p className="goal-statement__direction">{proposedGoal.title}</p>
      <GoalClauses value={proposedGoal}/>
    </div>}

    {summary && <div className="decision__summary decision__detail--md"><MessageBody text={summary}/></div>}
    {isResult && hasReport && (summary
      ? <details className="decision__full" open={fullOpen} onToggle={event => { setFullTextOpen(decision.id, event.currentTarget.open); redraw(count => count + 1); }}>
        <summary>{fullOpen ? '전문 접기' : '전문 보기'}
          {artifacts.length > 0 && <span className="decision__full-count">결과 자료 {artifacts.length}</span>}</summary>
        <ResultReport text={reportText} artifacts={artifacts} criteria={criteria}/>
      </details>
      : <ResultReport text={reportText} artifacts={artifacts} criteria={criteria} alone/>)}

    {decision.kind === 'document_review' && proposal && <div className="decision__document">
      <p className="decision__document-head"><FileText size={14} aria-hidden="true"/>제안된 문서{proposal.pageId || proposal.page_id ? ' · 기존 페이지 수정' : ' · 새 페이지'}</p>
      <DocumentProposalPreview key={decision.id} title={proposal.title} body={proposal.body} profile={proposal.profile}/>
    </div>}

    {(decision.kind === 'approve_effect' || decision.kind === 'reconcile_effect') && decision.proposal && <RequestPreview value={decision.proposal} decision={decision}/>}

    {secureForm && <SecureForm decision={decision} request={secureForm} cardBusy={busy} autoFocus={autoFocus}
      onResolved={() => onResolved('answer')} onDecline={() => resolve('deny')}/>}

    {!secureForm && handoff && <HandoffPanel decision={decision} handoff={handoff} busy={busy}/>}

    {review?.mainNote && !isResult && <div className="decision__review"><p><strong>이전 검토 의견</strong> {review.mainNote}</p></div>}
    </div>

    <div className={docked ? 'decision__response answer-panel__actions' : 'decision__response'}>
    {(recommendsApproval || fallback) && <div className="decision__review">
      {recommendsApproval && <p><strong>추천</strong> 승인 · 되돌릴 수 있는 요청입니다.</p>}
      {fallback && <p className="decision__review-auto">{fallback}</p>}
    </div>}

    {error && <InlineError>{error}</InlineError>}

    {secureForm ? null : isQuestion
      ? <>
        {options.length > 0 && !handoff && <div ref={docked ? answerScrollFade : undefined}
          className={docked ? 'decision__options answer-panel__choices scroll-fade' : 'decision__options'} role="group" aria-label="답 고르기">
          {options.map((option, index) => <button key={option} type="button" className={docked ? 'decision__option answer-panel__choice' : 'decision__option'} disabled={busy}
            data-recommended={option === recommended || undefined} onClick={() => resolve('answer', option)}>
            <kbd aria-hidden="true">{index + 1}</kbd>
            <span className="decision__option-label">{option}</span>
            {option === recommended && <span className="decision__recommend">추천</span>}
            <ArrowRight size={16} className="decision__option-arrow" aria-hidden="true"/>
          </button>)}
        </div>}
        {handoff && <div className="decision__actions">
          <Button variant="ghost" disabled={busy} onClick={() => resolve('deny')}>{labels.deny}</Button>
          <Button disabled={busy} onClick={() => resolve('answer', handoffDoneAnswer)}>
            {handoff.live ? busy ? '돌려주는 중…' : 'Ghost에게 돌려주기' : handoffDoneAnswer}
          </Button>
        </div>}
        {options.length > 0 || handoff
          ? <>
            <details className="decision__custom" open={customOpen} onToggle={event => {
              const details = event.currentTarget;
              if (docked && details.open && details.querySelector('summary') === document.activeElement) {
                details.querySelector('textarea')?.focus();
              }
              setCustomOpen(details.open);
            }}>
              <summary>{docked && <PenLine size={14} aria-hidden="true"/>}직접 답하기</summary>
              <AnswerField answer={answer} onChange={setAnswer} busy={busy} onSend={() => resolve('answer', answer)}/>
            </details>
          </>
          : <AnswerField answer={answer} onChange={setAnswer} busy={busy} onSend={() => resolve('answer', answer)}/>}
      </>
      : revising && reasonPrompt
        ? <form className="decision__revise" onSubmit={event => { event.preventDefault(); resolve('deny', reason); }}>
          <textarea ref={reasonRef} aria-label={reasonPrompt.label} value={reason} onChange={event => {
            setReason(event.target.value);
            if (isResult) remember(event.target.value);
          }} rows={2} maxLength={8192} disabled={busy}
            placeholder={reasonPrompt.placeholder}
            onKeyDown={event => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); backOut(); }
              else if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) { event.preventDefault(); resolve('deny', reason); }
            }}/>
          <div className="decision__actions">
            <Button type="button" variant="ghost" disabled={busy} onClick={backOut}>돌아가기</Button>
            <Button type="submit" disabled={busy} aria-keyshortcuts={approveKeys}>{labels.deny}</Button>
          </div>
        </form>
        : <footer className="decision__actions">
          <Button variant="ghost" disabled={busy} aria-keyshortcuts={reasonPrompt ? 'D' : undefined}
            title={reasonPrompt ? `${labels.deny} (D)` : undefined} onClick={event => { if (event.detail < 2) deny(); }}>{labels.deny}</Button>
          <Button variant={armed ? 'destructive' : 'default'} disabled={busy} data-armed={armed || undefined}
            aria-keyshortcuts={approveKeys} title={`${labels.approve} (${modKey}↵)`}
            onClick={event => { if (event.detail < 2) approve(); }}>{busy ? '전달 중…' : armed ? '한 번 더 눌러 실행 승인' : labels.approve}</Button>
          <span className="sr-only" role="status">{armed ? '위험을 확인해 주세요. 4초 안에 한 번 더 누르면 실행을 승인합니다.' : ''}</span>
        </footer>}
    </div>
  </article>;
}

/**
 * The kind of a decision as one mark: a shape any reader can tell apart, and the card's single color, saying how
 * hard it asks (2026-11-12). A checked result stays in ink; what only the owner answers is amber; running something
 * for them or a vault value is red.
 */
function KindMark({ decision }: { decision: Decision }) {
  const Icon = kindIcon(decision);
  return <span className="decision__kind" data-tone={decisionTone(decision)}><Icon size={14} aria-hidden="true"/>{decisionChip(decision)}</span>;
}

/** The Ghost's own report on a result: its full text, files and the completion criteria it was held to. */
function ResultReport({ text, artifacts, criteria, alone = false }: { text: string; artifacts: WorkResult['artifacts']; criteria: string; alone?: boolean }) {
  return <div className="decision__report" data-alone={alone || undefined}>
    {/* Focusable, so a keyboard can scroll a long report. */}
    {text && <div className="decision__report-text decision__detail--md" role="region" aria-label="결과 보고 전문" tabIndex={0}><MessageBody text={text}/></div>}
    {artifacts.length > 0 && <div className="decision__files">{artifacts.map(artifact => <ArtifactPreview key={`${artifact.digest}:${artifact.name}`} artifact={artifact}/>)}</div>}
    {criteria && <div className="decision__criteria"><span>완료 기준</span><p>{criteria}</p></div>}
  </div>;
}

function AnswerField({ answer, onChange, busy, onSend }: {
  answer: string; onChange(value: string): void; busy: boolean; onSend(): void;
}) {
  return <form className="decision__answer" onSubmit={event => { event.preventDefault(); onSend(); }}>
    <textarea aria-label="답변" value={answer} onChange={event => onChange(event.target.value)} rows={1} maxLength={8192} disabled={busy}
      placeholder="답변을 적어 주세요"
      onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); onSend(); } }}/>
    <Button type="submit" size="icon" aria-label="답변 보내기" title="답변 보내기" disabled={busy || !answer.trim()}>
      <ArrowUp/>
    </Button>
  </form>;
}

/** The fields one secure-form kind collects. */
const secureInputs: Record<VaultItemKind, readonly { key: keyof SecureFormValues; label: string; required?: boolean;
  password?: boolean; placeholder?: string; description?: string; autoComplete?: string }[]> = {
  login: [
    { key: 'username', label: '사용자 이름', required: true, autoComplete: 'off' },
    { key: 'password', label: '비밀번호', required: true, password: true, autoComplete: 'off' },
    { key: 'totp', label: '일회용 코드 시드', password: true, description: '비워 두어도 됩니다. 저장하면 Ghost가 코드를 직접 만듭니다.', autoComplete: 'off' },
  ],
  card: [
    { key: 'cardNumber', label: '카드 번호', required: true, autoComplete: 'cc-number' },
    { key: 'cardExpiry', label: '유효기간', required: true, placeholder: 'MM/YY', autoComplete: 'cc-exp' },
    { key: 'cardCvc', label: 'CVC', required: true, password: true, autoComplete: 'cc-csc' },
    { key: 'cardName', label: '카드 소유자 이름', required: true, autoComplete: 'cc-name' },
  ],
  contact: [
    { key: 'contactName', label: '이름', autoComplete: 'name' },
    { key: 'contactPhone', label: '전화', autoComplete: 'tel' },
    { key: 'contactEmail', label: '이메일', autoComplete: 'email' },
    { key: 'contactAddress', label: '주소', autoComplete: 'address-line1' },
    { key: 'contactAddressDetail', label: '상세주소', autoComplete: 'address-line2' },
    { key: 'contactPostalCode', label: '우편번호', autoComplete: 'postal-code' },
  ],
  secret: [{ key: 'value', label: '값', required: true, password: true, autoComplete: 'off' }],
  api: [
    { key: 'username', label: '클라이언트 ID', autoComplete: 'off' },
    { key: 'value', label: '비밀 키', required: true, password: true, autoComplete: 'off' },
  ],
};

/**
 * The vault answer of a secure-form question: kind-shaped fields, the 저장 choice,
 * and a submit that posts to the vault route only — the answer API never sees a value.
 */
function SecureForm({ decision, request, cardBusy, autoFocus, onResolved, onDecline }: {
  decision: Decision;
  request: SecureFormRequest;
  cardBusy: boolean;
  autoFocus: boolean;
  onResolved(): void;
  onDecline(): void;
}) {
  const { client } = useHost();
  const [values, setValues] = useState<SecureFormValues>(emptySecureForm);
  const [save, setSave] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const formRef = useRef<HTMLFormElement>(null);
  useEffect(() => { if (autoFocus) formRef.current?.querySelector<HTMLInputElement>('input')?.focus({ preventScroll: true }); }, [autoFocus, decision.id]);
  const disabled = busy || cardBusy;
  const submit = () => {
    if (disabled) return;
    const built = secureFormBody(request, values, save);
    if ('error' in built) { setError(built.error); return; }
    setBusy(true); setError('');
    void client.vaultRequestAnswer(decision.id, built.body)
      .then(() => { haptic(); onResolved(); })
      .catch(reason => { setError(reason instanceof Error ? reason.message : '금고에 전달하지 못했습니다. 다시 시도해 주세요.'); setBusy(false); });
  };
  // The host repeats the proposal reason in the decision detail; show it once.
  const reason = request.reason.trim() && request.reason.trim() !== decision.detail.trim() && <p className="decision__request-reason">{request.reason}</p>;
  return <form ref={formRef} className="decision__secure" onSubmit={event => { event.preventDefault(); submit(); }}>
    {request.origin && <p className="decision__secure-origin"><KeyRound size={13} aria-hidden="true"/>{request.origin}</p>}
    {reason}
    {!request.origin && (request.kind === 'login' || request.kind === 'api') && <div className="decision__secure-fields">
      <FormField label="주소" description={request.kind === 'login' ? '이 로그인을 저장할 https:// 주소입니다.' : undefined} required>
        {control => <Input {...control} type="text" placeholder="https://example.com" value={values.origin} disabled={disabled}
          onChange={event => setValues(current => ({ ...current, origin: event.target.value }))}/>}
      </FormField>
    </div>}
    <div className="decision__secure-fields">
      {secureInputs[request.kind].map(field => <FormField key={field.key} label={field.label} description={field.description} required={field.required}>
        {control => <Input {...control} type={field.password ? 'password' : 'text'} autoComplete={field.autoComplete}
          inputMode={request.kind === 'card' && (field.key === 'cardNumber' || field.key === 'cardExpiry' || field.key === 'cardCvc') ? 'numeric' : undefined}
          placeholder={field.placeholder} value={values[field.key]} disabled={disabled}
          onChange={event => setValues(current => ({ ...current, [field.key]: event.target.value }))}/>}
      </FormField>)}
    </div>
    <label className="decision__secure-save">
      <Checkbox checked={save} disabled={disabled} onCheckedChange={checked => setSave(checked === true)}/>
      <span>금고에 저장</span>
      <small>끄면 24시간 뒤 사라지는 일회용 항목으로 저장합니다.</small>
    </label>
    {error && <InlineError>{error}</InlineError>}
    <div className="decision__actions">
      <Button variant="ghost" type="button" disabled={disabled} onClick={onDecline}>거부</Button>
      <Button type="submit" disabled={disabled}>{busy ? '전달 중…' : '금고에 전달'}</Button>
    </div>
  </form>;
}

/** The wire names of a card fill in the words the owner reads. */
const cardFieldLabels: Record<string, string> = {
  card_number: '카드 번호', card_expiry: '유효기간', card_expiry_month: '유효기간 월',
  card_expiry_year: '유효기간 년', card_cvc: 'CVC', card_name: '소유자 이름',
};

/** The exact action a Ghost wants to run: short payloads inline, long ones one click away. */
function RequestPreview({ value, decision }: { value: Record<string, unknown>; decision: Decision }) {
  const command = typeof value.command === 'string' ? value.command : null;
  if (command) {
    // A host command proposal: why, where, what, and how risky. The command stays monospace.
    const cwd = typeof value.cwd === 'string' && value.cwd ? value.cwd : null;
    const reason = typeof value.reason === 'string' ? value.reason.trim() : '';
    const risk = typeof value.risk === 'string' && value.risk ? value.risk : null;
    return <div className="decision__request-block">
      {reason && <p className="decision__request-reason">{reason}</p>}
      {cwd && <p className="decision__request-location"><span>작업 위치</span> <code>{cwd}</code></p>}
      <pre className="decision__request">{command}</pre>
      {risk && <p className="decision__request-risk" data-risk={commandRiskIsHigh(value) ? 'high' : undefined}>{risk}</p>}
    </div>;
  }
  // A protected card fill at checkout: the merchant and total the host read off the page, the card, and the fields it types into.
  const fields = Array.isArray(value.fields) && value.fields.every(field => typeof field === 'string') ? value.fields as string[] : null;
  const merchant = typeof value.merchant === 'string' && value.merchant ? value.merchant : null;
  if (merchant && fields) {
    const total = typeof value.total === 'string' && value.total ? value.total : '금액을 읽지 못함';
    const reason = typeof value.reason === 'string' ? value.reason.trim() : '';
    const card = typeof value.itemTitle === 'string' && value.itemTitle ? value.itemTitle : '카드';
    const last4 = typeof value.last4 === 'string' && value.last4 ? ` •••• ${value.last4}` : '';
    return <div className="decision__request-block">
      {reason && <p className="decision__request-reason">{reason}</p>}
      <dl className="decision__facts">
        <div><dt>상점</dt><dd>{merchant}</dd></div>
        <div><dt>금액</dt><dd className="tabular">{total}</dd></div>
        <div><dt>카드</dt><dd>{card}{last4}</dd></div>
        {fields.length > 0 && <div><dt>채우는 항목</dt><dd>{fields.map(field => cardFieldLabels[field] ?? field).join(', ')}</dd></div>}
      </dl>
      <p className="decision__request-risk">승인하면 이 사이트의 입력란에 카드 정보를 채웁니다.</p>
    </div>;
  }
  const json = JSON.stringify(value, null, 2);
  if (merchant) {
    const page = value.page && typeof value.page === 'object' ? value.page as { checkout?: unknown } : null;
    const total = typeof value.total === 'string' && value.total ? value.total : page?.checkout ? '페이지에서 읽지 못했습니다 · 화면에서 직접 확인하세요' : '없음';
    const reason = typeof value.reason === 'string' ? value.reason.trim() : '';
    const target = typeof value.description === 'string' ? value.description : null;
    return <div className="decision__request-block">
      {reason && <p className="decision__request-reason">{reason}</p>}
      <dl className="decision__facts">
        <div><dt>상점</dt><dd>{merchant}</dd></div>
        <div><dt>금액</dt><dd className="tabular">{total}</dd></div>
        {target && <div><dt>누를 곳</dt><dd>{target}</dd></div>}
      </dl>
      <p className="decision__request-risk">승인 뒤 금액이나 사이트가 바뀌면 누르지 않습니다.</p>
      <RawRequest json={json}/>
    </div>;
  }
  // A protected card field: which site gets which card.
  if (typeof value.itemTitle === 'string') {
    const last4 = typeof value.last4 === 'string' && value.last4 ? ` •••• ${value.last4}` : '';
    const site = typeof value.origin === 'string' ? value.origin : typeof value.url === 'string' ? value.url : '';
    return <div className="decision__request-block">
      <dl className="decision__facts">
        <div><dt>사이트</dt><dd>{site}</dd></div>
        <div><dt>카드</dt><dd>{value.itemTitle}{last4}</dd></div>
      </dl>
      <p className="decision__request-risk">승인하면 이 사이트의 입력란에 카드 정보를 채웁니다.</p>
      <RawRequest json={json}/>
    </div>;
  }
  // A standing activity: what it watches, where it runs, what it may use, how far it may go.
  const config = activityConfigOf(value);
  if (config) return <div className="decision__request-block">
    <dl className="decision__facts">
      <div><dt>지켜볼 것</dt><dd>{sourceSummary(config.source)}</dd></div>
      <div><dt>실행 위치</dt><dd>{executionLabel[config.execution.kind]}</dd></div>
      <div><dt>쓸 도구</dt><dd>{config.tools.length ? config.tools.map(tool => toolLabels[tool] ?? tool).join(', ') : '없음'}</dd></div>
      <div><dt>한도</dt><dd>{policySummary(config.policy)}</dd></div>
    </dl>
    <RawRequest json={json}/>
  </div>;
  const browser = browserEffectEvidence(decision);
  if (browser) return <div className="decision__request-block">
    <dl className="decision__facts">
      <div><dt>사이트</dt><dd>{browser.site ?? '확인되지 않음'}</dd></div>
      <div><dt>동작</dt><dd>{browser.actionLabel}</dd></div>
      <div><dt>대상</dt><dd>{browser.verifiedTarget ?? (browser.ref ? `확인되지 않음 (${browser.ref})` : '확인되지 않음')}</dd></div>
    </dl>
    <p className="decision__request-risk" data-risk="high">이 동작으로 페이지에서 무엇이 바뀔지는 미리 알 수 없습니다. 사이트와 맥락을 확인한 뒤 결정해 주세요.</p>
    <RawRequest json={json}/>
  </div>;
  // Anything else: the detail above already says it in words; the raw request stays one click away.
  return <RawRequest json={json}/>;
}

/** The exact request as sent, folded: a person reads the facts above, not JSON. */
function RawRequest({ json }: { json: string }) {
  return <details className="decision__request-more"><summary>요청 원문 보기</summary><pre className="decision__request">{json}</pre></details>;
}

function activityConfigOf(value: Record<string, unknown>): ActivityConfig | null {
  const config = value.config as Partial<ActivityConfig> | undefined;
  return config && typeof config === 'object' && config.source && config.execution && Array.isArray(config.tools) && config.policy ? config as ActivityConfig : null;
}

/** The Ghost-wide overview has no conversation ID. A chat only owns its own questions and work tree. */
export function chatDecisions(state: State, ghostId: string, conversationId: string | null,
  works = conversationWorks(state.works, conversationId, null)): Decision[] {
  const threads = new Set(works.map(work => work.id));
  return pendingDecisions(state)
    .filter(decision => conversationId === null ? decision.ghostId === ghostId
      : decision.workId !== null ? threads.has(decision.workId)
      : decision.ghostId === ghostId && decision.conversationId === conversationId)
    .sort((a, b) => a.createdAt - b.createdAt);
}

/**
 * Pending decisions as a browsable queue. The active item stays fully actionable;
 * named queue entries show what else is waiting without decorative stacked cards.
 */
export function DecisionDeck({ state, navigate, focusId, overview = false, docked = false, decisions, onOpenWork }: {
  state: State;
  navigate(path: string): void;
  focusId?: string | null;
  overview?: boolean;
  docked?: boolean;
  /** The pending decisions to stack, oldest first; every pending decision when omitted. */
  decisions?: Decision[];
  onOpenWork?(workId: string): void;
}) {
  const { client } = useHost();
  const later = useLater();
  // 미룬 것은 이 기기에서 맨 뒤로 — 넘기고 나면 같은 자리에 다음 결정이 올라온다.
  const pending = ownerOrder(decisions ?? pendingDecisions(state), later);
  const [pick, setPick] = useState(() => {
    const index = Math.max(0, pending.findIndex(decision => decision.id === focusId));
    return { id: pending[index]?.id ?? null, index };
  });
  const [focusNext, setFocusNext] = useState(false);
  const swipe = useRef<{ touch: Pick<Touch, 'identifier' | 'clientX' | 'clientY'>; decisionId: string } | null>(null);
  const [error, setError] = useState('');
  /** What the owner just did; `stays` when the decision still waits (deferred), so it still counts. */
  const [settled, setSettled] = useState<{ id: string; text: string; stays?: boolean } | null>(null);
  const focusPosition = pending.findIndex(decision => decision.id === focusId);
  useEffect(() => { if (focusPosition >= 0) setPick({ id: focusId!, index: focusPosition }); }, [focusId]); // eslint-disable-line react-hooks/exhaustive-deps
  // Urgent decisions sort ahead of calm ones, so one arriving must not swap the card under the owner: the deck follows
  // the card it shows. When that card leaves (resolved, handed over), the one now in its place takes over.
  const tracked = pick.id ? pending.findIndex(decision => decision.id === pick.id) : -1;
  const at = tracked >= 0 ? tracked : Math.min(pick.index, Math.max(0, pending.length - 1));
  const shownId = pending[at]?.id ?? null;
  useEffect(() => { if (shownId !== pick.id || at !== pick.index) setPick({ id: shownId, index: at }); }, [shownId, at]); // eslint-disable-line react-hooks/exhaustive-deps
  const show = (position: number) => setPick({ id: pending[position]?.id ?? null, index: position });
  useEffect(() => {
    if (!settled) return;
    const timer = setTimeout(() => setSettled(null), 2400);
    return () => clearTimeout(timer);
  }, [settled]);
  // The deck stays mounted while its acknowledgement shows, so the last resolution is still announced.
  if (!pending.length && !settled) return null;
  const rest = settled ? pending.filter(decision => settled.stays || decision.id !== settled.id).length : 0;
  const ack = settled ? `${settled.text} · ${rest ? `다음 확인 ${rest}건` : '남은 확인 없음'}` : '';
  const current = pending[at] as Decision | undefined;
  const canLater = !!current && pending.length > 1 && pending.indexOf(current) < pending.length - 1;
  const deferCurrent = () => {
    if (!current || !canLater) return;
    // The deferred card moves to the back; the next one takes its place.
    deferDecision(current.id); setPick({ id: pending[at + 1]?.id ?? null, index: at });
    setSettled({ id: current.id, text: '나중에 보도록 뒤로 보냈습니다', stays: true }); setFocusNext(true);
  };
  const ghostName = state.ghosts.find(ghost => ghost.id === current?.ghostId)?.name ?? 'Ghost';
  const workTitle = current?.workId ? state.works.find(work => work.id === current.workId)?.title : undefined;
  const names = new Map(state.ghosts.map(ghost => [ghost.id, ghost.name]));
  // ←/→ (or [ ]) page like the arrows when no text field has focus; the new card takes focus so paging continues.
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    // Only the card itself or the deck's own controls page; a focused preview, media or scroll box keeps its arrows.
    const target = event.target as Element;
    if (!(target.matches('.decision') || target.closest('.deck__head, .deck__index'))) return;
    // L: 나중에 (자리로 읽어 한글 자판 ㅣ 에서도 된다).
    if (event.code === 'KeyL' && !event.repeat) { event.preventDefault(); deferCurrent(); return; }
    const step = event.key === 'ArrowLeft' || event.key === '[' ? -1 : event.key === 'ArrowRight' || event.key === ']' ? 1 : 0;
    const next = at + step;
    if (!step || next < 0 || next >= pending.length) return;
    event.preventDefault(); show(next); setFocusNext(true);
  };
  return <section className="deck" aria-label="확인 필요" data-overview={overview || undefined} data-docked={docked || undefined} onKeyDown={onKeyDown}
    data-pageable={pending.length > 1 || undefined}
    onTouchStart={event => {
      const touch = event.touches[0];
      const target = event.target as Element;
      // Leave the system edges, evidence, answer controls and pinch zoom to the platform.
      swipe.current = current && pending.length > 1 && event.touches.length === 1 &&
        touch.clientX > 24 && touch.clientX < window.innerWidth - 24 &&
        target.closest('.deck__head, .decision__heading') && !target.closest('button, a') && !event.currentTarget.querySelector('.decision[data-editing]')
        ? { touch, decisionId: current.id } : null;
    }}
    onTouchMove={event => {
      if (swipe.current && (event.touches.length !== 1 || Math.abs(event.touches[0].clientY - swipe.current.touch.clientY) > 24)) swipe.current = null;
    }}
    onTouchCancel={() => { swipe.current = null; }}
    onTouchEnd={event => {
      const start = swipe.current;
      swipe.current = null;
      const end = event.changedTouches[0];
      if (!start || start.decisionId !== current?.id || !end || end.identifier !== start.touch.identifier ||
        event.touches.length || Math.abs(end.clientY - start.touch.clientY) > 24 || window.getSelection()?.isCollapsed === false) return;
      const dx = end.clientX - start.touch.clientX;
      const next = at + (dx < 0 ? 1 : -1);
      if (Math.abs(dx) >= 56 && next >= 0 && next < pending.length) show(next);
    }}>
    {/* Docked, a single card speaks for itself; the head appears only to browse several. */}
    {current && (!docked || pending.length > 1) && <header className="deck__head">
      {!docked && <h2 className="section-title">확인 필요</h2>}
      <div className="deck__quick">
        {canLater && <button type="button" title="나중에 (L)" aria-keyshortcuts="L" onClick={deferCurrent}>나중에</button>}
      </div>
      {pending.length > 1 && <div className="deck__nav">
        <span className="tabular" aria-live="polite">{at + 1} / {pending.length}</span>
        <button type="button" aria-label="이전 항목" title="이전 항목 (←)" aria-keyshortcuts="ArrowLeft" disabled={at === 0} onClick={() => show(at - 1)}><ChevronLeft size={15}/></button>
        <button type="button" aria-label="다음 항목" title="다음 항목 (→)" aria-keyshortcuts="ArrowRight" disabled={at === pending.length - 1} onClick={() => show(at + 1)}><ChevronRight size={15}/></button>
      </div>}
    </header>}
    {current && <div className="deck__body">
      {!docked && pending.length > 1 && <ol className="deck__index" aria-label="확인 필요 목록">{pending.map((decision, position) => <li key={decision.id}>
        <button type="button" aria-current={position === at || undefined} onClick={() => { show(position); setFocusNext(true); }}>
          <span className="deck__position tabular" aria-hidden="true">{position + 1}</span>
          <span className="deck__index-copy"><span>{decisionHeading(decision, state)}</span>
            <small>{names.get(decision.ghostId) ?? 'Ghost'} · {decisionChip(decision)}</small></span>
        </button>
      </li>)}</ol>}
      <div className="deck__top" key={current.id}>
          <DecisionCard decision={current} ghostName={ghostName} workTitle={workTitle} autoFocus={focusNext || current.id === focusId} docked={docked}
            onOpenWork={onOpenWork ?? (id => navigate(`/work/${encodeURIComponent(id)}`))}
            onResolved={outcome => { setSettled({ id: current.id, text: resolvedText(current.kind, outcome) }); setFocusNext(true); }}/>
      </div>
    </div>}
    {error && <InlineError>{error}</InlineError>}
    {/* Always in the same place, so a screen reader hears each change; empty, it takes no room. */}
    <p className="deck__ack" role="status" aria-live="polite">{ack}</p>
  </section>;
}
