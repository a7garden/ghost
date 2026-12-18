import type { Work } from '@ghost/contract';
import { searchKey } from '../components/LedgerSearch';
import { liveWork } from './ghostState';
import { workReason } from './workText';

export const workFilters = ['전체', '내 응답 대기', '진행 중', '대기 중', '끝난 일'] as const;
export type WorkFilter = typeof workFilters[number];

export function ledgerGroup(work: Work, waiting: Pick<ReadonlySet<string>, 'has'>): Exclude<WorkFilter, '전체'> {
  if (!liveWork(work)) return '끝난 일';
  if (waiting.has(work.id)) return '내 응답 대기';
  if (work.state === 'blocked' || work.state === 'waiting' || work.state === 'queued') return '대기 중';
  return '진행 중';
}

/** Show the matching evidence even for a file or instruction not in the visible summary. */
export function ledgerMatch(work: Work, project: string | undefined, query: string) {
  const result = liveWork(work) && work.verdict?.outcome === 'revise' ? null : work.result;
  const reason = workReason(work);
  const preview = reason || result?.summary || work.brief;
  if (!query || searchKey(work.title).includes(query) || (project && searchKey(project).includes(query))) {
    return { preview: preview?.trim() === work.title.trim() ? '' : preview };
  }
  const fields = [reason, result?.summary, work.brief, ...(result?.artifacts ?? []).map(file => file.name)];
  for (const text of fields) {
    if (!text) continue;
    const normalized = searchKey(text);
    const hit = normalized.indexOf(query);
    if (hit < 0) continue;
    if (hit < 36) return { preview: text };
    // Locate the start in the actual text. Don't display the whitespace-free, lowercased key.
    let offset = 0;
    let remaining = hit - 16;
    for (const char of text.normalize('NFC')) {
      if (remaining <= 0) break;
      remaining -= searchKey(char).length;
      offset += char.length;
    }
    return { preview: `…${text.normalize('NFC').slice(offset)}` };
  }
  return null;
}
