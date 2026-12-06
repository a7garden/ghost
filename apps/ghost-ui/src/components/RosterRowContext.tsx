import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Ellipsis, type LucideIcon } from 'lucide-react';
import { Slot } from '@radix-ui/react-slot';
import { ContextMenu, ContextMenuAction, ContextMenuContent, ContextMenuItem, ContextMenuTrigger, Popover, PopoverAnchor, PopoverContent } from '../ui';
import { useTouch } from '../ui/adaptive';
import './RosterRowContext.css';

type Destination = { label: string; icon: LucideIcon; open(): void };
const previewDelay = 420;
const exitDelay = 140;

export function RosterRowSummary({ name, icon, status, subject }: {
  name: string;
  icon: ReactNode;
  status?: string;
  subject?: string;
}) {
  return <div className="roster-context__summary">
    <div className="roster-context__summary-icon" aria-hidden="true">{icon}</div>
    <div className="roster-context__copy">
      <strong>{name}</strong>
      {status && <span className="roster-context__status">{status}</span>}
      {subject && <p className="roster-context__subject">{subject}</p>}
    </div>
  </div>;
}

/** A row navigates; previews and the sibling actions button never do. */
export function RosterRowContext({ name, summary, destinations, peek = false, children }: {
  name: string;
  summary: ReactNode;
  destinations: Destination[];
  peek?: boolean;
  children: ReactNode;
}) {
  const touch = useTouch();
  const [menu, setMenu] = useState(false);
  const [preview, setPreview] = useState(false);
  const previewId = useId();
  const primary = useRef<HTMLElement>(null);
  const trigger = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const restoringFocus = useRef(false);
  const timer = useRef<number>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const closePreview = () => { clearTimeout(timer.current); setPreview(false); };
  const settlePreview = (open: boolean, delay: number) => {
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setPreview(open), delay);
  };
  const changeMenu = (open: boolean) => {
    closePreview();
    setMenu(open);
  };
  // Radix anchors ContextMenu at the event's point. Feed the same trigger an edge point
  // for the visible button and keyboard shortcut so all three paths open the same menu.
  const openFrom = (element: HTMLElement) => {
    opener.current = element;
    const { right, top, height } = element.getBoundingClientRect();
    trigger.current?.dispatchEvent(new MouseEvent('contextmenu', {
      bubbles: true, cancelable: true, clientX: right, clientY: top + height / 2,
    }));
  };
  const menuKey = (event: KeyboardEvent<HTMLElement>) => {
    if (touch || (event.key !== 'ContextMenu' && !(event.key === 'F10' && event.shiftKey))) return;
    event.preventDefault();
    openFrom(event.currentTarget);
  };
  const label = `${name} 메뉴`;

  const canPeek = peek && !touch;
  const anchor = <ContextMenuTrigger asChild touchAction="inline" onContextMenu={event => {
    if (!touch && (event.nativeEvent.isTrusted || !opener.current)) opener.current = primary.current;
  }}>
    <div ref={trigger} className="roster-context"
      onPointerEnter={canPeek ? event => { if (!menu && event.pointerType !== 'touch') settlePreview(true, previewDelay); } : undefined}
      onPointerLeave={canPeek ? () => settlePreview(false, exitDelay) : undefined}
      onPointerDown={canPeek ? closePreview : undefined}>
      <Slot ref={primary} aria-describedby={preview ? previewId : undefined} onKeyDown={menuKey}
        onFocus={canPeek ? event => {
          if (!menu && !restoringFocus.current && event.currentTarget.matches(':focus-visible')) settlePreview(true, 0);
        } : undefined} onBlur={canPeek ? closePreview : undefined}>{children}</Slot>
      {touch ? <ContextMenuAction label={label} className="roster-context__more"/>
        : <button type="button" className="roster-context__more" aria-label={label} aria-haspopup="menu" aria-expanded={menu}
          onKeyDown={menuKey} onFocus={closePreview} onClick={event => {
            if (menu) changeMenu(false); else openFrom(event.currentTarget);
          }}><Ellipsis size={16} aria-hidden="true"/></button>}
    </div>
  </ContextMenuTrigger>;

  return <ContextMenu open={menu} onOpenChange={changeMenu}>
    {canPeek ? <Popover open={preview} onOpenChange={open => { if (!open) closePreview(); }}>
      <PopoverAnchor asChild>{anchor}</PopoverAnchor>
      <PopoverContent id={previewId} role="tooltip" side="right" align="start" sideOffset={8} hideWhenDetached
        className="roster-context__preview w-64 p-2.5 data-[state=closed]:animate-none" onOpenAutoFocus={event => event.preventDefault()}
        onCloseAutoFocus={event => event.preventDefault()}
        onPointerEnter={() => clearTimeout(timer.current)} onPointerLeave={() => settlePreview(false, exitDelay)}>{summary}</PopoverContent>
    </Popover> : anchor}
    <ContextMenuContent aria-label={label} aria-describedby={`${previewId}-summary`} className="roster-context__menu"
      onInteractOutside={event => {
        const targeted = event.target;
        if (targeted instanceof Element && trigger.current?.contains(targeted) && targeted.closest('.roster-context__more')) {
          event.preventDefault();
        } else {
          opener.current = null;
        }
      }} onCloseAutoFocus={event => {
        const target = opener.current;
        opener.current = null;
        event.preventDefault();
        if (!target?.isConnected) return;
        restoringFocus.current = true;
        target.focus({ preventScroll: true });
        restoringFocus.current = false;
      }}>
      <div id={`${previewId}-summary`}>{summary}</div>
      {destinations.map(({ icon: Icon, label, open }) => <ContextMenuItem key={label} className="roster-context__destination"
        icon={<Icon aria-hidden="true"/>} onSelect={() => { opener.current = null; open(); }}>{label}</ContextMenuItem>)}
    </ContextMenuContent>
  </ContextMenu>;
}
