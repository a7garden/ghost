import { afterEach, describe, expect, it, vi } from 'vitest';
import { BROWSER_STREAM, browserRecord, BrowserRecords } from '@ghost/contract';
import { HostClient, HostError, ndjsonLines } from './client';

describe('HostClient on the Cloudflare Access origin', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('reloads into the Access login when an expired session redirects an API call', async () => {
    const reload = vi.fn();
    const fetch = vi.fn(async () => ({ type: 'opaqueredirect', status: 0, ok: false }) as Response);
    vi.stubGlobal('window', { location: { reload } });
    vi.stubGlobal('fetch', fetch);
    const error = await new HostClient(undefined).state().catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(HostError);
    expect((error as HostError).code).toBe('forbidden');
    expect(reload).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledWith('/api/state', expect.objectContaining({ redirect: 'manual' }));
  });

  it('keeps downloaded markup inert without changing bytes or overriding a raster preview', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<p>보고서</p>', { headers: { 'content-type': 'text/html' } })));
    const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test');
    try {
      const client = new HostClient();
      await client.artifactUrl('abc');
      const download = create.mock.calls[0]![0] as Blob;
      expect(download.type).toBe('application/octet-stream');
      expect(await download.text()).toBe('<p>보고서</p>');
      await client.artifactUrl('abc', 'image/png');
      expect((create.mock.calls[1]![0] as Blob).type).toBe('image/png');
    } finally { create.mockRestore(); }
  });

  it('rejects a truncated response instead of substituting a null snapshot or confirming a write', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{"seq":')));
    const client = new HostClient();
    await expect(client.state()).rejects.toMatchObject({ code: 'network' });
    await expect(client.send({ type: 'notification.read', notificationIds: ['n'] })).rejects.toMatchObject({ code: 'network' });
  });

  it('opens only genuine event streams, including a quiet Host with no replay', async () => {
    const handlers = { open: vi.fn(), ledger: vi.fn(), live: vi.fn(), reset: vi.fn() };
    const client = new HostClient();
    const signal = new AbortController().signal;
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(new Response('gateway'))
      .mockResolvedValueOnce(new Response('retry: 5000\n\n', { headers: { 'content-type': 'text/event-stream' } })));
    await expect(client.stream(0, [], handlers, signal)).rejects.toMatchObject({ code: 'network' });
    expect(handlers.open).not.toHaveBeenCalled();
    await client.stream(0, [], handlers, signal);
    expect(handlers.open).toHaveBeenCalledTimes(1);
  });

  it('counts idle keepalives as traffic but ends a silently stalled stream', async () => {
    vi.useFakeTimers();
    let push!: () => void;
    vi.stubGlobal('fetch', vi.fn(async (_url, { signal }) => new Response(new ReadableStream({
      start(controller) {
        push = () => controller.enqueue(new TextEncoder().encode(': keepalive\n\n'));
        signal.addEventListener('abort', () => controller.error(signal.reason));
      },
    }), { headers: { 'content-type': 'text/event-stream; charset=utf-8' } })));
    const handlers = { open: vi.fn(), ledger: vi.fn(), live: vi.fn(), reset: vi.fn() };
    const stopped = vi.fn();
    try {
      const done = new HostClient().stream(0, [], handlers, new AbortController().signal).catch(stopped);
      await vi.advanceTimersByTimeAsync(35_000);
      push();
      await vi.advanceTimersByTimeAsync(35_000);
      expect(stopped).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(11_000);
      await done;
      expect(stopped).toHaveBeenCalledTimes(1);
    } finally { vi.useRealTimers(); }
  });

  it('cancels stalled reads on the deadline or caller abort without cancelling the parent', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', vi.fn((_url, { signal }) => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason));
    })));
    try {
      const client = new HostClient();
      const parent = new AbortController();
      const expired = expect(client.state(parent.signal)).rejects.toMatchObject({ code: 'network' });
      await vi.advanceTimersByTimeAsync(30_000);
      await expired;
      expect(parent.signal.aborted).toBe(false);
      const cancelled = expect(client.work('w', parent.signal)).rejects.toMatchObject({ code: 'network' });
      parent.abort();
      await cancelled;
      expect(vi.getTimerCount()).toBe(0);
    } finally { vi.useRealTimers(); }
  });

  it('keeps an unreachable Host a network error without reloading', async () => {
    const reload = vi.fn();
    vi.stubGlobal('window', { location: { reload } });
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    const error = await new HostClient(undefined).state().catch((caught: unknown) => caught);
    expect((error as HostError).code).toBe('network');
    expect(reload).not.toHaveBeenCalled();
  });
});

