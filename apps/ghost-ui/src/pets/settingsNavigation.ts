import { Bot, BriefcaseBusiness, Clock3, Cpu, Gauge, History, KeyRound, Layers, ListChecks, Mic, MonitorSmartphone, Palette, PlugZap, RefreshCw, Repeat2, ShieldCheck, Smartphone, Users, Wifi, Workflow, Wrench, type LucideIcon } from 'lucide-react';
import { routeLabels, uiTerms } from '../uiText';

export const workMetricsPath = '/work?view=metrics';
export const orchestrationPath = '/settings/orchestration';
export const connectionStatusPath = '/settings?tab=host';

const page = (label: string, icon: LucideIcon, keywords?: string) => ({ label, icon, keywords });
export const settingsPages = {
  team: page('Ghost', Users, `${uiTerms.ghostSettings} 페르소나 역할 기억 도구 권한 스킬 PC 직접 실행 참고 자료`),
  models: page('모델', Cpu, '기본 모델 대체 경로'),
  providers: page('제공자', KeyRound, '프로바이더 모델 API 키 인증 로그인'),
  slots: page(uiTerms.modelCombos, Layers),
  approvals: page('승인', ShieldCheck, '자동 승인 직접 승인'),
  rules: page(uiTerms.rules, ListChecks),
  activities: page('자동화', Repeat2, uiTerms.activities),
  schedules: page(uiTerms.schedules, Clock3, '예약'),
  duty: page('근무 시간', BriefcaseBusiness, '근무 시간표 출근 퇴근'),
  connections: page(uiTerms.connections, PlugZap),
  vault: page('금고', KeyRound),
  devices: page('기기', Smartphone, '페어링 알림'),
  appearance: page('일반', Palette, '화면 테마 언어 Ghost 움직임'),
  desktop: page('데스크톱 아바타', MonitorSmartphone),
  voice: page('음성', Mic, '통화 목소리'),
  update: page('업데이트', RefreshCw),
  coding: page(routeLabels.coding, Bot, '내장 코딩 Pi'),
  orchestration: page(uiTerms.orchestration, Workflow, '코딩 에이전트 위임 하네스'),
  limits: page(uiTerms.limits, Gauge),
  mcp: page(uiTerms.mcp, Wrench, 'MCP'),
  history: page(uiTerms.configHistory, History),
  host: page(uiTerms.connectionStatus, Wifi, '호스트 진단 다시 연결'),
};
export type SettingsId = keyof typeof settingsPages;
export const isSettingsId = (id: string | null): id is SettingsId => id !== null && Object.hasOwn(settingsPages, id);
export const settingsPath = (id: SettingsId) => id === 'orchestration' ? orchestrationPath : `/settings?tab=${id}`;

export const settingsGroups: { label: string; folded?: boolean; ids: readonly SettingsId[] }[] = [
  { label: 'Ghost와 일', ids: ['team', 'models', 'approvals', 'activities'] },
  { label: '개발', ids: ['coding', 'orchestration'] },
  { label: '계정과 기기', ids: ['connections', 'vault', 'devices'] },
  { label: '앱', ids: ['appearance', 'update'] },
  { label: uiTerms.advanced, folded: true, ids: ['limits', 'mcp', 'history'] },
];

/** The old detail URLs still work. These siblings share one directory row, not one stored setting. */
export const settingsFamilies: ReadonlyArray<{ parent: SettingsId; parts: readonly { id: SettingsId; label: string }[] }> = [
  { parent: 'models', parts: [{ id: 'models', label: '모델 경로' }, { id: 'providers', label: '제공자' }, { id: 'slots', label: uiTerms.modelCombos }] },
  { parent: 'approvals', parts: [{ id: 'approvals', label: '자동 승인' }, { id: 'rules', label: uiTerms.rules }] },
  { parent: 'activities', parts: [{ id: 'activities', label: uiTerms.activities }, { id: 'schedules', label: uiTerms.schedules }, { id: 'duty', label: '근무 시간' }] },
  { parent: 'appearance', parts: [{ id: 'appearance', label: '화면과 언어' }, { id: 'voice', label: settingsPages.voice.label }, { id: 'desktop', label: settingsPages.desktop.label }] },
];
export const settingsFamily = (id: SettingsId) => settingsFamilies.find(family => family.parts.some(part => part.id === id));
export const settingsParent = (id: SettingsId) => settingsFamily(id)?.parent ?? id;

export const ghostSettingsDetails = { model: '모델', access: '도구와 스킬', memory: '기억', attachments: '참고 자료' } as const;
export type GhostSettingsDetail = keyof typeof ghostSettingsDetails;
export const ghostSettingsDetail = (value: string | null): GhostSettingsDetail | undefined =>
  value !== null && Object.hasOwn(ghostSettingsDetails, value) ? value as GhostSettingsDetail : undefined;
export const ghostSettingsPath = (ghostId?: string, detail?: GhostSettingsDetail) =>
  `${settingsPath('team')}${ghostId ? `&ghost=${encodeURIComponent(ghostId)}${detail ? `&detail=${detail}` : ''}` : ''}`;

export function legacySettingsDestination(tab: string | null): string | undefined {
  if (tab === 'metrics') return workMetricsPath;
  if (tab === 'import-harness') return `${orchestrationPath}?import=1`;
  if (tab === 'orchestration') return orchestrationPath;
}
