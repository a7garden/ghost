import { describe, expect, it } from 'vitest';
import { latestFramePainter, mergeMove, mergeWheel, keyInputOf, modifierBitsOf, viewportPoint, liveViewport, overFrame, wheelDelta } from './BrowserLiveView';

import { webDestination } from './BrowserSearch';

it('scales wheel distances to the page, including letterboxing, wheel units and Host limits', () => {
  const box = { width: 400, height: 600 };
  const frame = { width: 1000, height: 800 };
  const wheel = (deltaMode: number, deltaX: number, deltaY: number) => wheelDelta({ deltaMode, deltaX, deltaY }, box, frame);
  expect(wheel(0, -2, 40)).toEqual({ deltaX: -5, deltaY: 100 });
  expect(wheel(1, 0, 3)).toEqual({ deltaX: 0, deltaY: 120 });
  expect(wheel(2, 1, -1)).toEqual({ deltaX: 1000, deltaY: -800 });
  expect(wheel(2, -20, 20)).toEqual({ deltaX: -10000, deltaY: 10000 });
});

it('merges a slow viewer’s pending motion but preserves button and modifier boundaries', () => {
  const move = {type:'mouse' as const,event:'move' as const,x:1,y:2,button:'left' as const};
  for (let x=2;x<=100;x++) expect(mergeMove(move,{...move,x})).toBe(true);
  expect(move.x).toBe(100);
  expect(mergeMove(move,{...move,button:'none'})).toBe(false);
  expect(mergeMove(move,{...move,modifiers:2})).toBe(false);
  expect(mergeMove(move,{...move,event:'up'})).toBe(false);
  expect(mergeMove(move,{...move,event:'down'})).toBe(false);
});

it('finishes the in-flight decode and skips intermediate frames, including on an idle tail', async () => {
  const seen: number[] = [];
  let release!: () => void;
  const blocked = new Promise<void>(resolve => { release = resolve; });
  const enqueue = latestFramePainter<{ id: number }>(async frame => {
    seen.push(frame.id);
    if (frame.id === 1) await blocked;
  });
  const first = enqueue({ id: 1 });
  for (let id = 2; id <= 90; id++) void enqueue({ id });
  expect(seen).toEqual([1]);
  release();
  await first;
  expect(seen).toEqual([1, 90]);
  await enqueue({ id: 91 });
  expect(seen).toEqual([1, 90, 91]);
});

