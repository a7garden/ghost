// A7 object exports use isolated SVG documents so their material gradient IDs never collide.
export type ObjectName = 'agent' | 'model' | 'key' | 'layers' | 'approval' | 'tasks' | 'timer' | 'scheduled' | 'suitcase' | 'integration' | 'safe' | 'pairing' | 'appearance' | 'monitor' | 'mic' | 'sync' | 'terminal' | 'usage' | 'mcp' | 'history' | 'server' | 'chat' | 'inbox' | 'toolbox' | 'folder' | 'settings' | 'workspace' | 'target' | 'mail' | 'archive' | 'projects';

export function ObjectIcon({ name, size = 20 }: { name: ObjectName; size?: number }) {
  return <img src={`/a7/${name}.svg`} width={size} height={size} alt="" draggable={false} aria-hidden="true"/>;
}
