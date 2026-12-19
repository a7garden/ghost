import { useId } from 'react';
import type { ProjectArt } from '@ghost/contract';
import { ObjectIcon } from './ObjectIcon';

// A7 object materials. The Host supplies only the painted geometry, never markup.
const materials = {
  blue: ["#84d5ff", "#439df2"],
  orange: ["#ffba68", "#ed7722"],
  cream: ["#ffe4ae", "#e7b16d"],
  red: ["#ff7866", "#df4031"],
  green: ["#7fceb3", "#33997e"],
  silver: ["#fff", "#c2c8cf"],
  steel: ["#c7d5e4", "#73869e"],
  ink: ["#515660", "#242630"],
  leather: ["#d89464", "#ac5c35"],
  violet: ["#b6abff", "#7664d5"],
  gold: ["#ffe598", "#eead37"],
} as const satisfies Record<ProjectArt[number]['paint'], readonly [string, string]>;

export function ProjectIcon({ art, size = 20 }: { art?: ProjectArt; size?: number }) {
  const id = useId();
  if (!art?.length) return <ObjectIcon name="folder" size={size}/>;
  return <svg aria-hidden="true" className="project-art" width={size} height={size} viewBox="0 0 64 64"
    style={{ width: size, height: size, filter: 'drop-shadow(0 2px 1px #00000016)', flexShrink: 0 }}>
    <defs>{Array.from(new Set(art.map(layer => layer.paint)), paint =>
      <linearGradient key={paint} id={`${id}-${paint}`} x2="0" y2="1">
        <stop stopColor={materials[paint][0]}/><stop offset="1" stopColor={materials[paint][1]}/>
      </linearGradient>)}</defs>
    {art.map(({ d, paint }, i) => <path key={i} d={d} fill={`url(#${id}-${paint})`}/>)}
  </svg>;
}
