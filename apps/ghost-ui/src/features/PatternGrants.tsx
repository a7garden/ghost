import { useState } from 'react';
import { GHOST_TOOLS, type GhostTool } from '@ghost/contract';
import { Button, InlineError } from '../ui';
import { errorText, StringList } from './InfrastructureFields';

/** Developer-only direct grants: tool names or `*` bundles the tool list above cannot express. */
export function PatternGrants({ tools, disabled, onSave }: { tools: readonly GhostTool[]; disabled: boolean; onSave(tools: GhostTool[]): Promise<boolean> }) {
  const known = new Set<string>(GHOST_TOOLS);
  const [patterns, setPatterns] = useState<string[]>(tools.filter(tool => !known.has(tool)));
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const save = async () => {
    setBusy(true); setError('');
    try {
      const values = patterns.map(value => value.trim()).filter(Boolean);
      if (values.some(value => !/^[a-zA-Z0-9_.*-]+$/.test(value))) throw new Error('도구 이름은 알파벳·숫자와 . * - _ 만 쓸 수 있습니다.');
      const saved = await onSave([...new Set([...tools.filter(tool => known.has(tool)), ...values])]);
      if (!saved) setError('추가 도구를 저장하지 못했습니다.');
    } catch (reason) { setError(errorText(reason)); } finally { setBusy(false); }
  };
  return <details className="min-w-0">
    <summary className="cursor-pointer text-ui font-medium">추가 도구 직접 허용{patterns.length > 0 ? ` · ${tools.filter(tool => !known.has(tool)).length}개` : ''}</summary>
    <p className="m-0 mt-2 text-caption text-ink-2">목록에 없는 도구 이름이나 <code>mcp.서버이름.*</code> 같은 묶음을 허용합니다.</p>
    <div className="infra-form mt-3">
      <fieldset disabled={busy || disabled} className="border-0 p-0 m-0 min-w-0"><StringList label="추가 도구 이름" values={patterns} onChange={setPatterns} max={256} placeholder="예: mcp.server.*"/></fieldset>
      {error && <InlineError>{error}</InlineError>}<div className="infra-actions"><Button disabled={busy || disabled} onClick={() => void save()}>{busy ? '저장 중…' : '추가 도구 저장'}</Button></div>
    </div>
  </details>;
}
