import type { Ghost, State } from '@ghost/contract';
import { ghostPresence, visibleGhosts, type Presence } from '../features/ghostState';
import { GhostCharacter } from '../pets/GhostCharacter';
import { defaultBodyColor } from '../pets/appearance';
import type { CompanionPreferences } from './preferences';
import { companionActivity } from './WorkShelf';
import './companion.css';

export function companionPins(ghosts: readonly Ghost[], ghostIds: CompanionPreferences['ghostIds']) {
  const available = visibleGhosts(ghosts);
  const main = available.find(ghost => ghost.isDefault);
  const fallback = main ? [main] : [];
  const selected = ghostIds === null ? fallback : available.filter(ghost => ghostIds.includes(ghost.id));
  return { available, selected, visible: selected.length ? selected : fallback };
}

export const companionPortraitSize = { s: 84, m: 112, l: 140 } as const;

export function CompanionAvatar({ ghost, state, preferences, presence, showSummary = true }: {
  ghost: Ghost; state: State; preferences: CompanionPreferences; presence?: Presence; showSummary?: boolean;
}) {
  const activity = showSummary && preferences.bubble ? companionActivity(ghost, state) : null;
  presence ??= activity?.presence ?? ghostPresence(ghost, state);
  const size = companionPortraitSize[preferences.size];
  const summary = activity ? activity.summary ?? '대기 중' : null;
  return <span className="companion-avatar" data-presence={presence.state} data-size={preferences.size}>
    {summary && <span className="companion-summary">{summary}</span>}
    <span className="companion-body">
      <GhostCharacter size={size} state={presence.state === 'working' ? 'running' : 'idle'} color={ghost.look.body} fallback={defaultBodyColor(ghost.id)} shape={ghost.look.shape} face={ghost.look.face} mark={ghost.look.mark}/>
      {presence.state === 'attention' && <span className="companion-attention" role="img" aria-label="확인 필요">!</span>}
    </span>
  </span>;
}
