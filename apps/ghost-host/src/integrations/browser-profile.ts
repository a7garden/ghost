import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { atomicWrite } from '../update/storage.ts';
import { BrowserCdp } from './browser-cdp.ts';
import type { BrowserSessionRef } from './ports.ts';

// The browser context stays ephemeral. A Mac owner can resume the same
// conversation's session for a day, without changing any site's expiry.
const DAY = 24 * 60 * 60;
export function persistentCookies(items: unknown[], now = Date.now() / 1000, resume = false) {
  return items.flatMap(item => {
    if (!item || typeof item !== 'object') return [];
    const { name, value, domain, path, expires, secure, httpOnly, sameSite, priority, session, partitionKey, partitionKeyOpaque } = item as Record<string, unknown>;
    const temporary = session === true && expires === -1 && resume;
    if (partitionKeyOpaque || (!temporary && (session || typeof expires !== 'number' || !Number.isFinite(expires) || expires <= now)) ||
        typeof name !== 'string' || typeof value !== 'string' || typeof domain !== 'string' || typeof path !== 'string' ||
        typeof secure !== 'boolean' || typeof httpOnly !== 'boolean' || !path.startsWith('/') || /[\s/@?#]/.test(domain)) return [];
    // Replaying a host-only cookie with a Domain attribute would broaden it to subdomains.
    const url = `${secure ? 'https' : 'http'}://${domain.replace(/^\./, '')}/`;
    if (!URL.canParse(url)) return [];
    return [{ name, value, url, ...(domain.startsWith('.') ? { domain } : {}), path, ...(!temporary && { expires }), secure, httpOnly, sameSite, priority, partitionKey }];
  });
}

export function restorableTabs(items: unknown[], allow: (url: string) => boolean) {
  return items.flatMap(raw => {
    if (typeof raw !== 'string' || raw.length > 2048 || !allow(raw)) return [];
    const url = URL.parse(raw);
    if (!url || url.protocol !== 'https:' || url.username || url.password || url.port ||
        url.hostname === 'localhost' || url.hostname.endsWith('.localhost') || /^[\d.]+$/.test(url.hostname) ||
        url.hostname.includes(':') || !url.hostname.includes('.')) return [];
    // Never save bearer links, fragments, query strings, auth flows or opaque paths.
    const safe = /^\/(?:[a-z][a-z0-9_.-]{0,30}\/?)?$/i.test(url.pathname)
      && !/auth|token|sign|login|logout|callback|verify|reset|confirm|invite|delete|unsubscribe/i.test(url.pathname);
    return [url.origin + (safe ? url.pathname : '/')];
  }).slice(0, 12);
}

class PanelStore {
  private readonly file: string;
  private readonly key: Buffer;
  constructor(base: string, key: string, ref: BrowserSessionRef, kind: 'cookies' | 'tabs') {
    const scope = createHash('sha256').update(JSON.stringify([ref.ghostId, ref.conversationId])).digest('hex');
    this.file = join(base, kind === 'cookies' ? `panel-${scope}.enc` : `tabs-${scope}.enc`);
    this.key = Buffer.from(hkdfSync('sha256', Buffer.from(key, 'hex'), scope, `ghost.panel.${kind}.v1`, 32));
  }
  read(): unknown[] | undefined {
    let bytes: Buffer;
    try { bytes = readFileSync(this.file); } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return; throw error; }
    const cipher = createDecipheriv('aes-256-gcm', this.key, bytes.subarray(0, 12));
    cipher.setAuthTag(bytes.subarray(12, 28));
    const items = JSON.parse(Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]).toString());
    if (!Array.isArray(items)) throw new Error('Invalid panel data');
    return items;
  }
  save(data: string) {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv);
    const body = Buffer.concat([cipher.update(data), cipher.final()]);
    atomicWrite(this.file, Buffer.concat([iv, cipher.getAuthTag(), body]), 0o600);
  }
}

