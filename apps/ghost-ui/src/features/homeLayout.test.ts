import { expect, it } from 'vitest';
import { defaultHomeLayout, moveHomeWidget, readHomeLayout } from './homeLayout';

it('restores a saved order, width and hidden widgets while filling in any new widgets', () => {
  const saved = '[{"id":"news","wide":false,"hidden":true},{"id":"review","wide":true},{"id":"review","wide":false},{"id":"old"},null]';
  const layout = readHomeLayout(saved);
  expect(layout.map(widget => widget.id)).toEqual(['news', 'review', 'work', 'projects']);
  expect(layout[0]).toEqual({ id: 'news', wide: false, hidden: true });
  expect(readHomeLayout(JSON.stringify(layout))).toEqual(layout);
  expect(readHomeLayout('invalid')).toEqual(defaultHomeLayout());
});

it('moves a visible widget to the chosen slot without changing sizes or resurrecting hidden widgets', () => {
  const layout = defaultHomeLayout().map(widget => ({ ...widget, hidden: widget.id === 'projects' }));
  expect(moveHomeWidget(layout, 'review', 'news').map(widget => widget.id)).toEqual(['work', 'projects', 'news', 'review']);
  expect(moveHomeWidget(layout, 'news', 'review')[0]).toEqual(layout[3]);
  expect(moveHomeWidget(layout, 'work', 'projects')).toBe(layout);
});
