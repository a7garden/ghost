import { articleTags } from '@ghost/contract';
import type { BrowserCdp } from './browser-cdp.ts';
import type { BrowserLiveEvent } from './ports.ts';

type Mirror = Extract<BrowserLiveEvent, { type: 'mirror' }>;

// Runs only in a private main-frame world. Never serialize markup, attributes,
// form state, styles, resource URLs or code from a site into the owner UI.
export const READ_ARTICLE = `(() => {
  if (document.readyState === 'loading' || !/^https?:$/.test(location.protocol) ||
      document.designMode === 'on' || document.querySelector('input:not([type=hidden]), textarea, select, [contenteditable], [role=textbox], [role=dialog], dialog[open], iframe, object, embed, canvas, video, audio')) return null;
  const root = document.querySelector('article') || document.querySelector('main') || document.body;
  if (!root || root.querySelector('button, [role=button], table, details, [onclick], form, [draggable=true]')) return null;
  const blocks = [];
  let total = 0;
  const candidates = root.querySelectorAll('h1,h2,h3,h4,h5,h6,p,pre,li,blockquote');
  if (candidates.length > 800 || root.getElementsByTagName('*').length > 8000) return null;
  for (const node of candidates) {
    if (node.closest('nav,aside,footer,[hidden],[inert],[aria-hidden=true],template') ||
        node.parentElement?.closest('li,blockquote,pre') || !node.checkVisibility({opacityProperty:true,visibilityProperty:true})) continue;
    const rect = node.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2 || rect.right <= 0 || rect.left >= innerWidth) continue;
    const text = node.innerText.trim();
    if (!text) continue;
    total += text.length;
    if (total > 96000 || text.length > 16000) return null;
    const tag = node.localName.replace(/^h[456]$/, 'h3');
    blocks.push({ tag, text });
  }
  // Keep sparse landing pages and non-text documents in the original browser.
  if (!blocks.some(b => b.tag === 'p') || total < 100 || total < root.innerText.length * 0.6) return null;
  return { url: location.href, blocks };
})()`;

export function parseArticle(value: unknown, url: string): Mirror | null {
  if (!value || typeof value !== 'object' || !('url' in value) || value.url !== url || !/^https?:\/\//.test(url)
    || !('blocks' in value) || !Array.isArray(value.blocks) || !value.blocks.length || value.blocks.length > 800) return null;
  const blocks: Mirror['blocks'] = [];
  let size = 0;
  for (const item of value.blocks) {
    if (!item || !articleTags.includes(item.tag) || typeof item.text !== 'string'
      || item.text.length > 16000 || (size += item.text.length) > 96000) return null;
    blocks.push({ tag: item.tag, text: item.text });
  }
  return { type: 'mirror', url, blocks };
}

export async function readArticle(cdp: BrowserCdp, sessionId: string, url: string): Promise<Mirror | null> {
  const tree = await cdp.request('Page.getFrameTree', {}, sessionId);
  const frame = (tree.frameTree as { frame?: { id?: string } } | undefined)?.frame;
  if (!frame?.id) return null;
  const world = await cdp.request('Page.createIsolatedWorld', { frameId: frame.id, worldName: 'ghost-article' }, sessionId);
  if (typeof world.executionContextId !== 'number') return null;
  const result = await cdp.request('Runtime.evaluate', {
    contextId: world.executionContextId, expression: READ_ARTICLE, returnByValue: true, timeout: 250,
  }, sessionId);
  return parseArticle((result.result as { value?: unknown } | undefined)?.value, url);
}
