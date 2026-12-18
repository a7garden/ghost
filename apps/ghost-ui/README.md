# Ghost UI

상단의 브라우저와 Ghost 활동 버튼은 오른쪽 패널을 함께 쓴다. 선택한 버튼을 다시 누르면 닫힌다. 넓은 창에서는 사이드바와 오른쪽 패널의 안쪽 경계를 드래그하거나 경계에 포커스를 두고 ←/→로 폭을 조절한다. 폭은 기기에 저장되며 경계를 두 번 클릭하면 기본값으로 돌아간다.

프로젝트 대화에서 `Ctrl+B`를 놓고 1.5초 안에 `V`를 누르면 오른쪽, `-`를 누르면 아래에 패널이 열린다. `Ctrl+B` 다음 `H/J/K/L` 또는 `Ctrl+Shift+방향키`로 왼쪽·아래·위·오른쪽 패널에 포커스를 옮긴다. `Ctrl+B` 다음 `←/→`는 이전·다음 패널을 순환한다. 터미널에서는 터미널 키 입력을 우선한다. `/new`는 현재 패널만 새 대화로 바꾼다.

React 앱 하나를 Host가 Mac·웹·iPhone에 제공한다. [루트에서 의존성 설치와 빌드](../../README.md#개발)를 마친 뒤, 아래 명령은 **`apps/ghost-ui`에서** 실행한다.

## 예제 데이터로 실행

[시각 테스트의 준비](e2e/global-setup.ts)와 [종료](e2e/global-teardown.ts)만 사용한다. 브라우저를 띄우거나 스냅숏을 변경하지 않는다. 첫 번째 출력값은 열 주소, 두 번째는 이번 실행의 임시 디렉터리다.

```sh
GHOST_HOST=127.0.0.1 bun -e '
import setup from "./e2e/global-setup";
import teardown from "./e2e/global-teardown";
import { readRunState } from "./e2e/run-state";
delete process.env.GHOST_VISUAL_RUN_ROOT;
const stop = Promise.withResolvers();
for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, stop.resolve);
try {
  await setup();
  console.log(readRunState().baseUrl, process.env.GHOST_VISUAL_RUN_ROOT);
  await stop.promise;
} finally {
  if (process.env.GHOST_VISUAL_RUN_ROOT) await teardown();
}
'
```

- 실제 소스 Host가 빌드한 `dist/`를 제공한다. [로컬 응답 서버](e2e/mock-provider.ts)가 정해진 답과 도구 호출을 돌려준다. [준비 코드](e2e/seed.ts)가 소유자 API로 대화, 질문, 완료·확인 대기 중인 일과 프로젝트를 만든다. 실행자 이름은 `도우미` 하나다. 자동 활동 설정이 대기 승인을 무효화할 수 있어 두 번째 Host를 따로 만든다.
- **이 환경에서는 실제 계정·자격·저장소를 연결하지 않는다.** 결과 수용 카드를 만들려고 예제에서 PC 실행을 허용한다. 임시 작업 폴더는 보안 경계가 아니다. 모델의 능력, 외부 연동이나 실제 산출물의 품질은 이 예제로 평가할 수 없다.
- 종료할 때 브라우저와 Vite를 닫고 이 터미널에서 Ctrl+C를 누른다. 두 Host와 응답 서버가 종료되고 이번 실행의 임시 디렉터리가 지워진다. 예제 상태를 다시 만들려면 새로 실행한다.

### 재현 가능한 관찰 예

1. 출력된 주소를 그대로 열면 대화에서 「주간 보고 초안」은 완료, 「회의 메모 요약」은 확인 필요다. 「확인할 일」에는 결과 확인과 별도 대화의 질문이 하나씩 있다.
2. 「확인할 일」에서 **어떤 항목부터 조사할까요?**를 열고 「직접 답하기」에 초안을 적는다. **회의 메모 요약**으로 전환했다가 돌아오면 답변이 남는다. 「원래 대화」를 열면 **방향 점검**에만 이 질문이 보인다.
3. 「확인할 일」에서 **회의 메모 요약**을 선택해 「결과 수용」을 누른다. 「처리한 결정」에도 「결과 수용」으로 남아야 한다. 외부 작업에 권한을 준 「실행 승인」과 구별한다.
4. 「맡긴 일」에서 「끝난 일」을 고르고 `회의메모`를 검색한다. 상세를 열어 결과를 보고 뒤로 가면 검색어와 선택한 행이 남는다. 휴대폰에서는 「작업실」 위쪽에 「맡긴 일」이 있다.
5. 기본 대화로 돌아가 새로고침한다. 두 일은 완료로 보이고 질문 하나는 미처리로 남아야 한다. 이는 클라이언트 재접속 검사다. Host 중단 복구는 [별도 검사](../../README.md#검사)다.

새 대화에서는 「일로 맡기기」를 눌러 할 일과 완료 기준을 적고 다른 대화에 다녀온다. 같은 창에서 돌아오면 작성 내용과 입력 방식이 유지된다. 대화 목록에서 이 대화의 이름을 바꿀 수 있다. **제출 전 초안은 새로고침하면 지워지며 첨부 파일은 복원되지 않는다.**

연결 복구는 같은 격리 Host에 두 클라이언트를 연결해 확인한다. 한쪽에서 초안을 작성한 뒤 그 클라이언트만 오프라인으로 바꾼다. 다른 쪽에서 같은 대화에 메시지를 보낸다. 첫 클라이언트를 다시 연결했을 때 **새로고침 없이** 메시지가 한 번만 보이고 초안은 그대로여야 한다. 초안은 현재 창의 메모리에만 있으므로 새로고침은 다른 검사다.

넓은 화면(1440×900)과 좁은 화면(390×844)에서 같은 상태를 비교할 수 있다. 웹 너비만 줄인 검사는 실제 iPhone의 키보드·Keychain·푸시를 다루지 않는다.

## 긴 대화와 코딩 세션 탐색

- 입력창 오른쪽 **대화에서 찾기**(`Ctrl+Shift+F`)는 현재 창의 해당 대화에서 불러온 본문과 펼쳐진 도구 기록을 찾는다. 접힌 내용은 펼치고 이전 페이지는 먼저 불러온다. `Enter`와 `Shift+Enter`로 다음·이전 결과를 보고 `Esc`로 닫는다. 검색어는 전송하거나 주소에 남기지 않는다.
- 검색어가 없을 때 위·아래 버튼은 내가 쓴 메시지 사이를 이동한다. 검색을 열지 않고도 `Ctrl+Shift+↑` / `Ctrl+Shift+↓`로 이동할 수 있다. 빈 입력창에서는 `Ctrl+Home` / `Ctrl+End`로 처음과 끝에 간다. 위로 스크롤하면 본문 하단 중앙에 **최신 메시지**(코딩은 **최신 기록**) 화살표만 떠오른다. 본문 높이와 입력 폭은 유지하고, 더 읽을 내용이 남은 가장자리만 흐려진다. 화살표로 돌아가는 중에 직접 스크롤하면 이동이 멈춘다.
- **답변 대기**에서 일반 대화의 선택지는 누르면 바로 전송된다. 좁은 화면의 카드 오른쪽 위에서 접어도 작성 중인 답은 남는다. 코딩 세션에서는 긴 설명을 건너뛰려면 **선택지 N개**를 누르고, 항목을 고른 뒤 **선택 보내기**로 확정한다.
- 일반 대화와 코딩 세션에서 첨부 없이 입력창이 비어 있으면 `↑`로 같은 대화에서 내가 보낸 텍스트를 불러오고 `↓`로 되돌린다. 직접 수정하면 탐색을 끝낸다. 자동완성·다음 메시지 제안이 방향키를 쓰는 동안은 제안이 우선한다. 이전 첨부·프로젝트 선택은 불러오지 않으며 다시 보내려면 직접 전송한다.

## 원격 브라우저 읽기

웹·iPhone에서 글 위주의 페이지는 제목과 본문을 기기에서 그린다. 스크롤·선택·복사는 기기 안에서만 처리하며 Chrome의 위치를 바꾸지 않는다. 링크를 누르거나 원래 배치·이미지를 보려면 **원본 보기**, 로컬 읽기로 돌아가려면 **자동 보기**를 누른다. 입력 폼·영상·캔버스·직접 조작 인계에서는 원본 화면을 사용한다. Mac 주 창은 CEF에서 직접 그린다. 원격 원본은 최대 30fps로 움직임이 멈추면 한 번 더 선명하게 그린다.

## Vite로 수정하면서 보기

두 번째 터미널의 `apps/ghost-ui`에서 `root`를 **실행 중인 개발 Host**의 경로로 바꾼다. 빈 설치에서는 `serving` 뒤의 경로, 예제에서는 출력된 임시 디렉터리 아래 `primary/host`다.

```sh
root='/path/to/temporary/host'
test -f "$root/host.json" && GHOST_ROOT="$root" bun run dev
```

[개발 프록시](vite.config.mjs)는 시작할 때 `host.json`을 읽어 `http://127.0.0.1:5178/api` 요청에 인증을 붙인다. 빈 디렉터리만 만들어서는 동작하지 않는다. Host를 재시작하면 포트가 바뀔 수 있어 Vite도 다시 연다. 운영 루트를 지정하지 않는다. 빌드본은 이 프록시 대신 Host가 루프백 HTML에 토큰을 주입한다.

## 검증 범위

- `bun run test`는 `src/` 아래 Vitest, `bun run build`는 타입 검사와 Vite 빌드다. 둘 다 별도 Host가 필요 없다. 변경한 흐름은 격리 Host에서도 확인한다.
- [Playwright 설정](playwright.config.ts)의 `bun run test:visual`은 빌드 후 시스템 Chrome을 자동화하는 별도 검사다. 이 작업 환경에서 대화형 점검은 `agent-ui browser --session TASK`로 하고, 다른 Chrome 자동화에는 소유자 승인이 필요하다. [화면 시나리오](e2e/visual.spec.ts)와 [기존 이미지](e2e/__screenshots__)는 비교 자료다. 예를 들어 `home`은 지금 대화 경로 `/`를 열고 `team`은 Ghost 설정을 연다. 파일 이름은 예전 화면의 존재를 의미하지 않는다.
- 이미지 차이를 해석할 때는 경로·준비 데이터·테마·뷰포트와 [시계 고정·추천 응답 대체](e2e/visual.ts), [캡처 전용 스타일](e2e/capture.css)을 대조한다. `test:visual:update`는 검증이 아니라 기준 이미지 변경이다.

## 수정 위치

- [App.tsx](src/App.tsx)는 해시 경로와 이전 주소를 해석한다. [HostClient](src/host/client.ts)와 [HostStore](src/host/store.ts)가 명령, 스냅숏, SSE와 재연결을 맡는다. 공유 타입은 [계약 원본](../../packages/ghost-contract/src)에 연결된다.
- [GhostChat](src/features/GhostChat.tsx) · [확인할 일](src/features/Inbox.tsx) · [맡긴 일](src/features/WorkViews.tsx) · [프로젝트](src/features/ScopesView.tsx) · [설정](src/pets/Settings.tsx)
- [스타일 진입점](src/main.tsx) · [시각 기준과 에셋](../../design.md) · [화면별 설계 이력](DESIGN.md) · [용어](../../docs/ui-terminology.md) · [문서 편집기](src/editor)
- [companion](src/companion)과 [overlay](src/overlay)는 별도 빌드 진입점이다. 창 동작과 브리지는 [Mac 셸](../ghost-desktop/README.md), 모바일 셸은 [iPhone](../ghost-ios/README.md)에서 확인한다.