it('accepts native portrait frames without increasing the decoded pixel budget', () => {
  expect(browserRecord(new Uint8Array([1]), 1200, 1729)).toHaveLength(9);
  expect(()=>browserRecord(new Uint8Array([1]), 2560, 1601)).toThrow();
});

it('decodes split binary control and JPEG records without base64 or lost bytes', async () => {
  const page = browserRecord(new TextEncoder().encode(JSON.stringify({ type: 'page', title: '한글', url: 'https://example.org' })));
  const jpeg = new Uint8Array([255,216,0,10,255,217]);
  const frame = browserRecord(jpeg, 480, 320);
  const stream = new ReadableStream({ start(controller) {
    for (const byte of page) controller.enqueue(new Uint8Array([byte]));
    controller.enqueue(frame.slice(0, 10)); controller.enqueue(frame.slice(10)); controller.close();
  } });
  const fetch = vi.fn(async () => new Response(stream, { headers: { 'content-type': BROWSER_STREAM } }));
  vi.stubGlobal('fetch', fetch);
  try {
    const values: (string | Blob)[] = [];
    await new HostClient(undefined).browserLive('read', 30, event => {
      if (event.type === 'page') values.push(event.title);
      if (event.type === 'frame') {
        expect([event.width, event.height]).toEqual([480, 320]);
        values.push(event.data);
      }
    }, new AbortController().signal);
    expect(values[0]).toBe('한글');
    expect(new Uint8Array(await (values[1] as Blob).arrayBuffer())).toEqual(jpeg);
    expect(() => new BrowserRecords().push(new Uint8Array(8).fill(255), () => {})).toThrow();
  } finally { vi.unstubAllGlobals(); }
});

it('reconstructs a changed article paragraph across NDJSON chunks without reloading the document', async () => {
  const url = 'https://example.com/';
  const lines = [
    { type: 'mirror', url, blocks: [{ tag: 'h1', text: 'Title' }, { tag: 'p', text: '기존' }] },
    { type: 'mirror-patch', url, start: 1, remove: 1, blocks: [{ tag: 'p', text: '수정' }] },
  ].map(item => JSON.stringify(item) + '\n').join('');
  const bytes = new TextEncoder().encode(lines);
  const stream = new ReadableStream({ start(controller) {
    controller.enqueue(bytes.slice(0, -10)); controller.enqueue(bytes.slice(-10)); controller.close();
  } });
  vi.stubGlobal('fetch', vi.fn(async () => new Response(stream)));
  const views: string[][] = [];
  try {
    await new HostClient(undefined).browserLive('article', 15, event => {
      if (event.type === 'mirror') views.push(event.blocks.map(block => block.text));
    }, new AbortController().signal, true);
    expect(views).toEqual([['Title', '기존'], ['Title', '수정']]);
  } finally { vi.unstubAllGlobals(); }
});

describe('ndjsonLines', () => {
  it('returns the complete lines of one chunk and keeps nothing when lines end cleanly', () => {
    expect(ndjsonLines('', '{"type":"page","url":"https://a.example","title":"예시"}\n{"type":"end"}\n')).toEqual({
      lines: ['{"type":"page","url":"https://a.example","title":"예시"}', '{"type":"end"}'],
      rest: '',
    });
  });

  it('joins a line split across chunks and leaves the tail for the next chunk', () => {
    const first = ndjsonLines('', '{"type":"frame","data":"ab');
    expect(first).toEqual({ lines: [], rest: '{"type":"frame","data":"ab' });
    const second = ndjsonLines(first.rest, 'c","width":800,"height":600}\n{"type":"end","reason":"완료"}\n{"type":"pag');
    expect(second.lines).toEqual([
      '{"type":"frame","data":"abc","width":800,"height":600}',
      '{"type":"end","reason":"완료"}',
    ]);
    expect(second.rest).toBe('{"type":"pag');
  });

  it('drops blank lines between events', () => {
    expect(ndjsonLines('', '\n\n{"type":"end"}\n\n')).toEqual({ lines: ['{"type":"end"}'], rest: '' });
    expect(ndjsonLines('', '\r\n{"type":"end"}\r\n')).toEqual({ lines: ['{"type":"end"}'], rest: '' });
    expect(ndjsonLines('', '')).toEqual({ lines: [], rest: '' });
  });
});
