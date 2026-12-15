import { expect, test } from 'bun:test';
import { persistentCookies } from '../src/integrations/browser-profile.ts';
import { screenOffer, localAnswer } from '../src/integrations/browser-video.ts';

test('panel restore preserves host boundaries and skips session, expired and opaque cookies', () => {
  const cookie = { domain: 'example.org', name: 'a', value: 'b', path: '/', secure: true, httpOnly: true, expires: 20 };
  const restored = persistentCookies([cookie, { ...cookie, domain: '.example.org' }, { ...cookie, session: true },
    { ...cookie, expires: 10 }, { ...cookie, partitionKeyOpaque: true }], 10);
  expect(restored).toHaveLength(2);
  expect(restored[0]).not.toHaveProperty('domain');
  expect(restored[0]?.url).toBe('https://example.org/');
  expect(restored[1]?.domain).toBe('.example.org');
});

test('video accepts a single receive-only track without viewer-selected destinations', () => {
  const offer = ['v=0', 'm=video 9 UDP/TLS/RTP/SAVPF 96', 'c=IN IP4 0.0.0.0', 'a=recvonly', 'a=setup:actpass', 'a=fingerprint:sha-256 AA', ''].join('\r\n');
  expect(screenOffer(offer)).toBe(true);
  for (const extra of ['a=candidate:1', 'a=remote-candidates:1', 'a=sendrecv', 'm=audio 9', 'c=IN IP4 127.0.0.1'])
    expect(screenOffer(offer + extra)).toBe(false);
  const candidate = 'a=candidate:1 1 udp 123 a.local 12345 typ host';
  const answer = localAnswer(candidate, { en0: ['192.168.1.3', '127.0.0.1', '203.0.113.1'].map(address => ({
    address, family: 'IPv4', internal: false, netmask: '', cidr: null, mac: '',
  })) });
  expect(answer).toBe(candidate.replace('a.local', '192.168.1.3'));
});
