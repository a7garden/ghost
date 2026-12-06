import { test } from '@playwright/test';
import { screenshot, openScreen, type Screen } from './visual';
import { mockStateDecisions, mockVaultApi, visualSecureDecisionId, visualHandoffDecisionId } from './mocks';

/**
 * Seven screens × 1440x900 / 390x844 × light / dark, plus the three new vault and
 * decision surfaces (with their host API mocked at the network layer). Baselines
 * live under `e2e/__screenshots__/`; `bun run test:visual:update` regenerates them.
 */

const screens: Screen[] = [
  { name: 'home', route: () => '/', waits: () => ['위젯 편집', '어떤 항목부터 조사할까요?'] },
  { name: 'main-chat', route: state => `/ghosts/${encodeURIComponent(state.defaultGhostId)}`, waits: () => [] },
  { name: 'inbox', route: () => '/inbox', waits: () => ['어떤 항목부터 조사할까요?'] },
  { name: 'work', route: () => '/work', waits: () => ['회의 메모 요약', '끝난 일'] },
  { name: 'work-detail', route: state => `/work/${encodeURIComponent(state.workDoneId)}`, waits: () => ['주간 보고 초안'] },
  { name: 'conversation', route: state => `/ghosts/${encodeURIComponent(state.defaultGhostId)}`, waits: () => ['맡긴 일에서 볼 수 있어요'] },
  { name: 'team', route: () => '/settings?tab=team', waits: () => ['연구원', '기록가', 'Ghost 추가'] },
  { name: 'ghost-catalog', route: () => '/ghosts/add', waits: () => ['개발', '소설', '직접 만들기'] },
  { name: 'ghost-install', route: () => '/ghosts/add/dev', waits: () => ['할 수 있는 일', '일하는 방식'] },
  { name: 'projects', route: state => `/scopes/${encodeURIComponent(state.scopeId)}?view=documents`, waits: () => ['비행 기록 노트', '회의 정리'] },
  { name: 'project-chat', route: state => `/scopes/${encodeURIComponent(state.scopeId)}?conversation=${encodeURIComponent(state.projectConversationId)}`, waits: () => ['세 가지 요청'] },
  { name: 'vault', route: () => '/settings?tab=vault', waits: () => ['서비스 로그인', '업무 카드', '거래처 연락처', '배포 API 키'], prepare: page => mockVaultApi(page) },
  { name: 'decision-secure', route: () => `/inbox?decision=${visualSecureDecisionId}`, waits: () => ['금고에 전달', 'app.example.com'], prepare: page => mockStateDecisions(page) },
  { name: 'decision-handoff', route: () => `/inbox?decision=${visualHandoffDecisionId}`, waits: () => ['다 했어요', 'subscribe.example.com'], prepare: page => mockStateDecisions(page) },
];

const viewports = [
  { label: 'desktop', width: 1440, height: 900 },
  { label: 'mobile', width: 390, height: 844 },
];

for (const theme of ['light', 'dark'] as const) {
  for (const viewport of viewports) {
    test.describe(`${theme}-${viewport.label}`, () => {
      test.use({ colorScheme: theme, viewport: { width: viewport.width, height: viewport.height } });
      for (const screen of screens) {
        test(`${screen.name}`, async ({ page }) => {
          await openScreen(page, screen, theme);
          await screenshot(page, `${screen.name}-${theme}-${viewport.label}.png`);
        });
      }
    });
  }
}
