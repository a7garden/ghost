import type { ReactNode } from 'react';
import { ArrowUpLeft } from 'lucide-react';
import './ConversationStart.css';

/** A first turn belongs to the same reading column as the conversation it will become. */
export function ConversationStart({ title, mark, drafts, locked, onChoose, children }: {
  title: string;
  mark?: ReactNode;
  children?: ReactNode;
  drafts?: readonly string[];
  locked?: boolean;
  onChoose?(draft: string): void;
}) {
  return <div className="conversation-start">
    <div className="conversation-start__lead">
      {mark && <span className="conversation-start__mark" aria-hidden="true">{mark}</span>}
      <h2>{title}</h2>
    </div>
    {children}
    {onChoose && drafts?.length ? <div className="conversation-start__drafts" role="group" aria-label="대화 시작 제안">
      {drafts.map(draft => <button type="button" data-a7-action="secondary" key={draft} disabled={locked} onClick={() => onChoose(draft)}>
        <span>{draft}</span><ArrowUpLeft size={16} aria-hidden="true"/>
      </button>)}
    </div> : null}
  </div>;
}