it('distinguishes an address from a search without submitting local or explicit schemes to search', () => {
  expect(webDestination('  example.com/path  ')).toBe('https://example.com/path');
  expect(webDestination('blue & green')).toBeNull();
  expect(webDestination('localhost')).toBe('https://localhost');
  expect(webDestination('localhost:5173/home?q=1')).toBe('http://localhost:5173/home?q=1');
  expect(webDestination('127.0.0.1:3000')).toBe('http://127.0.0.1:3000');
  expect(webDestination('localhost:5173.example.com')).not.toMatch(/^http:\/\//);
  expect(webDestination('file:///private/example')).toBe('file:///private/example');
  expect(webDestination('')).toBe('');
});

it('combines trackpad deltas without crossing targets, modifiers or host bounds', () => {
  const wheel = { type: 'mouse', event: 'wheel', x: 10, y: 25, deltaY: 2 } as const;
  const queued = { ...wheel };
  for (let i = 0; i < 99; i++) expect(mergeWheel(queued, wheel)).toBe(true);
  expect(mergeWheel(queued, { ...wheel, x: 11 })).toBe(false);
  expect(mergeWheel(queued, { ...wheel, modifiers: 2 })).toBe(false);
  expect(mergeWheel(queued, { ...wheel, deltaY: 9900 })).toBe(false);
  expect(queued.deltaY).toBe(200);
});

it('fits wide sites without stretching the page or clicking through letterboxing', () => {
  const phone = { width: 359, height: 650 };
  expect(liveViewport(359, 650, false)).toEqual(phone);
  const frame = liveViewport(359, 650, true);
  expect(frame).toEqual({ width: 1024, height: 1600 });
  expect(overFrame(180, 10, phone, frame)).toBe(false);
  expect(overFrame(180, 325, phone, frame)).toBe(true);
  expect(viewportPoint(179.5, 325, { ...phone, left: 0, top: 0 }, frame)).toEqual({ x: 512, y: 800 });
  expect(liveViewport(1600, 900, true)).toEqual({ width: 1600, height: 900 });
});

describe('viewportPoint', () => {
  it('scales by the shown image when the frame fits the box exactly', () => {
    const box = { left: 0, top: 0, width: 800, height: 500 };
    expect(viewportPoint(400, 250, box, { width: 1600, height: 1000 })).toEqual({ x: 800, y: 500 });
    expect(viewportPoint(0, 0, box, { width: 1600, height: 1000 })).toEqual({ x: 0, y: 0 });
  });

  it('shifts by the pillar boxes of a horizontal letterbox', () => {
    const box = { left: 0, top: 0, width: 800, height: 500 };
    // A square frame shows 500px wide with 150px pillars; the image spans x 150–650.
    expect(viewportPoint(150, 250, box, { width: 1000, height: 1000 })).toEqual({ x: 0, y: 500 });
    expect(viewportPoint(325, 250, box, { width: 1000, height: 1000 })).toEqual({ x: 350, y: 500 });
    expect(viewportPoint(650, 0, box, { width: 1000, height: 1000 })).toEqual({ x: 1000, y: 0 });
  });

  it('shifts by the bars of a vertical letterbox and keeps the box offset', () => {
    const box = { left: 10, top: 20, width: 800, height: 500 };
    // A 400×800 portrait shows 250px wide, centered: the image spans x 285–535.
    expect(viewportPoint(285, 20, box, { width: 400, height: 800 })).toEqual({ x: 0, y: 0 });
    expect(viewportPoint(410, 270, box, { width: 400, height: 800 })).toEqual({ x: 200, y: 400 });
    expect(viewportPoint(535, 520, box, { width: 400, height: 800 })).toEqual({ x: 400, y: 800 });
  });

  it('clamps points that land outside the shown image', () => {
    const box = { left: 0, top: 0, width: 800, height: 500 };
    expect(viewportPoint(-50, 0, box, { width: 1000, height: 1000 })).toEqual({ x: 0, y: 0 });
    expect(viewportPoint(750, 600, box, { width: 1000, height: 1000 })).toEqual({ x: 1000, y: 1000 });
  });
});

describe('keyInputOf', () => {
  it('forwards special keys in both phases, carrying shift', () => {
    expect(keyInputOf('Enter', 'Enter', 0, 'down')).toEqual({ type: 'key', event: 'down', key: 'Enter', code: 'Enter', modifiers: 0 });
    expect(keyInputOf('Tab', 'Tab', 8, 'down')).toEqual({ type: 'key', event: 'down', key: 'Tab', code: 'Tab', modifiers: 8 });
    expect(keyInputOf('ArrowLeft', 'ArrowLeft', 8, 'up')).toEqual({ type: 'key', event: 'up', key: 'ArrowLeft', code: 'ArrowLeft', modifiers: 8 });
    expect(keyInputOf('PageDown', 'PageDown', 0, 'down')).toEqual({ type: 'key', event: 'down', key: 'PageDown', code: 'PageDown', modifiers: 0 });
  });

  it('leaves local paste shortcuts to the keyboard field, even with a Korean layout', () => {
    expect(keyInputOf('v', 'KeyV', 4, 'down')).toBeNull();
    expect(keyInputOf('ㅍ', 'KeyV', 2, 'up')).toBeNull();
    expect(keyInputOf('V', 'KeyV', 10, 'down')).toBeNull();
    expect(keyInputOf('V', 'KeyV', 8, 'down')).toMatchObject({ type: 'key', text: 'V' });
  });

  it('forwards physical keys and their modifiers, leaving composition for the text field', () => {
    expect(keyInputOf('Enter', 'Enter', 2, 'down')).toEqual({ type: 'key', event: 'down', key: 'Enter', code: 'Enter', modifiers: 2 });
    expect(keyInputOf('Escape', 'Escape', 4, 'up')).toEqual({ type: 'key', event: 'up', key: 'Escape', code: 'Escape', modifiers: 4 });
    expect(keyInputOf('A', 'KeyA', 8, 'down')).toEqual({ type: 'key', event: 'down', key: 'A', code: 'KeyA', text: 'A', modifiers: 8 });
    expect(keyInputOf('a', 'KeyA', 2, 'down')).toEqual({ type: 'key', event: 'down', key: 'a', code: 'KeyA', modifiers: 2 });
    expect(keyInputOf('a', 'KeyA', 0, 'down', 65)).toEqual({ type: 'key', event: 'down', key: 'a', code: 'KeyA', text: 'a', modifiers: 0, keyCode: 65 });
    expect(keyInputOf(' ', 'Space', 0, 'up', 32)).toEqual({ type: 'key', event: 'up', key: ' ', code: 'Space', modifiers: 0, keyCode: 32 });
    expect(keyInputOf('ㄲ', 'KeyR', 8, 'down')).toBeNull();
    expect(keyInputOf('ㅇ', 'KeyD', 0, 'down')).toBeNull(); // Hangul goes through the IME field
  });
});

describe('modifierBitsOf', () => {
  it('packs alt, ctrl, meta and shift in the host order', () => {
    const base = { altKey: false, ctrlKey: false, metaKey: false, shiftKey: false };
    expect(modifierBitsOf(base)).toBe(0);
    expect(modifierBitsOf({ ...base, altKey: true })).toBe(1);
    expect(modifierBitsOf({ ...base, ctrlKey: true })).toBe(2);
    expect(modifierBitsOf({ ...base, metaKey: true })).toBe(4);
    expect(modifierBitsOf({ ...base, shiftKey: true })).toBe(8);
    expect(modifierBitsOf({ ...base, altKey: true, ctrlKey: true, metaKey: true, shiftKey: true })).toBe(15);
  });
});