export class PanelProfile {
  private readonly cookies: PanelStore;
  private readonly tabs: PanelStore;
  private lastTabs?: string;
  private timer?: NodeJS.Timeout;
  private pending?: Promise<void>;
  private digest = '';
  private closed = false;
  private context: { browserContextId?: string } = {};
  private cdp?: BrowserCdp;

  constructor(base: string, key: string, ref: BrowserSessionRef, private readonly allow: (url: string) => boolean, private readonly resume = false) {
    this.cookies = new PanelStore(base, key, ref, 'cookies');
    this.tabs = new PanelStore(base, key, ref, 'tabs');
  }
  previous() {
    try { return restorableTabs(this.tabs.read() ?? [], this.allow); } catch { return []; }
  }
  private async saveTabs(cdp: BrowserCdp) {
    const { targetInfos } = await cdp.request('Target.getTargets');
    if (this.closed || !Array.isArray(targetInfos)) return;
    const pages = targetInfos.filter(t => t.type === 'page' && t.browserContextId === this.context.browserContextId);
    if (!pages.length) return; // Process teardown is not a request to erase a previous session.
    const data = JSON.stringify(restorableTabs(pages.map(t => t.url), this.allow));
    if (this.lastTabs === data || (!this.lastTabs && pages.every(t => t.url.startsWith('about:blank')))) return;
    this.tabs.save(data);
    this.lastTabs = data;
  }

  async connect(endpoint: string, targetId: string, authorize: () => void) {
    const cdp = await BrowserCdp.connect(endpoint);
    if (this.closed) { cdp.close(); return; }
    this.cdp = cdp;
    const target = (await cdp.request('Target.getTargetInfo', { targetId })).targetInfo as { browserContextId?: string; targetId: string; url: string };
    if (!target || target.targetId !== targetId || !target.url.startsWith('about:blank')) throw new Error('Expected new panel tab');
    this.context = { browserContextId: target.browserContextId };
    const saved = this.cookies.read();
    if (saved) {
      const now = Date.now() / 1000;
      const valid = saved.filter(item => {
        if (!item || typeof item !== 'object') return false;
        const { session, resumeUntil } = item as Record<string, unknown>;
        if (session && (!this.resume || typeof resumeUntil !== 'number' || resumeUntil <= now || resumeUntil > now + DAY)) return false;
        return persistentCookies([item], now, this.resume).length > 0;
      });
      const cookies = persistentCookies(valid, now, this.resume);
      this.digest = 'restored';
      authorize();
      if (this.closed) return;
      if (valid.length !== saved.length) this.cookies.save(JSON.stringify(valid));
      if (cookies.length) await cdp.request('Storage.setCookies', { ...this.context, cookies });
    }
    if (!this.closed) this.timer = setInterval(() => void this.checkpoint(), 3000).unref();
  }

  checkpoint(final = false): Promise<void> {
    const cdp = this.cdp;
    if (!cdp || this.closed) return Promise.resolve();
    if (this.pending) return final ? this.pending.then(() => this.checkpoint(true)) : this.pending;
    const cookies = cdp.request('Storage.getCookies', this.context).then(result => {
      if (this.closed || !Array.isArray(result.cookies)) return;
      const now = Date.now() / 1000;
      const items = result.cookies.filter(item => persistentCookies([item], now, this.resume).length);
      const hash = createHash('sha256').update(JSON.stringify(items)).digest('hex');
      if (this.digest === hash && !(final && this.resume)) return;
      this.cookies.save(JSON.stringify(items.map(item => item.session ? { ...item, resumeUntil: now + DAY } : item)));
      this.digest = hash;
    });
    return this.pending = Promise.allSettled([cookies, this.saveTabs(cdp)]).then(() => { this.pending = undefined; });
  }

  close() {
    this.closed = true;
    clearInterval(this.timer);
    this.cdp?.close();
  }
}
