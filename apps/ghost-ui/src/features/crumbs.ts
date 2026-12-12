import type { State, Work } from '@ghost/contract';
import { routeLabels, uiTerms } from '../uiText';
import { conversationName } from './conversationThreads';
import { workbenchPath } from './workbenchRoute';
import { ghostSettingsDetail, ghostSettingsDetails, ghostSettingsPath, isSettingsId, settingsPages, settingsParent } from '../pets/settingsNavigation';

/** One step of where a page sits; `path` is null for the page itself. */
export interface Crumb { label: string; path: string | null }

/** A Work and the Works above it, root first. Stops at a missing or cyclic parent. */
function lineage(state: State, workId: string): Work[] {
  const chain: Work[] = [];
  const seen = new Set<string>();
  for (let work = state.works.find(item => item.id === workId); work && !seen.has(work.id); work = work.parentId ? state.works.find(item => item.id === work!.parentId) : undefined) {
    seen.add(work.id);
    chain.unshift(work);
  }
  return chain;
}

/**
 * The title bar's breadcrumb for a route: the destination, then the thing inside it, then what is
 * open inside that (a thread and the threads it was delegated from).
 */
export function crumbsFor(route: string, state: State | null): Crumb[] {
  const [path = '', query = ''] = route.split('?');
  const params = new URLSearchParams(query);
  const [, section = '', rawId] = path.split('/');
  const id = rawId ? decodeURIComponent(rawId) : null;
  switch (section) {
    case 'home':
      return [{ label: routeLabels.conversations, path: null }];
    case 'conversations':
      return [{ label: '대화 기록', path: null }];
    case 'workspace':
      return [{ label: routeLabels.conversations, path: '/conversations' }, { label: '작업실', path: null }];
    case 'inbox':
      return [{ label: uiTerms.inbox, path: null }];
    case 'mail':
      return [{ label: routeLabels.mail, path: null }];
    case 'coding':
      return !id || path === workbenchPath(null) ? [
        { label: routeLabels.scopes, path: '/scopes' },
        { label: routeLabels.unscopedCoding, path: null },
      ] : [{ label: routeLabels.coding, path: null }];
    case 'goals':
      return [{ label: uiTerms.goals, path: null }];
    case 'work': {
      if (!id) return params.get('view') === 'metrics'
        ? [{ label: uiTerms.work, path: '/work' }, { label: uiTerms.metrics, path: null }]
        : [{ label: uiTerms.work, path: null }];
      const chain = state ? lineage(state, id) : [];
      if (!chain.length) return [{ label: uiTerms.work, path: null }];
      return [
        { label: uiTerms.work, path: '/work' },
        ...chain.map((work, index) => ({ label: work.title, path: index === chain.length - 1 ? null : `/work/${encodeURIComponent(work.id)}` })),
      ];
    }
    case '':
    case 'ghosts': {
      const ghost = state?.ghosts.find(item => id === null ? item.isDefault : item.id === id);
      const origin = id && !ghost?.isDefault ? `/ghosts/${encodeURIComponent(id)}` : '/';
      const conversationId = params.get('conversation');
      const base = `${origin}${conversationId ? `?conversation=${encodeURIComponent(conversationId)}` : ''}`;
      const threadId = params.get('thread');
      const conversation = conversationId && conversationId !== ghost?.directConversationId ? state?.conversations.find(item => item.id === conversationId) : undefined;
      const thread = threadId && state ? lineage(state, threadId) : [];
      const crumbs: Crumb[] = [{ label: ghost && !ghost.isDefault ? `보관된 대화 · ${ghost.name}` : routeLabels.conversations, path: conversation || thread.length ? origin : null }];
      if (conversation) crumbs.push({ label: conversation.title ? conversationName(conversation, ghost) : '이전 대화', path: thread.length ? base : null });
      thread.forEach((work, index) => crumbs.push({
        label: work.title,
        path: index === thread.length - 1 ? null : `${base}${base.includes('?') ? '&' : '?'}thread=${encodeURIComponent(work.id)}`,
      }));
      return crumbs;
    }
    case 'scopes': {
      const space = id ? state?.scopes.find(item => item.id === id) : undefined;
      return space ? [{ label: routeLabels.scopes, path: '/scopes' }, { label: space.name, path: null }] : [{ label: routeLabels.scopes, path: null }];
    }
    case 'settings': {
      if (id === 'orchestration') return [{ label: uiTerms.settings, path: '/settings' }, { label: uiTerms.orchestration, path: null }];
      const tab = params.get('tab');
      if (!isSettingsId(tab)) return [{ label: uiTerms.settings, path: null }];
      const detail = tab === 'team' ? ghostSettingsDetail(params.get('detail')) : undefined;
      return [
        { label: uiTerms.settings, path: '/settings' },
        { label: settingsPages[settingsParent(tab)].label, path: detail ? ghostSettingsPath() : null },
        ...(detail ? [{ label: ghostSettingsDetails[detail], path: null }] : []),
      ];
    }
    default:
      return [{ label: '찾을 수 없는 화면', path: null }];
  }
}
