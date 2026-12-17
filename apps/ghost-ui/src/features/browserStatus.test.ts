import { afterEach, expect, it, vi } from 'vitest';
import { browserStatus } from './browserStatus';

afterEach(() => { vi.useRealTimers(); });

it('reads the visible tab on demand, never polls an event-capable shell and refreshes after revealing', async () => {
  vi.useFakeTimers();
  const read = vi.fn(async () => ({ loading: true, statusEvents: true }));
  const publish = vi.fn();
  const watcher = browserStatus(read, publish);
  watcher.show(true);
  await vi.advanceTimersByTimeAsync(5000);
  expect(read).toHaveBeenCalledTimes(1);
  await watcher.refresh();
  watcher.show(false);
  await watcher.refresh();
  expect(read).toHaveBeenCalledTimes(2);
  watcher.show(true);
  await vi.advanceTimersByTimeAsync(5000);
  expect(publish).toHaveBeenCalledTimes(3);
  watcher.dispose();
});

it('keeps one trailing read during bursts and drops late replies for a retired tab', async () => {
  const read = vi.fn(async () => ({ loading: false, statusEvents: true }));
  const publish = vi.fn();
  const watcher = browserStatus(read, publish);
  watcher.show(true);
  for (let i = 0; i < 20; i++) void watcher.refresh();
  expect(read).toHaveBeenCalledTimes(1);
  await Promise.resolve();
  expect(read).toHaveBeenCalledTimes(2);
  watcher.dispose();
  await Promise.resolve();
  expect(publish).toHaveBeenCalledTimes(1);
});

it('polls legacy shells only while visible and cancels timers on cleanup', async () => {
  vi.useFakeTimers();
  const read = vi.fn(async () => ({ loading: false })).mockResolvedValueOnce({ loading: true });
  const watcher = browserStatus(read, vi.fn());
  watcher.show(true);
  await vi.advanceTimersByTimeAsync(180);
  expect(read).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(850);
  expect(read).toHaveBeenCalledTimes(3);
  watcher.show(false);
  await vi.advanceTimersByTimeAsync(1500);
  expect(read).toHaveBeenCalledTimes(3);
  watcher.show(true);
  await Promise.resolve();
  watcher.dispose();
  expect(vi.getTimerCount()).toBe(0);
});
