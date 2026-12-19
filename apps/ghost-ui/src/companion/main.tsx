import '../ui/styles.css';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { createRoot } from 'react-dom/client';
import { HostProvider, useHost } from '../host/context';
import { useHostState } from '../host/store';
import { desktopInvoke } from '../host/desktop';
import { stateLabel } from '../features/ghostState';
import { CompanionAvatar, companionPins, companionPortraitSize } from './Avatar';
import { measureCompanion } from './geometry';
import { readCompanionPreferences, saveCompanionPreferences, useCompanionPreferences } from './preferences';
import { companionShellState, selectCompanionChat } from './transport';
import { companionActivity, WorkShelf } from './WorkShelf';
import './companion.css';

const systemDark = matchMedia('(prefers-color-scheme: dark)');
const applyTheme = () => {
  document.documentElement.dataset.a7Scope = systemDark.matches ? 'dark' : 'light';
  document.documentElement.classList.toggle('dark', systemDark.matches);
};
applyTheme();
systemDark.addEventListener('change', applyTheme);

function nextFrame() {
  const { promise, resolve } = Promise.withResolvers<void>();
  requestAnimationFrame(() => resolve());
  return promise;
}

function Companion() {
  const { store } = useHost();
  const { state, error: hostError } = useHostState(store);
  const { preferences, error: storageError } = useCompanionPreferences();
  const [error, setError] = useState('');
  const [multiPin, setMultiPin] = useState<boolean | null>(null);
  const [appliedLayout, setAppliedLayout] = useState('');
  const [shelfId, setShelfId] = useState<string | null>(null);
  const root = useRef<HTMLElement>(null);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const nativeLayout = useRef('');
  const nativeVisible = useRef<boolean | undefined>(undefined);
  const dragging = useRef(false);
  const keyboardShelf = useRef<string | null>(null);
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const { visible } = companionPins(state?.ghosts ?? [], preferences.ghostIds);
  const ghosts = multiPin ? visible : visible.slice(0, 1);
  const pinTargets = ghosts.map(ghost => `${ghost.id}:${ghost.directConversationId}`).join(',');
  const portraits = state ? ghosts.map(ghost => ({ ghost, activity: companionActivity(ghost, state) })) : [];
  const shelf = preferences.bubble ? portraits.find(({ ghost }) => ghost.id === shelfId) : undefined;
  const expanded = shelf !== undefined;
  const layout = `${preferences.size}:${ghosts.length}:${expanded}`;
  const shelfReady = expanded && appliedLayout === layout;
  const paint = JSON.stringify(portraits.map(({ ghost, activity }) =>
    [ghost.id, ghost.look.shape, ghost.look.face, ghost.look.mark, activity.summary, activity.presence.state]));
  const current = useRef({ ghosts, preferences });
  useLayoutEffect(() => { current.current = { ghosts, preferences }; });

  const report = useCallback((reason: unknown) => setError(reason instanceof Error ? reason.message : String(reason)), []);
  const enqueue = useCallback(<T,>(operation: () => Promise<T>) => {
    const next = queue.current.catch(() => {}).then(operation);
    queue.current = next;
    return next;
  }, []);

  const resize = useCallback(async (expanded: boolean) => {
    const { ghosts, preferences } = current.current;
    const layout = `${preferences.size}:${ghosts.length}:${expanded}`;
    if (nativeLayout.current === layout) return;
    await desktopInvoke('companion_resize', { size: preferences.size, count: ghosts.length, expanded });
    nativeLayout.current = layout;
    setAppliedLayout(layout);
    await nextFrame();
  }, []);

  const reportAnchor = useCallback(async (clickedId?: string) => {
    const { ghosts } = current.current;
    const target = selectCompanionChat(ghosts, clickedId);
    if (!root.current || !target) return false;
    if (clickedId) {
      const portrait = root.current.querySelector(`[data-ghost-id="${CSS.escape(clickedId)}"] .companion-hit`);
      portrait?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
    const measured = measureCompanion(root.current, target);
    if (!measured || (clickedId && !measured.selected)) {
      if (clickedId) throw new Error('아바타 표시 영역을 읽지 못했습니다.');
      return false;
    }
    await desktopInvoke('companion_anchor', { bounds: measured.bounds, hitRegions: measured.hitRegions });
    return true;
  }, []);

  const clearHover = () => clearTimeout(hoverTimer.current);
  const closeShelf = () => {
    clearHover();
    keyboardShelf.current = null;
    setShelfId(null);
  };
  const leaveShelf = useCallback(() => {
    clearTimeout(hoverTimer.current);
    if (dragging.current) return;
    hoverTimer.current = setTimeout(() => {
      if (!root.current?.contains(document.activeElement)) setShelfId(null);
    }, 220);
  }, []);

  useEffect(() => {
    let disposed = false;
    void companionShellState().then(({ enabled, multiPin }) => {
      if (disposed) return;
      const saved = readCompanionPreferences();
      saveCompanionPreferences({ ...saved, enabled });
      setMultiPin(multiPin);
    }).catch(report);
    const hide = () => {
      closeShelf();
      try { saveCompanionPreferences({ ...readCompanionPreferences(), enabled: false }); }
      catch (reason) { report(reason); }
    };
    window.addEventListener('ghost-companion-hide', hide);
    window.addEventListener('ghost-companion-pointer-outside', leaveShelf);
    return () => {
      disposed = true;
      clearTimeout(hoverTimer.current);
      window.removeEventListener('ghost-companion-hide', hide);
      window.removeEventListener('ghost-companion-pointer-outside', leaveShelf);
    };
  }, [leaveShelf, report]);

  useLayoutEffect(() => {
    if (multiPin === null || !state) return;
    let disposed = false;
    void enqueue(async () => {
      const { ghosts, preferences } = current.current;
      if (disposed || (preferences.enabled && ghosts.length === 0)) return;
      const visible = preferences.enabled;
      if (visible) await resize(expanded);
      if (disposed) return;
      if (nativeVisible.current !== visible) {
        await desktopInvoke('companion_set', { visible });
        nativeVisible.current = visible;
      }
      if (!disposed) {
        if (visible) await reportAnchor();
        else selectCompanionChat(current.current.ghosts);
      }
    }).catch(report);
    return () => { disposed = true; };
  }, [multiPin, Boolean(state), layout, pinTargets, expanded, preferences.enabled, enqueue, resize, reportAnchor, report]);

  useLayoutEffect(() => {
    if (multiPin === null || !root.current || !preferences.enabled) return;
    const element = root.current;
    const row = element.querySelector('.companion-row');
    let frame = 0;
    let disposed = false;
    const schedule = () => {
      if (disposed) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        void enqueue(async () => { if (!disposed) await reportAnchor(); }).catch(report);
      });
    };
    const observer = new ResizeObserver(schedule);
    for (const child of element.querySelectorAll('.companion-row, .companion-summary, .companion-work')) {
      observer.observe(child);
    }
    observer.observe(element);
    row?.addEventListener('scroll', schedule);
    window.addEventListener('resize', schedule);
    void document.fonts.ready.then(schedule);
    schedule();
    return () => {
      disposed = true;
      cancelAnimationFrame(frame);
      observer.disconnect();
      row?.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
    };
  }, [multiPin, preferences.enabled, preferences.bubble, paint, shelfReady, enqueue, reportAnchor, report]);

  useLayoutEffect(() => {
    if (shelfReady && keyboardShelf.current === shelf?.ghost.id) {
      keyboardShelf.current = null;
      root.current?.querySelector<HTMLElement>('.companion-work-scroll')?.focus();
    }
    if (shelfId && !shelf) setShelfId(null);
  }, [shelfReady, shelf?.ghost.id, shelfId]);

  const openChat = (id: string, menu = false) => {
    closeShelf();
    void enqueue(async () => {
      if (!current.current.preferences.enabled || !current.current.ghosts.some(ghost => ghost.id === id)) return;
      await resize(false);
      if (!(await reportAnchor(id))) return;
      if (menu) await desktopInvoke('companion_menu');
      else await desktopInvoke('toggle_overlay', { open: true });
    }).catch(report);
  };
  const status = error || storageError || hostError;
  return <main ref={root} className="companion-window" aria-label="데스크톱 Ghost"
    style={{ '--companion-portrait-size': `${companionPortraitSize[preferences.size]}px` } as CSSProperties}
    onPointerLeave={leaveShelf} onFocus={clearHover}
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) closeShelf(); }}
    onKeyDown={event => {
      if (event.key !== 'Escape' || !shelf) return;
      event.preventDefault();
      closeShelf();
      const selector = `[data-ghost-id="${CSS.escape(shelf.ghost.id)}"] .companion-summary`;
      root.current?.querySelector<HTMLButtonElement>(selector)?.focus();
    }}>
    {state && portraits.length > 0 && <div className="companion-row">
      {portraits.map(({ ghost, activity }) => {
        const { presence } = activity;
        const summary = activity.summary ?? stateLabel[presence.state];
        const showing = shelfReady && ghost.id === shelfId;
        return <div key={ghost.id} className="companion-cluster" data-ghost-id={ghost.id}
          onPointerEnter={event => {
            clearHover();
            if (event.pointerType === 'touch' || !preferences.bubble || dragging.current ||
                document.activeElement?.closest('.companion-work')) return;
            hoverTimer.current = setTimeout(() => setShelfId(ghost.id), 180);
          }}
          onPointerLeave={leaveShelf}>
          {preferences.bubble && <button type="button" className="companion-summary" data-attention={presence.state === 'attention'}
            aria-expanded={showing} aria-controls={showing ? 'companion-work' : undefined}
            aria-label={`${ghost.name} · ${summary} · 맡긴 일 ${showing ? '닫기' : '보기'}`}
            onClick={event => {
              if (shelfId === ghost.id) closeShelf();
              else {
                clearHover();
                keyboardShelf.current = event.detail === 0 ? ghost.id : null;
                setShelfId(ghost.id);
              }
            }}>{summary}</button>}
          <button type="button" className="companion-hit" aria-label={`${ghost.name} 대화 열기`}
            title={status || `${ghost.name} · ${stateLabel[presence.state]} · 클릭하여 대화 · 끌어서 이동`}
            onMouseDown={event => {
              if (!preferences.enabled || event.button !== 0 || dragging.current) return;
              event.preventDefault();
              clearHover();
              dragging.current = true;
              void enqueue(() => desktopInvoke<boolean>('companion_drag')).then(moved => {
                if (!moved) openChat(ghost.id);
              }).catch(report).finally(() => { dragging.current = false; });
            }}
            onClick={event => { if (event.detail === 0) openChat(ghost.id); }}
            onContextMenu={event => { event.preventDefault(); openChat(ghost.id, true); }}>
            <CompanionAvatar ghost={ghost} state={state} preferences={preferences} presence={presence} showSummary={false}/>
          </button>
        </div>;
      })}
    </div>}
    {state && shelf && shelfReady && <div className="companion-shelf" onPointerEnter={clearHover} onPointerLeave={leaveShelf}>
      <WorkShelf ghost={shelf.ghost} state={state} activity={shelf.activity} onOpen={route => {
        closeShelf();
        void desktopInvoke('focus_main', { route }).catch(report);
      }}/>
    </div>}
    {status && <span className="companion-error" role="status" title={status}>연결 확인</span>}
  </main>;
}

const root = document.getElementById('root');
if (!root) throw new Error('아바타 화면을 찾지 못했습니다.');
createRoot(root).render(<HostProvider><Companion/></HostProvider>);
