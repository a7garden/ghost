import { expect, it } from 'vitest';
import { browserTransport } from './browserTransport';

it.each(['failed', 'wrong size', 'connected', 'static'])('keeps pixels until a usable video frame: %s', async mode => {
  const frame = { type: 'frame' as const, width: 359, height: 640, data: 'jpeg' };
  let time = 0, attempts = 0, streams = 0;
  const frames: string[] = [];
  await browserTransport(async (send, signal) => {
    if (++streams === 2) { send({ ...frame, data: 'fallback' }); return; }
    send({ type: 'page', url: 'https://example.org/', title: '' });
    for (let i = 0; i < 16; i++) {
      time += mode === 'static' ? 500 : 60;
      send(frame);
      await Promise.resolve();
      if (signal.aborted) break;
    }
  }, async send => {
    attempts++;
    await Promise.resolve();
    if (mode === 'failed') throw Error('no peer');
    send({ ...frame, data: 'video', width: mode === 'wrong size' ? 500 : 359 });
  }, event => { if (event.type === 'frame') frames.push(String(event.data)); }, new AbortController().signal, () => time);
  expect(attempts).toBe(mode === 'static' ? 0 : 1);
  expect(frames).toEqual(mode === 'connected' ? [...Array(12).fill('jpeg'), 'video', 'fallback'] : Array(16).fill('jpeg'));
});
