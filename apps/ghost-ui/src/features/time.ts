import { useEffect, useState } from 'react';

/** Host timestamps rendered relative to the local clock; dates beyond a day stay absolute. */
export function relativeTime(at: number, now: number): string {
  const seconds = Math.max(0, Math.round((now - at) / 1000));
  if (seconds < 45) return '방금';
  if (seconds < 3600) return `${Math.max(1, Math.round(seconds / 60))}분 전`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}시간 전`;
  return new Date(at).toLocaleDateString('ko-KR', { month: 'short', day: 'numeric' });
}

export const absoluteTime = (at: number) =>
  new Date(at).toLocaleString('ko-KR', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });

/** Resolve the shortcut and its label together, including the change of day at 18:00. */
export function sendLaterPresets(now: Date) {
  const morning = new Date(now);
  morning.setDate(morning.getDate() + 1);
  morning.setHours(9, 0, 0, 0);
  const evening = new Date(now);
  evening.setHours(18, 0, 0, 0);
  const tomorrow = evening <= now;
  if (tomorrow) evening.setDate(evening.getDate() + 1);
  return [
    { label: '1시간 뒤', at: now.getTime() + 3_600_000 },
    { label: tomorrow ? '내일 저녁 6시' : '오늘 저녁 6시', at: evening.getTime() },
    { label: '내일 아침 9시', at: morning.getTime() },
  ];
}

/** A coarse clock for relative labels; it never drives data. */
export function useNow(intervalMs = 30_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs]);
  return now;
}

/** How long until a future moment, coarsely: 곧, 12분 뒤, 3시간 뒤, 2일 뒤. */
export function untilTime(at: number, now: number): string {
  const seconds = Math.round((at - now) / 1000);
  if (seconds < 60) return '곧';
  if (seconds < 3600) return `${Math.round(seconds / 60)}분 뒤`;
  if (seconds < 86400) return `${Math.round(seconds / 3600)}시간 뒤`;
  return `${Math.round(seconds / 86400)}일 뒤`;
}
