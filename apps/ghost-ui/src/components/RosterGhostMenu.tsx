import { LayoutList, MessageCircle, Settings2 } from 'lucide-react';
import type { ReactNode } from 'react';
import type { Ghost } from '@ghost/contract';
import { stateLabel, type Presence } from '../features/ghostState';
import { PresenceAvatar } from './agent';
import { RosterRowContext, RosterRowSummary } from './RosterRowContext';
import { uiTerms } from '../uiText';

export function RosterGhostMenu({ ghost, presence, onOpen, navigate, peek, children }: {
  ghost: Ghost;
  presence: Presence;
  onOpen(): void;
  navigate(path: string): void;
  peek?: boolean;
  children: ReactNode;
}) {
  const id = encodeURIComponent(ghost.id);
  const activity = presence.rank === 2 ? presence.line : stateLabel[presence.state];
  const status = ghost.state === 'paused'
    ? presence.state === 'idle' ? '일시 중지' : `일시 중지 · ${activity}`
    : activity ?? undefined;
  return <RosterRowContext name={ghost.name} peek={peek}
    summary={<RosterRowSummary name={ghost.name} status={status} subject={presence.line && presence.line !== activity ? presence.line : undefined}
      icon={<PresenceAvatar ghostId={ghost.id} state={presence.state} size={26}/>}/>}
    destinations={[
      { label: '대화 열기', icon: MessageCircle, open: onOpen },
      { label: uiTerms.work, icon: LayoutList, open: () => navigate(`/work?ghost=${id}`) },
      { label: uiTerms.ghostSettings, icon: Settings2, open: () => navigate(`/settings?tab=team&ghost=${id}`) },
    ]}>{children}</RosterRowContext>;
}
