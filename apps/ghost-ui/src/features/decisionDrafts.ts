import { createContext, useContext, useEffect, useState } from 'react';
import { isOrdinaryQuestion, type Decision } from '@ghost/contract';

/** One window's unsent answers, shared across the inbox, chat and work details. */
export const DecisionDrafts = createContext<Map<string, string> | null>(null);

export function canKeepDraft(decision: Decision) {
  return decision.state === 'pending' && (isOrdinaryQuestion(decision) || decision.kind === 'accept_result');
}

export function useDecisionDrafts(decisions?: Decision[]) {
  const [drafts] = useState(() => new Map<string, string>());
  useEffect(() => {
    if (!drafts.size) return;
    const pending = new Set(decisions?.filter(canKeepDraft).map(row => row.id));
    for (const id of drafts.keys()) if (!pending.has(id)) drafts.delete(id);
  }, [decisions, drafts]);
  return drafts;
}

export function useDecisionDraft(decision: Decision) {
  const drafts = useContext(DecisionDrafts);
  const [initial] = useState(() => canKeepDraft(decision) ? drafts?.get(decision.id) ?? '' : '');
  const remember = (text: string) => {
    if (!drafts || !canKeepDraft(decision)) return;
    if (text) drafts.set(decision.id, text);
    else drafts.delete(decision.id);
  };
  return [initial, remember] as const;
}
