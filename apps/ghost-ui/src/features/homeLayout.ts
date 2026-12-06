export const widgetIds = ['review', 'work', 'projects', 'news'] as const;
export type WidgetId = typeof widgetIds[number];
export type HomeWidget = { id: WidgetId; wide: boolean; hidden: boolean };
export const HOME_LAYOUT_KEY = 'ghost.home.layout.v1';

export const defaultHomeLayout = (): HomeWidget[] => widgetIds.map(id => ({
  id, wide: id === 'review' || id === 'news', hidden: false,
}));

export function readHomeLayout(raw: string | null): HomeWidget[] {
  const defaults = defaultHomeLayout();
  try {
    const parsed: unknown = JSON.parse(raw ?? 'null');
    if (!Array.isArray(parsed)) return defaults;
    const widgets: HomeWidget[] = [];
    for (const item of parsed) {
      const fallback = defaults.find(widget => widget.id === item?.id);
      if (!fallback || widgets.some(widget => widget.id === fallback.id)) continue;
      widgets.push({ id: fallback.id, wide: typeof item.wide === 'boolean' ? item.wide : fallback.wide, hidden: item.hidden === true });
    }
    return [...widgets, ...defaults.filter(widget => !widgets.some(item => item.id === widget.id))];
  } catch { return defaults; }
}

/** Move to the target's slot; the order of the other widgets (including hidden ones) is unchanged. */
export function moveHomeWidget(widgets: HomeWidget[], id: WidgetId, target: WidgetId): HomeWidget[] {
  const from = widgets.findIndex(widget => widget.id === id && !widget.hidden);
  const to = widgets.findIndex(widget => widget.id === target && !widget.hidden);
  if (from < 0 || to < 0 || from === to) return widgets;
  const next = [...widgets];
  next.splice(to, 0, next.splice(from, 1)[0]!);
  return next;
}
