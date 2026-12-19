import { useLayoutEffect, useRef, useState } from 'react';

export const searchKey = (text: string) => text.normalize('NFC').toLowerCase().replace(/\s+/g, '');

// A query can quote a private instruction. Keep it out of URLs and serialized history.
const recentSearches = new Map<string, string>();

export function useLedgerVisit<Element extends HTMLElement, Options = undefined>(key: string) {
  type Visit = { selectedId: string; scrollTop: number; searchId?: string; options?: Options };
  const [visit] = useState<Visit | undefined>(() => typeof history === 'undefined' ? undefined : history.state?.[key]);
  const [query, setQuery] = useState(() => visit?.searchId ? recentSearches.get(visit.searchId) ?? '' : '');
  const selectedRow = useRef<Element>(null);
  useLayoutEffect(() => {
    if (!visit) return;
    document.getElementById('main-content')?.scrollTo(0, visit.scrollTop);
    selectedRow.current?.focus({ preventScroll: true });
  }, [visit]);

  const remember = (selectedId: string, options?: Options) => {
    const scrollTop = document.getElementById('main-content')?.scrollTop ?? 0;
    const searchId = query ? crypto.randomUUID() : undefined;
    if (searchId) {
      recentSearches.set(searchId, query);
      if (recentSearches.size > 24) recentSearches.delete(recentSearches.keys().next().value!);
    }
    history.replaceState({ ...history.state, [key]: { selectedId, scrollTop, searchId, options } }, '');
  };
  return { query, setQuery, visit, selectedRow, remember };
}
