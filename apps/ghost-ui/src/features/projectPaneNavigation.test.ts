import { expect, it } from 'vitest';
import { adjacentPane } from './ProjectWorkspace';

it('moves across nested splits without wrapping at an outside edge', () => {
  const boxes = new Map([
    ['left', { x: 0, y: 0, width: 400, height: 600 }],
    ['top', { x: 406, y: 0, width: 400, height: 200 }],
    ['bottom', { x: 406, y: 206, width: 400, height: 394 }],
  ]);
  expect(adjacentPane(boxes, 'left', 'right')).toBe('bottom');
  expect(adjacentPane(boxes, 'bottom', 'up')).toBe('top');
  expect(adjacentPane(boxes, 'top', 'down')).toBe('bottom');
  expect(adjacentPane(boxes, 'top', 'left')).toBe('left');
  expect(adjacentPane(boxes, 'left', 'up')).toBeUndefined();
});
