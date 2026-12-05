import { desktopInvoke, isDesktopShell } from '../host/desktop';
import { shell } from '../host/shell';
import { placeWorkspaceTab, readSavedWorkspace, workspaceStorageKey, writeWorkspace } from './projectWorkspaceLayout';

type WorkspaceWindow = { scopeId: string; tabId: string };
const CLOSE_EVENT = 'ghost:project-window-close';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SCOPE_ID = /^[a-z0-9_-]{1,128}$/i;

export function readWorkspaceWindow(): WorkspaceWindow | null {
  if (typeof window === 'undefined') return null;
  const params = new URLSearchParams(window.location.search);
  const scopeId = params.get('workspace-project');
  const tabId = params.get('workspace-tab');
  return scopeId && SCOPE_ID.test(scopeId) && tabId && UUID.test(tabId) ? { scopeId, tabId } : null;
}

export function allowWorkspaceWindows(): boolean {
  return typeof window !== 'undefined' && !readWorkspaceWindow()
    && (isDesktopShell() || (!shell && !window.matchMedia('(pointer: coarse)').matches));
}

export async function openWorkspaceWindow(scopeId: string, tabId: string): Promise<void> {
  if (isDesktopShell()) {
    await desktopInvoke('open_project_tab_window', { scopeId, tabId });
    return;
  }
  const url = new URL('/', window.location.origin);
  url.searchParams.set('workspace-tab', tabId);
  url.searchParams.set('workspace-project', scopeId);
  url.hash = `/scopes/${encodeURIComponent(scopeId)}`;
  // Run while the click or drop still carries activation; do not await before opening.
  const popup = window.open(url, `ghost-project-tab-${tabId}`, 'popup,width=1040,height=760');
  if (!popup) throw new Error('팝업이 차단됐습니다. 팝업을 허용한 뒤 탭 메뉴에서 다시 열어 주세요.');
  popup.focus();
}

export async function closeWorkspaceWindow(): Promise<void> {
  if (isDesktopShell()) await desktopInvoke('close_project_tab_window');
  else window.close();
}

export async function returnWorkspaceWindow(scopeId: string, tabId: string): Promise<void> {
  const value = readSavedWorkspace(scopeId);
  if (value) {
    const next = placeWorkspaceTab(value, tabId, false);
    if (next !== value && !writeWorkspace(scopeId, next)) throw new Error('탭을 저장할 수 없어 창을 그대로 두었습니다.');
  }
  try {
    if (isDesktopShell()) await desktopInvoke('focus_project_workspace', { scopeId });
    else if (window.opener && !window.opener.closed && window.opener.location.origin === window.location.origin) {
      const [path, query] = window.opener.location.hash.slice(1).split('?');
      if (!path.startsWith('/scopes/') || new URLSearchParams(query).get('view') !== 'documents') {
        window.opener.location.hash = `/scopes/${encodeURIComponent(scopeId)}?legacyChat=1`;
      }
      window.opener.focus();
    }
  } finally { await closeWorkspaceWindow(); }
}

/** The destination owns the durable move. A successful drop invalidates the child window, even on another route. */
export function watchWorkspaceWindow({ scopeId, tabId }: WorkspaceWindow, onError: (message: string) => void): () => void {
  let closing = false;
  const run = (action: () => Promise<void>) => {
    if (closing) return;
    closing = true;
    void action().catch(reason => {
      closing = false;
      onError(reason instanceof Error ? reason.message : String(reason));
    });
  };
  const synchronize = () => {
    const value = readSavedWorkspace(scopeId);
    if (value?.tabs.some(tab => tab.id === tabId && !tab.detached)) run(closeWorkspaceWindow);
  };
  const onStorage = (event: StorageEvent) => { if (event.key === workspaceStorageKey(scopeId)) synchronize(); };
  const onClose = (event: Event) => {
    event.preventDefault();
    run(() => returnWorkspaceWindow(scopeId, tabId));
  };
  window.addEventListener('storage', onStorage);
  window.addEventListener('focus', synchronize);
  window.addEventListener(CLOSE_EVENT, onClose);
  synchronize();
  return () => {
    window.removeEventListener('storage', onStorage);
    window.removeEventListener('focus', synchronize);
    window.removeEventListener(CLOSE_EVENT, onClose);
  };
}
