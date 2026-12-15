import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { networkInterfaces, tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Readable, Writable } from 'node:stream';
import { CommandError } from '../core/errors.ts';

// Only an initial, candidate-free, recvonly offer. Never give the encoder a
// viewer-supplied ICE destination, TURN server, audio track or data channel.
export function screenOffer(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 12000 || !value.startsWith('v=0\r\n') || /[^\x20-\x7e\r\n]/.test(value)) return false;
  const lines = value.split('\r\n');
  return lines.every(line => !/[\r\n]/.test(line) && !/^a=(candidate|remote-candidates|sendrecv|sendonly|sctp)/i.test(line.trim()) &&
    (!line.startsWith('c=') || line === 'c=IN IP4 0.0.0.0')) &&
    lines.filter(line => line.startsWith('m=')).length === 1 && lines.some(line => /^m=video 9 UDP\/TLS\/RTP\/SAVPF [\d ]+$/.test(line)) &&
    lines.includes('a=recvonly') && lines.includes('a=setup:actpass') && lines.some(line => line.startsWith('a=fingerprint:sha-256 '));
}

// The authenticated viewer may be on a tailnet that cannot resolve multicast
// .local candidates. Offer only the Host's own private IPv4 interfaces, never
// addresses from a request, and leave public or relay candidates out.
export function localAnswer(answer: string, interfaces = networkInterfaces()) {
  const ips = [...new Set(Object.values(interfaces).flatMap(entries => (entries ?? [])
    .filter(i => i.family === 'IPv4' && !i.internal && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(i.address))
    .map(i => i.address)))].slice(0, 8);
  return answer.split('\r\n').flatMap(line => {
    if (!line.startsWith('a=candidate:')) return [line];
    const fields = line.split(' ');
    if (fields[2]?.toLowerCase() !== 'udp' || fields[7] !== 'host') return [];
    if (!fields[4]?.endsWith('.local')) return ips.includes(fields[4]!) ? [line] : [];
    return ips.map(ip => { fields[4] = ip; return fields.join(' '); });
  }).join('\r\n');
}

// A separate, empty, pipe-only Chromium process provides the platform WebRTC
// stack. It never navigates or attaches to a guest, and receives only the
// authenticated viewer's already validated JPEGs. No personal profile or STUN.
const SENDER = `async offer => {
  const pc = new RTCPeerConnection({iceServers: []});
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', {alpha:false});
  const track = canvas.captureStream(0).getVideoTracks()[0];
  track.contentHint = 'detail';
  await pc.setRemoteDescription({type:'offer', sdp:offer});
  pc.addTrack(track);
  const gathered = new Promise(resolve => {
    pc.onicegatheringstatechange = () => { if (pc.iceGatheringState === 'complete') resolve(); };
    setTimeout(resolve, 1800);
  });
  await pc.setLocalDescription(await pc.createAnswer());
  await gathered;
  globalThis.state = () => pc.connectionState;
  globalThis.paint = async data => {
    const img = new Image();
    img.src = 'data:image/jpeg;base64,' + data;
    await img.decode();
    const w = img.naturalWidth, h = img.naturalHeight;
    if (canvas.width !== w + w%2 || canvas.height !== h + h%2) {
      canvas.width = w + w%2; canvas.height = h + h%2;
    }
    ctx.drawImage(img, 0, 0);
    track.requestFrame();
    return true;
  };
  return pc.localDescription.sdp;
}`;

let active = 0;
export async function startBrowserVideo(chrome: string, offer: string, signal: AbortSignal, ended: () => void) {
  const unavailable = () => new CommandError('unavailable', '영상 연결을 사용할 수 없습니다.');
  if (active >= 2 || signal.aborted || !screenOffer(offer)) throw unavailable();
  const dir = mkdtempSync(join(tmpdir(), 'ghost-video-'));
  const child = spawn(chrome, ['--headless', '--remote-debugging-pipe', '--no-first-run', '--disable-extensions',
    '--disable-background-networking', '--disable-sync', '--disable-component-update', '--use-mock-keychain',
    '--mute-audio', '--user-data-dir=' + dir, 'about:blank'], {
    env: { HOME: dir, TMPDIR: tmpdir(), PATH: '/usr/bin:/bin' }, stdio: ['ignore','ignore','ignore','pipe','pipe'],
  });
  active++;
  const input = child.stdio[3] as Writable, output = child.stdio[4] as Readable;
  let serial = 0, closed = false, buffer = '', latest = '', connected = false, drawing = false;
  let poll: NodeJS.Timeout | undefined;
  const pending = new Map<number, { resolve: (result: any) => void; reject: (error: Error) => void; timer: NodeJS.Timeout }>();
  function close() {
    if (closed) return;
    closed = true;
    latest = '';
    clearInterval(poll);
    signal.removeEventListener('abort', close);
    for (const item of pending.values()) { clearTimeout(item.timer); item.reject(unavailable()); }
    pending.clear();
    input?.end();
    child.kill();
    ended();
  }
  child.once('close', () => {
    close(); active--;
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* no browsing data */ }
  });
  child.once('error', close);
  if (!input || !output) { close(); throw unavailable(); }
  input.on('error', close); output.on('error', close);
  signal.addEventListener('abort', close, { once: true });
  output.setEncoding('utf8');
  output.on('data', (chunk: string) => {
    buffer += chunk;
    if (buffer.length > 512 * 1024) return close();
    let at: number;
    while ((at = buffer.indexOf('\0')) !== -1) {
      const raw = buffer.slice(0, at); buffer = buffer.slice(at + 1);
      try {
        const msg = JSON.parse(raw), item = pending.get(msg.id);
        if (!item) continue;
        pending.delete(msg.id); clearTimeout(item.timer);
        if (msg.error || msg.result?.exceptionDetails) item.reject(unavailable());
        else item.resolve(msg.result);
      } catch { close(); }
    }
  });
  function command(method: string, params: object, sessionId?: string) {
    if (closed) throw unavailable();
    const id = ++serial, p = Promise.withResolvers<any>();
    const timer = setTimeout(close, 5000).unref();
    pending.set(id, { ...p, timer });
    input.write(JSON.stringify({ id, method, params, sessionId }) + '\0');
    return p.promise;
  }
  try {
    const { targetId } = await command('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await command('Target.attachToTarget', { targetId, flatten: true });
    const evaluate = async (expression: string) => (await command('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId)).result.value;
    const answer = localAnswer(await evaluate(`(${SENDER})(${JSON.stringify(offer)})`));
    if (typeof answer !== 'string' || !answer.includes('a=candidate:')) throw unavailable();
    async function paint() {
      if (!connected || drawing || closed) return;
      drawing = true;
      try {
        while (latest && !closed) {
          const data = latest; latest = '';
          await evaluate(`paint(${JSON.stringify(data)})`);
        }
      } catch { close(); } finally { drawing = false; }
    }
    const deadline = Date.now() + 10000;
    poll = setInterval(async () => {
      try {
        const state = await evaluate('state()');
        if (!connected && state === 'connected') { connected = true; void paint(); }
        else if (connected && state !== 'connected' || !connected && Date.now() > deadline) close();
      } catch { close(); }
    }, 500).unref();
    return { answer, close, frame(data: string) { if (!closed) { latest = data; void paint(); } } };
  } catch { close(); throw unavailable(); }
}
