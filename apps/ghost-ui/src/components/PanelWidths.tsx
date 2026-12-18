import { useEffect, useRef, useState, type CSSProperties } from 'react';

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max));

function usePanel(side: 'sidebar' | 'dock', label: string, initial: number, min: number, max: number) {
  const key = `ghost.width.${side}`;
  const [preferred, setPreferred] = useState(() => {
    try { return Number(localStorage.getItem(key)) || null; } catch { return null; }
  });
  const drag = useRef<{ id: number; x: number; start: number } | null>(null);
  const width = clamp(preferred ?? initial, min, max);
  const direction = side === 'sidebar' ? 1 : -1;
  function save(value: number | null) {
    setPreferred(value);
    try {
      if (value === null) localStorage.removeItem(key);
      else localStorage.setItem(key, String(value));
    } catch { /* Keep the in-memory preference. */ }
  }
  const handle = <div className="shell-splitter" role="separator" tabIndex={0} aria-orientation="vertical"
    aria-label={`${label} 너비`} aria-valuemin={min} aria-valuemax={max} aria-valuenow={width} aria-valuetext={`${width}px`}
    title="드래그로 너비 조절 · 두 번 클릭해 초기화"
    onDoubleClick={() => save(null)}
    onKeyDown={event => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      event.preventDefault();
      save(clamp(width + direction * (event.key === 'ArrowRight' ? 16 : -16), min, max));
    }}
    onPointerDown={event => {
      if (event.button !== 0 || drag.current) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      drag.current = { id: event.pointerId, x: event.clientX, start: width };
    }}
    onPointerMove={event => {
      const from = drag.current;
      if (from?.id === event.pointerId) setPreferred(clamp(Math.round(from.start + direction * (event.clientX - from.x)), min, max));
    }}
    onLostPointerCapture={event => {
      if (drag.current?.id !== event.pointerId) return;
      if (drag.current.start !== width) save(width);
      drag.current = null;
    }}/>;
  return { width, handle };
}

export function usePanelWidths(hidden: boolean) {
  const [viewport, setViewport] = useState(window.innerWidth);
  useEffect(() => {
    const update = () => setViewport(window.innerWidth);
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);
  // Leave at least 320px for the main sheet when both panels are beside it.
  const sidebar = usePanel('sidebar', '사이드바', 248, 200, clamp(viewport - 660, 248, 440));
  // The title and command group still need room when the sidebar is collapsed.
  const maxDock = viewport - Math.max(560, (hidden ? 0 : sidebar.width) + 320);
  const dock = usePanel('dock', '브라우저 및 활동', clamp(Math.round(viewport * 0.43), 380, 880), 340, Math.max(340, maxDock));
  return {
    style: { '--shell-rail-width': `${sidebar.width}px`, '--browser-dock-width': `${dock.width}px` } as CSSProperties,
    sidebar: sidebar.handle, dock: dock.handle,
  };
}
