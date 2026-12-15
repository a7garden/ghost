// The owner stream is ordered. Each connection starts with a complete snapshot;
// a patch refers only to the last snapshot actually written on that stream.
export const articleTags = ['p', 'h1', 'h2', 'h3', 'pre', 'li', 'blockquote'] as const;
export type BrowserArticle = {
  type: 'mirror'; url: string;
  blocks: { tag: typeof articleTags[number]; text: string }[];
};
export type ArticlePatch = {
  type: 'mirror-patch'; url: string; start: number; remove: number; blocks: BrowserArticle['blocks'];
};

export function articleDelta(base: BrowserArticle | undefined, next: BrowserArticle): ArticlePatch | BrowserArticle {
  if (!base || base.url !== next.url) return next;
  const a = base.blocks, b = next.blocks;
  const same = (i: number, j: number) => a[i]!.tag === b[j]!.tag && a[i]!.text === b[j]!.text;
  let start = 0, tail = 0;
  const limit = Math.min(a.length, b.length);
  while (start < limit && same(start, start)) start++;
  while (start + tail < limit && same(a.length - 1 - tail, b.length - 1 - tail)) tail++;
  if (!start && !tail) return next;
  return { type: 'mirror-patch', url: next.url, start, remove: a.length - start - tail, blocks: b.slice(start, b.length - tail) };
}

export function restoreArticle(base: BrowserArticle | undefined, event: ArticlePatch | BrowserArticle): BrowserArticle {
  if (!Array.isArray(event.blocks) || event.blocks.length > 800 ||
      event.blocks.some(block => !articleTags.includes(block?.tag) || typeof block.text !== 'string' || block.text.length > 16000)) {
    throw new Error('Invalid browser article blocks');
  }
  if (event.type === 'mirror') return event;
  if (!base || base.url !== event.url || !Number.isInteger(event.start) || !Number.isInteger(event.remove) ||
      event.start < 0 || event.remove < 0 || event.start + event.remove > base.blocks.length) {
    throw new Error('Missing browser article baseline');
  }
  const blocks = base.blocks.slice();
  if (blocks.length - event.remove + event.blocks.length > 800) throw new Error('Oversized browser article');
  blocks.splice(event.start, event.remove, ...event.blocks);
  return { type: 'mirror', url: event.url, blocks };
}
