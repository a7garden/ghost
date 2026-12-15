import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { atomicWrite } from '../update/storage.ts';
import { BrowserCdp } from './browser-cdp.ts';
import type { BrowserSessionRef } from './ports.ts';

// The embedded CEF context itself stays ephemeral. Only explicitly persistent
// cookies survive, never session-only cookies, form data or personal Chrome data.
export function persistentCookies(items: unknown[], now = Date.now() / 1000) {
  return items.flatMap(item => {
    if (!item || typeof item !== 'object') return [];
    const { name, value, domain, path, expires, secure, httpOnly, sameSite, priority, session, partitionKey, partitionKeyOpaque } = item as Record<string, unknown>;
    if (session || partitionKeyOpaque || typeof expires !== 'number' || !(expires > now) ||
        typeof name !== 'string' || typeof value !== 'string' || typeof domain !== 'string' || typeof path !== 'string' ||
        typeof secure !== 'boolean' || typeof httpOnly !== 'boolean' || !path.startsWith('/') || /[\s/@?#]/.test(domain)) return [];
    // Replaying a host-only cookie with a Domain attribute would broaden it to subdomains.
    const url = `${secure ? 'https' : 'http'}://${domain.replace(/^\./, '')}/`;
    if (!URL.canParse(url)) return [];
    return [{ name, value, url, ...(domain.startsWith('.') ? { domain } : {}), path, expires, secure, httpOnly, sameSite, priority, partitionKey }];
  });
}

export class PanelProfile {
  private readonly file: string;
  private readonly key: Buffer;
  private timer?: NodeJS.Timeout;
  private pending?: Promise<void>;
  private digest = '';
  private closed = false;
  private context: { browserContextId?: string } = {};
  private cdp?: BrowserCdp;

  constructor(base: string, key: string, ref: BrowserSessionRef) {
    const scope = createHash('sha256').update(JSON.stringify([ref.ghostId, ref.conversationId])).digest('hex');
    this.file = join(base, `panel-${scope}.enc`);
    this.key = Buffer.from(hkdfSync('sha256', Buffer.from(key, 'hex'), scope, 'ghost.panel.cookies.v1', 32));
  }

  async connect(endpoint: string, targetId: string, authorize: () => void) {
    const cdp = await BrowserCdp.connect(endpoint);
    if (this.closed) { cdp.close(); return; }
    this.cdp = cdp;
    const target = (await cdp.request('Target.getTargetInfo', { targetId })).targetInfo as { browserContextId?: string; targetId: string; url: string };
    if (!target || target.targetId !== targetId || !target.url.startsWith('about:blank')) throw new Error('Expected new panel tab');
    this.context = { browserContextId: target.browserContextId };
    let bytes: Buffer | undefined;
    try { bytes = readFileSync(this.file); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    if (bytes) {
      const cipher = createDecipheriv('aes-256-gcm', this.key, bytes.subarray(0, 12));
      cipher.setAuthTag(bytes.subarray(12, 28));
      const cookies = persistentCookies(JSON.parse(Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]).toString()));
      this.digest = 'restored';
      authorize();
      if (cookies.length) await cdp.request('Storage.setCookies', { ...this.context, cookies });
    }
    if (!this.closed) this.timer = setInterval(() => void this.checkpoint(), 3000).unref();
  }

  checkpoint(): Promise<void> {
    const cdp = this.cdp;
    if (!cdp || this.closed) return Promise.resolve();
    if (this.pending) return this.pending;
    return this.pending = cdp.request('Storage.getCookies', this.context).then(result => {
      if (this.closed || !Array.isArray(result.cookies)) return;
      const data = JSON.stringify(result.cookies.filter(item => persistentCookies([item]).length));
      const hash = createHash('sha256').update(data).digest('hex');
      if (this.digest === hash) return;
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', this.key, iv);
      const body = Buffer.concat([cipher.update(data), cipher.final()]);
      atomicWrite(this.file, Buffer.concat([iv, cipher.getAuthTag(), body]), 0o600);
      this.digest = hash;
    }).catch(() => { /* Neither protocol errors nor cookies belong in logs. */ }).finally(() => { this.pending = undefined; });
  }

  close() {
    this.closed = true;
    clearInterval(this.timer);
    this.cdp?.close();
  }
}
