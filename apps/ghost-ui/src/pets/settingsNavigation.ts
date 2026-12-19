import type { ObjectName } from '../ui/ObjectIcon';
import { routeLabels, uiTerms } from '../uiText';

export const workMetricsPath = '/work?view=metrics';
export const connectionStatusPath = '/settings?tab=host';

const page = (label: string, icon: ObjectName, keywords?: string) => ({ label, icon, keywords });
export const settingsPages = {
  team: page('Ghost', 'agent', `${uiTerms.ghostSettings} 사용자 지침 기억 도구 권한 스킬 PC 직접 실행 참고 자료`),
  models: page('모델', 'model', '기본 모델 대체 경로'),
  providers: page('제공자', 'key', '프로바이더 모델 API 키 인증 로그인'),
  slots: page(uiTerms.modelCombos, 'layers'),
  approvals: page('승인', 'approval', '자동 승인 직접 승인'),
  rules: page(uiTerms.rules, 'tasks'),
  activities: page('자동화', 'timer', uiTerms.activities),
  schedules: page(uiTerms.schedules, 'scheduled', '예약 반복 작업 일회성'),
  duty: page('근무 시간', 'suitcase', '근무 시간표 출근 퇴근'),
  connections: page(uiTerms.connections, 'integration'),
  vault: page('금고', 'safe'),
  devices: page('기기', 'pairing', '페어링 알림'),
  appearance: page('일반', 'appearance', '화면 테마 언어 Ghost 움직임 Mac 브라우저 세션 쿠키 로그인'),
  desktop: page('데스크톱 아바타', 'monitor'),
  voice: page('음성', 'mic', '통화 목소리'),
  update: page('업데이트', 'sync'),
  coding: page(routeLabels.coding, 'terminal', '내장 코딩 Pi'),
  limits: page(uiTerms.limits, 'usage'),
  mcp: page(uiTerms.mcp, 'mcp', 'MCP'),
  history: page(uiTerms.configHistory, 'history'),
  host: page(uiTerms.connectionStatus, 'server', '호스트 진단 다시 연결'),
};
export type SettingsId = keyof typeof settingsPages;
export const isSettingsId = (id: string | null): id is SettingsId => id !== null && Object.hasOwn(settingsPages, id);
export const settingsPath = (id: SettingsId) => `/settings?tab=${id}`;

export const settingsGroups: { label: string; folded?: boolean; ids: readonly SettingsId[] }[] = [
  { label: '기본 설정', ids: ['team', 'models', 'coding', 'appearance'] },
  { label: '자동화와 권한', ids: ['approvals', 'activities', 'limits'] },
  { label: '계정과 기기', ids: ['connections', 'vault', 'devices'] },
  { label: '앱', ids: ['update'] },
  { label: uiTerms.advanced, folded: true, ids: ['mcp', 'history'] },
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
export const ghostSettingsPath = (_historicalId?: string, detail?: GhostSettingsDetail) =>
  `${settingsPath('team')}${detail ? `&detail=${detail}` : ''}`;

export function legacySettingsDestination(tab: string | null): string | undefined {
  if (tab === 'metrics') return workMetricsPath;
}
