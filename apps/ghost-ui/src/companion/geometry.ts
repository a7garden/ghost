type PaintBounds = { left: number; top: number; right: number; bottom: number };
type Rect = { x: number; y: number; width: number; height: number };

function svgPaintBounds(element: SVGGraphicsElement, stroke = 0): PaintBounds {
  const box = element.getBBox();
  const matrix = element.getScreenCTM();
  if (!matrix) throw new Error('아바타 표시 영역을 읽지 못했습니다.');
  const left = box.x - stroke, top = box.y - stroke;
  const right = box.x + box.width + stroke, bottom = box.y + box.height + stroke;
  const a = new DOMPoint(left, top).matrixTransform(matrix);
  const b = new DOMPoint(right, top).matrixTransform(matrix);
  const c = new DOMPoint(left, bottom).matrixTransform(matrix);
  const d = new DOMPoint(right, bottom).matrixTransform(matrix);
  return {
    left: Math.min(a.x, b.x, c.x, d.x), top: Math.min(a.y, b.y, c.y, d.y),
    right: Math.max(a.x, b.x, c.x, d.x), bottom: Math.max(a.y, b.y, c.y, d.y),
  };
}

function fitPaint(bounds: PaintBounds, clip: PaintBounds): Rect | undefined {
  const x = Math.max(bounds.left, clip.left), y = Math.max(bounds.top, clip.top);
  const right = Math.min(bounds.right, clip.right), bottom = Math.min(bounds.bottom, clip.bottom);
  if (right > x && bottom > y) return { x, y, width: right - x, height: bottom - y };
}

function portraitPaint(svg: SVGSVGElement) {
  // The viewBox contains transparent padding. WebKit's default getBBox also omits strokes.
  const paint = svgPaintBounds(svg);
  for (const shape of svg.querySelectorAll<SVGGraphicsElement>('path, circle, ellipse, rect, line, polyline, polygon')) {
    const style = getComputedStyle(shape);
    if (style.stroke === 'none' || style.strokeOpacity === '0') continue;
    const outline = svgPaintBounds(shape, Number.parseFloat(style.strokeWidth) / 2);
    paint.left = Math.min(paint.left, outline.left);
    paint.right = Math.max(paint.right, outline.right);
    paint.top = Math.min(paint.top, outline.top);
    paint.bottom = Math.max(paint.bottom, outline.bottom);
  }
  return paint;
}

/** Separate native input zones from the single portrait used to place chat. */
export function measureCompanion(root: HTMLElement, selectedId: string) {
  const row = root.querySelector<HTMLElement>('.companion-row');
  if (!row) return;
  const windowWidth = window.innerWidth, windowHeight = window.innerHeight;
  const viewport = { left: 0, top: 0, right: windowWidth, bottom: windowHeight };
  const rowBox = row.getBoundingClientRect();
  const clip = {
    left: Math.max(0, rowBox.left), top: Math.max(0, rowBox.top),
    right: Math.min(windowWidth, rowBox.left + row.clientWidth),
    bottom: Math.min(windowHeight, rowBox.top + row.clientHeight),
  };
  const hitRegions: Rect[] = [];
  const addHit = (paint: PaintBounds, limit = clip) => {
    const rect = fitPaint(paint, limit);
    if (rect) hitRegions.push(rect);
  };
  let selectedAnchor, firstAnchor;
  for (const cluster of row.querySelectorAll<HTMLElement>('.companion-cluster')) {
    const box = cluster.getBoundingClientRect();
    if (box.right + 5 <= clip.left || box.left - 5 >= clip.right) continue;
    const svg = cluster.querySelector<SVGSVGElement>('.ghost-character');
    const bodyMatrix = svg?.querySelector<SVGGElement>(':scope > g')?.getScreenCTM();
    if (!svg || !bodyMatrix) continue;
    const paint = portraitPaint(svg);
    // Cover the small float/working motion as well as the current painted frame.
    addHit({ left: paint.left - 5, top: paint.top - 8, right: paint.right + 5, bottom: paint.bottom + 8 });
    for (const ornament of cluster.querySelectorAll('.companion-summary, .companion-attention')) {
      const box = ornament.getBoundingClientRect();
      const decoration = fitPaint(box, clip);
      if (!decoration) continue;
      hitRegions.push(decoration);
      paint.left = Math.min(paint.left, box.left);
      paint.top = Math.min(paint.top, box.top);
      paint.right = Math.max(paint.right, box.right);
      paint.bottom = Math.max(paint.bottom, box.bottom);
    }
    const rect = fitPaint(paint, clip);
    if (!rect) continue;
    // Asymmetric marks and status badges must not move the chat tail.
    const view = svg.viewBox.baseVal;
    const center = new DOMPoint(view.x + view.width / 2, view.y + view.height / 2).matrixTransform(bodyMatrix);
    const centerX = Math.max(rect.x, Math.min(center.x, rect.x + rect.width));
    const anchor = { ...rect, centerX, windowWidth, windowHeight };
    firstAnchor ??= anchor;
    if (cluster.dataset.ghostId === selectedId) selectedAnchor = anchor;
  }
  if (row.scrollWidth > row.clientWidth) {
    addHit({ left: rowBox.left, top: rowBox.top + row.clientHeight, right: rowBox.right, bottom: rowBox.bottom }, viewport);
  }
  const shelf = root.querySelector('.companion-work');
  if (shelf) addHit(shelf.getBoundingClientRect(), viewport);
  const bounds = selectedAnchor ?? firstAnchor;
  return bounds ? { bounds, hitRegions, selected: selectedAnchor !== undefined } : undefined;
}
