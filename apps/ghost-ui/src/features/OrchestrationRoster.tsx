import { AlertCircle, ArrowRight, CircleDot } from 'lucide-react';
import { SESSION_MODEL_ROLE, type OrchestrationConfig, type OrchestrationIssue, type OrchestrationView } from '@ghost/contract';
import type { Activity } from './OrchestrationGraph';
import { issueText, nodeId, type NodeKey } from './OrchestrationModel';

const activityWords = { running: '실행 중', done: '완료', error: '실패' } as const;
const roleName = (name: string) => name === SESSION_MODEL_ROLE ? '세션 모델' : name;

/** The same nodes as the map, with the relationships readable without panning or tracing wires. */
export function OrchestrationRoster({ config, models, activity, issues, selected, onSelect }: {
  config: OrchestrationConfig; models: OrchestrationView['models']; activity: Map<string, Activity>;
  issues: OrchestrationIssue[]; selected: NodeKey | null; onSelect(key: NodeKey): void;
}) {
  const row = (key: NodeKey, label: string, value: string, relationship?: string) => {
    const id = nodeId(key);
    const running = key.kind === 'agents' ? activity.get(key.name) : undefined;
    const warnings = issues.filter(issue => issue.name === key.name && issue.kind === (key.kind === 'agents' ? 'agent' : 'role'));
    return <li key={id}><button type="button" className="orchestration-roster__row" data-node={id} data-status={running?.status}
      aria-pressed={!!selected && nodeId(selected) === id} aria-description={warnings.length ? warnings.map(issueText).join(' ') : undefined}
      onClick={() => onSelect(key)}>
      <span className="orchestration-roster__name">{label}
        {running && <small><CircleDot size={12} aria-hidden="true"/>{activityWords[running.status]}{running.count > 1 && ` ${running.count}개`} · {running.elapsed}초</small>}
      </span>
      <span className="orchestration-roster__facts"><span>{value}</span>{relationship && <small>{relationship}</small>}</span>
      {warnings.length > 0 && <AlertCircle className="orchestration-roster__warning" size={15} aria-label="설정 확인 필요"/>}
      <ArrowRight size={15} aria-hidden="true"/>
    </button></li>;
  };
  return <div className="orchestration-roster">
    <section aria-label="에이전트 목록">
      <h2>에이전트</h2>
      {config.agents.length ? <ul>{config.agents.map(agent => row({ kind: 'agents', name: agent.name }, agent.name,
        `${roleName(agent.modelRole)} · ${agent.readOnly ? '읽기 전용' : `도구 ${agent.tools.length}개`}`,
        agent.canDelegateTo.length ? `위임 → ${agent.canDelegateTo.join(', ')}` : '위임 대상 없음'))}</ul> : <p>등록된 에이전트가 없습니다.</p>}
    </section>
    <section aria-label="모델 역할 목록">
      <h2>모델 역할</h2>
      <ul>{Object.entries(config.modelRoles).map(([name, model]) => {
        const match = models.find(item => item.provider === model.provider && item.model === model.model);
        const chain = config.fallbackChains[name] ?? [];
        return row({ kind: 'roles', name }, roleName(name), model.provider === null ? '현재 세션을 따름' : match?.name || model.model || '모델 미지정',
          chain.length ? `대체 → ${chain.map(entry => 'role' in entry ? roleName(entry.role) : entry.model || '모델 미지정').join(' → ')}` : undefined);
      })}</ul>
    </section>
  </div>;
}
