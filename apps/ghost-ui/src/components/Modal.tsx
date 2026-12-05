import { useRef, type ReactNode } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, cn } from '../ui'

/** Blocking task or side detail; `drawer` docks it to the trailing edge. */
export function Modal({ title, children, onClose, drawer = false, className = '', focusClose = false }: { title: string; children: ReactNode; onClose: () => void; drawer?: boolean; className?: string; focusClose?: boolean }) {
  const opener = useRef<HTMLElement | null>(null);
  return <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
    <DialogContent closeLabel="닫기" aria-describedby={undefined}
      onOpenAutoFocus={event => {
        opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        if (focusClose) {
          event.preventDefault();
          (event.currentTarget as HTMLElement).querySelector<HTMLElement>('[data-slot="dialog-close"]')?.focus();
        }
      }}
      onCloseAutoFocus={event => {
        if (!opener.current?.isConnected) return;
        event.preventDefault();
        opener.current.focus();
      }}
      className={cn(drawer && 'top-0 right-0 left-auto h-dvh max-h-dvh w-full translate-x-0 translate-y-0 content-start rounded-none border-y-0 border-r-0 sm:max-w-[560px]', className)}>
      <DialogHeader><DialogTitle>{title}</DialogTitle></DialogHeader>
      {children}
    </DialogContent>
  </Dialog>;
}
