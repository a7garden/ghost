import { useId, useState } from 'react';
import { ChevronDown, ChevronUp, CircleAlert } from 'lucide-react';
import type { Decision, State } from '@ghost/contract';
import { deadlineText, DecisionDeck } from './Decision';
import { decisionHeading } from './decisionText';
import { ownerOrder, useLater } from './decisionQueue';
import { useNow } from './time';
import { useCompact } from '../ui/adaptive';
import '../ui/answer-panel.css';
import './chat-decisions.css';

/** Summarize the first request in the same order as the deck. */
export function chatPendingSummary(decisions: Decision[], later: Record<string, number>, state: State, now: number): {
  count: string;
  lead: string;
  due: string | null;
} {
  const [first] = ownerOrder(decisions, later);
  return {
    count: `확인 필요 ${decisions.length}건`,
    lead: decisionHeading(first, state),
    due: deadlineText(first, now),
  };
}

/** Folding changes disclosure only; resolution always goes through DecisionDeck. */
export function ChatDecisions({ state, navigate, decisions, onOpenWork }: {
  state: State;
  navigate(path: string): void;
  /** The pending decisions of this conversation, oldest first. */
  decisions: Decision[];
  onOpenWork(workId: string): void;
}) {
  const compact = useCompact();
  const [disclosure, setDisclosure] = useState<'unopened' | 'open' | 'closed'>('unopened');
  const open = disclosure === 'open';
  const bodyId = useId();
  const later = useLater();
  const now = useNow();
  const deck = <DecisionDeck state={state} navigate={navigate} decisions={decisions} onOpenWork={onOpenWork} docked/>;
  const canToggle = compact && decisions.length > 0;
  const summary = canToggle && !open ? chatPendingSummary(decisions, later, state, now) : null;
  return <div className="chat-decisions" data-compact={compact || undefined} data-open={compact && open || undefined}>
    {canToggle && <button type="button" title={open ? '접기' : undefined} className="chat-decisions__row" aria-expanded={open} aria-controls={bodyId} data-collapse={!summary || undefined}
      onClick={() => setDisclosure(open ? 'closed' : 'open')}>
      {summary ? <>
        <CircleAlert size={16} aria-hidden="true"/>
        <span className="chat-decisions__count">{summary.count}</span>
        <span className="chat-decisions__lead">{summary.lead}</span>
        {summary.due && <span className="chat-decisions__due">{summary.due}</span>}
        <ChevronUp size={16} aria-hidden="true"/>
      </> : <><span className="sr-only">접기</span><ChevronDown size={17} aria-hidden="true"/></>}
    </button>}
    <div className="chat-decisions__body" id={bodyId} hidden={compact && !open}>{(!compact || disclosure !== 'unopened') && deck}</div>
  </div>;
}
