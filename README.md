# Ghost

Mac·웹·iPhone에서 한 Ghost와 대화하고 일을 맡긴다. 오래 걸리는 일은 별도 세션에서 실행된다. **활동**에서 내 응답을 기다리는 일, 진행 상황과 결과를 보고 **자동화**에서 대화 예약과 자동 활동을 관리한다. 사용자는 원래 대화에서 진행 상황과 증거를 보고, 필요한 결정을 내리고, 재접속해 결과를 확인한다.

[제품 개념](docs/concept.md) · [현재 범위와 남은 수용 항목](docs/current-priorities.md) · [아키텍처](docs/architecture.md) · [운영과 복구](docs/local-operations.md) · [변경 전 기준점과 검증 기록](docs/baseline-2026-12-12.md)

## 개발

macOS에서 저장소 루트 기준. Bun 버전은 [package.json](package.json)의 `packageManager`에 맞춘다. UI는 별도의 잠금 파일을 쓴다. Host는 루트 워크스페이스에 속하므로 따로 설치하지 않는다.

```sh
bun install --frozen-lockfile
(cd apps/ghost-ui && bun install --frozen-lockfile)
bun run --cwd apps/ghost-ui build
```

**대화·결과 수용·재접속을 바로 보려면** [예제 데이터로 실행](apps/ghost-ui/README.md#예제-데이터로-실행)을 쓴다. 실제 모델 키나 운영 데이터가 필요 없다.

**빈 설치를 보려면** 다음 명령으로 소스 Host와 빌드한 UI를 함께 띄운다. 로그의 `serving … on http://127.0.0.1:…` 주소를 연다. 새 루트의 `no default model is configured`는 정상이다. `/api/health`는 수신 상태와 버전만 알려 준다.

```sh
dev_root=$(mktemp -d) &&
  GHOST_ROOT="$dev_root" GHOST_HOST=127.0.0.1 GHOST_PORT=0 \
  GHOST_UI_DIR="$PWD/apps/ghost-ui/dist" bun apps/ghost-host/src/main.ts serve
```

UI를 수정하면서 보려면 이 Host를 둔 채 [Vite를 연결](apps/ghost-ui/README.md#vite로-수정하면서-보기)한다. 빌드본만 볼 때는 Vite가 필요 없다. 종료는 각 터미널에서 Ctrl+C. 재시작을 시험하려면 같은 `dev_root`로 다시 실행하고 새 주소를 확인한다. 관찰이 끝나면 직접 만든 임시 루트만 정리한다.

`GHOST_ROOT`를 생략하면 **운영 루트**(`~/Library/Application Support/Ghost`)를 연다. 인자 없는 `bun run host`는 격리 실행이 아니다. `host.json`에는 소유자 토큰이 있다. 파일 전체나 인증된 HTML을 로그·캡처에 남기지 않는다. 별도 상태 루트가 Mac 접근이나 네트워크를 격리하지는 않는다.

## 검사

도구별 성공률·반복 실패와 현재 설정은 `ghost tool-health --days 7`로 확인한다. [진단 범위와 해석](docs/local-operations.md#도구-진단) · [코딩 세션의 백그라운드 명령](docs/coding-session.md#백그라운드-명령)

| 저장소 루트에서 | 범위 |
| --- | --- |
| `bun run typecheck` | 계약과 Host |
| `bun run test` | Host의 Bun 테스트. UI와 네이티브 셸은 제외 |
| `bun run --cwd apps/ghost-ui test` | UI의 Vitest |
| `bun run --cwd apps/ghost-ui build` | UI 타입 검사와 Vite 빌드 |
| [Mac 셸](apps/ghost-desktop/README.md#검증) · [iPhone 셸](apps/ghost-ios/README.md#검증) | 창·브리지·기기 동작은 해당 셸에서 별도 확인 |

단일 Ghost와 복구 경계만 빠르게 확인하는 예:

```sh
(cd apps/ghost-host && bun test test/single-ghost.test.ts test/state-lock.test.ts test/command-crash.test.ts test/runtime-recovery.test.ts)
```

[serve](apps/ghost-host/src/app.ts), `openApp()`, `Core`는 모두 하나의 Ghost만 실행한다. 전환 전 팀 동작은 [테스트 전용 구현](apps/ghost-host/test/legacy/team.ts)으로 재현한다. 실행 권한이나 복구를 바꾼 경우 [단일 모드 테스트](apps/ghost-host/test/single-ghost.test.ts)와 격리 `serve`를 구분해서 확인한다.

## 코드에서 따라가기

| 관찰할 것 | 시작점 |
| --- | --- |
| 요청과 화면 갱신 | [계약](packages/ghost-contract/src/index.ts) → [HTTP·SSE](apps/ghost-host/src/api/server.ts) → [명령](apps/ghost-host/src/core/commands.ts) → [원장과 이벤트](apps/ghost-host/src/ledger/ledger.ts) → [UI 스토어](apps/ghost-ui/src/host/store.ts) |
| 대화와 실행 권한 | [Pi Durable](apps/ghost-host/src/engine/index.ts) · [도구 구성](apps/ghost-host/src/tools/index.ts) · [단일 Ghost 경계](apps/ghost-host/src/core/single-ghost.ts) · [지침의 출처](docs/agent-conduct.md#지침을-어디에-둘까) |
| 맡긴 일과 결과 | [Work 수명주기](apps/ghost-host/src/core/works.ts) · [결정](apps/ghost-host/src/core/decisions.ts) · [효과](apps/ghost-host/src/core/effects.ts) · [검증](docs/architecture.md#verification) |
| 저장소 작업 | [프로젝트](docs/project-design.md) · [맡긴 코딩 실행](docs/coding-execution.md) · [내장 세션](docs/coding-session.md) · [작업대와 터미널](docs/coding-workbench.md) |
| 화면과 에셋 | [UI 진입점·관찰법](apps/ghost-ui/README.md) · [디자인과 원본](design.md) · [용어](docs/ui-terminology.md) |
| Mac 조작·음성 | [Ghost Control](apps/ghost-control) · [통화](docs/voice-calls.md) · [로컬 음성 서버](apps/ghost-voice-server/README.md) |
| 설치·업데이트 | [릴리스 절차](docs/local-operations.md#개발-변경의-자동-운영-반영) · [배포 이력](docs/rollouts.md) |
