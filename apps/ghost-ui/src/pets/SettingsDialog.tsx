import { useRef, type ReactNode } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { ChevronLeft, X } from 'lucide-react';
import { isSettingsId, settingsPages, settingsParent } from './settingsNavigation';
import './SettingsDialog.css';

export function SettingsDialog({ compact, tab, onClose, onBack, children }: {
  compact: boolean;
  tab: string | null;
  onClose(): void;
  onBack(): void;
  children: ReactNode;
}) {
  const opener = useRef(document.activeElement);
  const detail = compact && tab;
  return <Dialog.Root open onOpenChange={open => { if (!open) onClose(); }}>
    <Dialog.Portal>
      <Dialog.Overlay className="settings-scrim"/>
      <Dialog.Content className="settings-modal" aria-modal="true" aria-describedby={undefined} tabIndex={-1}
        onEscapeKeyDown={event => {
          // Radix listens in capture. Let search clear its query or return to the selected tab first.
          const input = event.target;
          if (event.isComposing || (input instanceof HTMLInputElement && input.type === 'search'
            && (input.value || input.closest('.ghost-settings__search')))) event.preventDefault();
        }}
        onOpenAutoFocus={event => {
          event.preventDefault();
          (event.currentTarget as HTMLElement).focus({ preventScroll: true });
        }}
        onCloseAutoFocus={event => {
          event.preventDefault();
          if (opener.current instanceof HTMLElement && opener.current.isConnected) opener.current.focus({ preventScroll: true });
        }}>
        <header className="settings-modal__bar">
          {detail && <button type="button" aria-label="설정 목록으로" onClick={onBack}><ChevronLeft size={20}/></button>}
          <Dialog.Title>{detail && isSettingsId(tab) ? settingsPages[settingsParent(tab)].label : '설정'}</Dialog.Title>
          <Dialog.Close aria-label="설정 닫기"><X size={18}/></Dialog.Close>
        </header>
        {children}
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
