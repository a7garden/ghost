import type { Element, ElementContent, Root } from 'hast';
import type { Work } from '@ghost/contract';

/**
 * A machine reference inside prose: an entity id (or the abbreviated head of one), a content
 * digest, or a short commit hash. 2026.11.10 : the owner asked that `b8fbb2ac`-style hashes stop
 * showing raw, so 7–11 hex characters now count as a commit.
 */
export interface Ref { kind: 'id' | 'digest' | 'commit'; value: string }

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
/** Ghosts shorten ids as `66eb43f1-…` or `01a1ba5c-5590-...`; the head still names one entity. */
const ABBREVIATED = '[0-9a-f]{8}(?:-[0-9a-f]{4}){0,3}-?(?:…|\\.{3})';
/** Candidates only; a digest also needs a digit and a letter, so plain numbers and words stay text. */
const REF = new RegExp(`(\\()?\\b(${UUID}\\b|${ABBREVIATED}|[0-9a-f]{7,64}\\b)(\\))?`, 'gi');
const WHOLE = new RegExp(`^(?:${UUID}|${ABBREVIATED}|[0-9a-f]{7,64})$`, 'i');
const PREVIEW_TOKEN = new RegExp(`\\b(?:https?://[^\\s<>()]+|(${UUID})\\b)`, 'gi');

/** Plain-text previews name known Work without adding controls inside the notification row. */
export function nameWorkReferences(text: string, works: readonly Pick<Work, 'id' | 'title'>[]): string {
  return text.replace(PREVIEW_TOKEN, (token, id: string | undefined) => {
    if (!id) return token;
    const key = id.toLowerCase();
    return works.find(work => work.id === key)?.title ?? token;
  });
}

function refOf(value: string): Ref | null {
  const lower = value.toLowerCase();
  if (/(?:…|\.{3})$/.test(lower)) return /\d/.test(lower) ? { kind: 'id', value: lower.replace(/-?(?:…|\.{3})$/, '') } : null;
  if (lower.length === 36 && lower.includes('-')) return { kind: 'id', value: lower };
  if (!/\d/.test(lower) || !/[a-f]/.test(lower)) return null;
  return { kind: lower.length < 12 ? 'commit' : 'digest', value: lower };
}

/**
 * Prose split around machine references. A reference wrapped in its own parentheses takes
 * them along, so "(1adb…)" leaves no empty brackets once it becomes a mark.
 */
export function splitRefs(text: string): Array<string | Ref> {
  const pieces: Array<string | Ref> = [];
  let last = 0;
  for (const match of text.matchAll(REF)) {
    const [whole, open, value, close] = match;
    const ref = refOf(value!);
    if (!ref) continue;
    let start = match.index!;
    let end = start + whole.length;
    // Only a matched pair is absorbed; a lone bracket stays with the prose around it.
    if (open && !close) start += 1;
    if (close && !open) end -= 1;
    if (start > last) pieces.push(text.slice(last, start));
    pieces.push(ref);
    last = end;
  }
  if (last < text.length) pieces.push(text.slice(last));
  return pieces;
}

/** The single reference a short code span holds, if that is all it holds. */
export function wholeRef(text: string): Ref | null {
  const value = text.trim();
  return WHOLE.test(value) ? refOf(value) : null;
}

/** The hast element a reference becomes; the transcript renders it as a mark with its details on hover. */
export const REF_TAG = 'ghost-ref';

const refNode = (ref: Ref): Element => ({ type: 'element', tagName: REF_TAG, properties: { dataKind: ref.kind, dataValue: ref.value }, children: [] });

/** Text that keeps its exact characters: code blocks, links and marks already made. */
const SKIP: Record<string, true> = { pre: true, a: true, [REF_TAG]: true, svg: true };

/** Replaces ids and digests in prose and in bare inline code with reference marks. */
export function rehypeRefs() {
  const visit = (parent: Root | Element) => {
    const next: ElementContent[] = [];
    let changed = false;
    for (const child of parent.children) {
      if (child.type === 'text') {
        const pieces = splitRefs(child.value);
        if (pieces.length === 1 && typeof pieces[0] === 'string') { next.push(child); continue; }
        changed = true;
        for (const piece of pieces) next.push(typeof piece === 'string' ? { type: 'text', value: piece } : refNode(piece));
      } else if (child.type === 'element') {
        if (child.tagName === 'code') {
          const only = child.children.length === 1 && child.children[0]!.type === 'text' ? wholeRef(child.children[0].value) : null;
          if (only) {
            // "(`id`)": the brackets sit in the neighbouring text; a mark takes them along as in prose.
            const before = next.at(-1);
            const after = parent.children[parent.children.indexOf(child) + 1];
            if (before?.type === 'text' && before.value.endsWith('(') && after?.type === 'text' && after.value.startsWith(')')) {
              before.value = before.value.slice(0, -1);
              after.value = after.value.slice(1);
            }
            next.push(refNode(only));
            changed = true;
            continue;
          }
          next.push(child);
          continue;
        }
        if (!SKIP[child.tagName]) visit(child);
        next.push(child);
      } else if (child.type !== 'doctype') {
        next.push(child);
      }
    }
    if (changed) parent.children = next;
  };
  return (tree: Root) => visit(tree);
}
