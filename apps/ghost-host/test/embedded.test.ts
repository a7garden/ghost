import { expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { createConnection } from 'node:net';
import { once } from 'node:events';
import { EmbeddedLease } from '../src/integrations/embedded.ts';

// Use a short private path: macOS Unix domain socket paths are at most 103 bytes.
(process.platform === 'win32' ? test.skip : test)(
  'a panel never changes conversations or survives replacement of its Host session',
  async () => {
    const dir = mkdtempSync('/tmp/ghost-panel-');
    const ended = Promise.withResolvers<void>();
    const panel = await EmbeddedLease.listen(dir, () => ended.resolve());
    const first = { conversationId: 'one' },
      second = { conversationId: 'two' };
    const peer = createConnection(panel.path);
    try {
      expect(() => panel.endpoint(first)).toThrow();
      await once(peer, 'connect');
      for (let i = 0; i < 50 && !panel.connected; i++) await Bun.sleep(5);
      expect(panel.available).toBe(false);
      expect(panel.destination).toBeUndefined();
      expect(() => panel.ready(crypto.randomUUID())).toThrow();
      panel.ready(panel.blank);
      expect(panel.available).toBe(true);
      panel.claim(first);
      expect(panel.available).toBe(false);
      expect(panel.destination).toBe("public");
      expect(() => panel.claim(first, 5173)).toThrow();
      const endpoint = panel.endpoint(first);
      panel.claim(first);
      expect(panel.endpoint(first)).toEqual(endpoint);
      expect(() => panel.claim(second)).toThrow();
      expect(() => panel.endpoint(second)).toThrow();
      expect(() => panel.claim({ ...first })).toThrow();
      expect(() => panel.endpoint({ ...first })).toThrow();
      const http = endpoint.replace('ws:', 'http:');
      expect((await fetch(http, { headers: { Origin: 'https://example.org' } })).status).toBe(404);
      expect((await fetch(new URL('/json/version', http))).status).toBe(404);
      peer.destroy();
      await ended.promise;
      expect(() => panel.endpoint(first)).toThrow();
      expect(() => panel.claim(first)).toThrow();
    } finally {
      peer.destroy();
      panel.close();
      rmSync(dir, { recursive: true, force: true });
    }
  },
);
