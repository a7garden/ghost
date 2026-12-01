import { useEffect, useState } from 'react';

export const COMPANION_KEY = 'ghost-desktop:companion';
const CHANGED = 'ghost-companion-preferences';
export type CompanionSize = 's' | 'm' | 'l';
export interface CompanionPreferences { enabled: boolean; ghostIds: string[] | null; size: CompanionSize; bubble: boolean; }
// null follows the fixed main Ghost; [] is an explicit choice with no pins.
const defaults: CompanionPreferences = { enabled: false, ghostIds: null, size: 'm', bubble: true };
export function readCompanionPreferences(): CompanionPreferences {
  const text = localStorage.getItem(COMPANION_KEY);
  if (!text) return { ...defaults };
  let value: unknown;
  try { value = JSON.parse(text); } catch { return { ...defaults }; }
  if (!value || typeof value !== 'object') return { ...defaults };
  return {
    enabled: 'enabled' in value && value.enabled === true,
    ghostIds: 'ghostIds' in value
      ? Array.isArray(value.ghostIds)
        ? [...new Set(value.ghostIds.filter((id): id is string => typeof id === 'string' && id.length > 0))]
        : null
      : 'ghostId' in value && typeof value.ghostId === 'string' && value.ghostId ? [value.ghostId] : null,
    size: 'size' in value && (value.size === 's' || value.size === 'l') ? value.size : 'm',
    bubble: !('bubble' in value) || value.bubble !== false,
  };
}

export function saveCompanionPreferences(value: CompanionPreferences): void {
  localStorage.setItem(COMPANION_KEY, JSON.stringify(value));
  window.dispatchEvent(new Event(CHANGED));
}

export function useCompanionPreferences() {
  const [preferences, setPreferences] = useState<CompanionPreferences>(() => {
    try { return readCompanionPreferences(); } catch { return { ...defaults }; }
  });
  const [error, setError] = useState('');
  useEffect(() => {
    const sync = () => {
      try { setPreferences(readCompanionPreferences()); setError(''); }
      catch { setError('아바타 설정을 읽지 못했습니다.'); }
    };
    const storage = (event: StorageEvent) => { if (event.key === COMPANION_KEY || event.key === null) sync(); };
    window.addEventListener('storage', storage);
    window.addEventListener(CHANGED, sync);
    return () => { window.removeEventListener('storage', storage); window.removeEventListener(CHANGED, sync); };
  }, []);
  return { preferences, error };
}
