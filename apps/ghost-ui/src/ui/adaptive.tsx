import { useLayoutEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent, type RefObject } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { isDesktopShell } from '../host/desktop';

function mediaStore(query: string) {
  const subscribe = (listener: () => void) => {
    const media = matchMedia(query);
    media.addEventListener('change', listener);
    return () => media.removeEventListener('change', listener);
  };
  return { subscribe, matches: () => matchMedia(query).matches };
}

const compact = mediaStore('(max-width: 55.999rem)');
const settings = mediaStore('(max-width: 660px)');
export function useCompactSettings() { return useSyncExternalStore(settings.subscribe, settings.matches, () => false); }
const narrow = mediaStore('(width < 27rem)');
const touch = mediaStore('(pointer: coarse)');
export function useCompact() { return useSyncExternalStore(compact.subscribe, () => !isDesktopShell() && compact.matches(), () => false); }
export function useNarrowPhone() { return useSyncExternalStore(narrow.subscribe, narrow.matches, () => false); }
export function useTouch() { return useSyncExternalStore(touch.subscribe, touch.matches, () => false); }

/** The content width left after surrounding navigation and gutters. */
export function usePaneWidth(ref: RefObject<HTMLElement | null>, enabled = true) {
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!enabled || !element || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setWidth(entry.contentRect.width);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref, enabled]);
  return width;
}

/** Dismiss the phone keyboard on search submission without changing desktop Enter behavior. */
export function blurTouchSearchOnEnter(event: KeyboardEvent<HTMLInputElement>) {
  if (event.key === 'Enter' && touch.matches()) event.currentTarget.blur();
}

/** Only the handle owns a dismiss gesture; scrolling/editing inside a sheet never dismisses it. */
export function SheetHandle() {
  const start = useRef<number | null>(null);
  return <DialogPrimitive.Close asChild><div className="ghost-sheet-handle" aria-hidden="true"
    onPointerDown={event => { start.current = event.clientY; event.currentTarget.setPointerCapture(event.pointerId); }}
    onPointerUp={event => {
      if (start.current !== null && event.clientY - start.current > 48) event.currentTarget.click();
      start.current = null;
    }}><span/></div></DialogPrimitive.Close>;
}
