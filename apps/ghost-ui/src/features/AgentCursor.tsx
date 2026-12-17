import type { AgentPoint } from '@ghost/contract';

export type Gesture = { point: AgentPoint; serial: number };

export function AgentCursor({ gesture, width, height }: { gesture?: Gesture; width: number; height: number }) {
  if (!gesture || width !== gesture.point.width || height !== gesture.point.height) return null;
  const { x, y, toX, toY, moving } = gesture.point;
  const drag = toX !== undefined && toY !== undefined;
  // The SVG and the underlying object-fit:contain image use the same letterbox.
  const scale = Math.max(.65, Math.min(2.5, Math.max(width, height) / 760));
  return <svg className="agent-cursor" aria-hidden="true" viewBox={`0 0 ${width} ${height}`} key={gesture.serial}>
    {drag && <line x1={x} y1={y} x2={toX} y2={toY} stroke="currentColor" strokeWidth={2 * scale} strokeDasharray={5 * scale}/>}
    <g transform={`translate(${drag ? toX : x} ${drag ? toY : y}) scale(${scale})`}>
      {!moving && <circle r="13" className="agent-cursor__pulse" fill="none" stroke="currentColor" strokeWidth="3"/>}
      <g className={drag ? 'agent-cursor__drag' : undefined}
        style={drag ? { transform: `translate(${(x - toX) / scale}px, ${(y - toY) / scale}px)` } : undefined}>
        <path d="M0 0L5 23L10 16L16 26L20 24L14 14L23 13Z" fill="currentColor" stroke="white" strokeWidth="1.8" strokeLinejoin="round"/>
      </g>
    </g>
  </svg>;
}
