# Ghost 로컬 운영

[개발 Host](../README.md#개발) · [배포와 복구](#개발-변경의-자동-운영-반영) · [백업](#백업) · [버전별 설치·검증 이력](rollouts.md)

운영 상태는 [실행 중인 Host](#확인)에서 확인한다. 이력의 버전·기기·모델·권한은 기록 당시의 값이다.

## 구성

| 역할 | 진입점 |
| --- | --- |
| Host | `ghost serve` 한 프로세스. 상태 루트(`~/Library/Application Support/Ghost`)의 단일 writer이고 API·웹 UI·기기 연결을 같은 포트(기본 `127.0.0.1:62062`)에서 제공한다. LaunchAgent `com.a7.ghost`가 `ghost service install`이 만든 `~/.local/share/ghost/bin/ghost-launch`로 띄운다. |
| Mac 앱 | `~/Applications/Ghost.app`. 상태 루트의 `host.json`을 읽어 실행 중인 Host에 붙기만 한다. Host를 띄우거나 끄지 않는다. `~/.config/ghost/console.json`은 `root`만 읽는다. |
| iPhone | 페어링한 기기가 Host의 공개 origin(`publicOrigin`, TLS 리버스 프록시)으로 직접 접속한다. 별도 Gateway는 없다. |
| 웹 | `https://ghost.a7garden.com`. [같은 Tailnet](#같은-웹-주소로-tailnet에서-접속)에서는 기존 `ts.net` 로그인 없는 입구로 이동한다. 공개 경로는 Cloudflare Access(이메일 인증코드, `a7garden@icloud.com`만 허용, 세션 7일) → Mac Studio의 `com.a7.ghost-cloudflare` → Host다. Host가 Access JWT를 다시 검사한다. |

## 워크트리와 브랜치 정리

1. 정본 체크아웃은 `~/Workspace/Projects/ghost`의 `main`이다. `git worktree list --porcelain`으로 연결 상태를, `git branch --merged main`으로 병합 여부를 확인한다.
2. 작업자가 만든 임시 개발 워크트리는 검증한 커밋이 `main`에 들어가고 원격에 푸시된 뒤 정리한다. `git status --short --ignored=matching`으로 미커밋 변경, 미추적 산출물, 무시된 파일을 확인한다. 보존할 내용이 없을 때만 `git worktree remove`, `git branch -d` 순서로 정리한다. 미병합 브랜치, 다른 작업자의 워크트리와 변경 사항은 보존한다.
3. 상태 루트의 `worktrees/`와 `coding-sessions/` 아래는 각각 [맡긴 일](architecture.md#engine)과 [내장 코딩 세션](coding-execution.md#시작과-복구)의 작업 경로다. `main`에 병합됐거나 Git 상태가 깨끗하다는 이유만으로 제거하지 않는다. 원격 브랜치 삭제도 로컬 정리와 분리한다.

정리 후보를 찾을 때는 `git worktree prune --dry-run --verbose`와 `git remote prune --dry-run <remote>`를 쓴다. 전자는 사라진 워크트리의 등록 정보, 후자는 원격에서 이미 사라진 브랜치의 로컬 추적 참조를 확인한다.

## 개발 변경의 자동 운영 반영

소유자 상시 승인(2026-11-07): 검증한 Ghost 구현 변경은 별도 확인을 묻지 않고 같은 작업에서 운영 앱까지 반영한다. 빌드만 하거나 “운영 미반영” 상태로 개발 작업을 끝내지 않는다. 런타임에 영향 없는 문서 수정만 배포 대상에서 제외한다. 2026-11-10부터 반영은 GitHub Release와 Host 자체 업데이트로 한다.

1. 해당 변경의 테스트·타입 검사·실행 검증과 필요한 독립 검토를 마치고 `main`에 커밋한다. 검증되지 않은 편집을 감시해 즉시 설치하는 watcher는 만들지 않는다.
2. `apps/ghost-host/package.json`의 `version`을 올린다. 네이티브 셸(`apps/ghost-desktop/src-tauri`)이 바뀐 때만 `tauri.conf.json`·`Cargo.toml` 버전도 올리고, iPhone 네이티브(`apps/ghost-ios`)가 바뀐 때만 `project.yml`·`project.pbxproj`의 `CURRENT_PROJECT_VERSION`을 올린다. 커밋한다.
3. 버전 커밋까지 GitHub에 일반 푸시하고 깨끗한 작업 트리에서 `bun scripts/release.ts --publish`. [게시 검사](../scripts/release.ts)는 해당 커밋을 포함하는 GitHub 원격 추적 브랜치를 요구한다. 게시 직후 자동 설치가 시작될 수 있으므로 그 전에 운영 프로세스 경로·리스너·루트와 보존할 상태를 확인한다. 검사(Host·계약 타입, Host·UI 테스트, 셸 `cargo test`)를 통과해야 빌드한다. Developer ID로 Host 번들 `Ghost Host.app`(`dev.projectoxi.ghost.host`, 릴리스의 `ghost`는 이 번들을 실행하는 셸 shim)과 `Ghost.app`에 서명하고, iPhone 앱은 유료 팀 개발 프로필로 서명한 `Ghost.ipa`로 만든다(등록된 기기만 설치). 내보낸 IPA의 서명과 내장 프로필 양쪽에 `aps-environment=development`가 있어야 하며, 없으면 릴리스를 중단한다. `~/.tauri/ghost.key`로 셸 번들과 `ghost-release.json`에 서명해 `v<version>` 태그와 Release를 올린다. 키를 잃으면 설치된 Host와 앱이 더는 업데이트를 받지 못한다.
   - Host는 Bun의 JIT를 허용한 강화 런타임으로 서명하고, 게시할 때 `Ghost Host.app`을 별도로 공증한다. GitHub의 `v<버전>` 태그 워크플로는 저장소에 등록한 Apple 자격을 쓴다. 로컬 게시에서는 `GHOST_NOTARY_PROFILE`에 기존 `notarytool` 키체인 프로필 이름을 지정할 수 있다. 빌드만 할 때는 Host를 공증하지 않는다. 공증 티켓을 붙인 뒤 파일 해시를 만들고, 최종 아카이브에서 다시 꺼낸 Host의 서명·티켓·Gatekeeper 검사가 실패하면 게시하지 않는다.
   - 게시 전에 배포할 `chromium.zip`에서 검증·추출한 Chromium과 서명된 `agent-browser`로 [단계별 관찰](../apps/ghost-host/test/browser-plan.test.ts)과 [키보드 입력](../apps/ghost-host/test/browser-keyboard.test.ts)을 검사한다. 격리된 로컬 페이지에서 한 탭의 관찰·중단·인계, 두 번째 탭 구분, 한글 입력과 캔버스로 이동한 뒤 이전 입력란이 바뀌지 않는지 확인한다. 개발 중에는 `GHOST_TEST_AGENT_BROWSER`, `GHOST_TEST_CHROME`을 각 실행 파일의 절대경로로 지정하고 `bun test apps/ghost-host/test/browser-plan.test.ts apps/ghost-host/test/browser-keyboard.test.ts`를 실행한다. 시스템 Chrome만으로는 동봉 브라우저의 내부 탭 차이를 검증할 수 없다.
4. [업데이터](../apps/ghost-host/src/update/index.ts)는 자동 확인이 켜져 있으면 새 릴리스를 자동 설치할 수 있다. 설정 › 고급 › 업데이트 또는 Owner API의 `GET /api/update`에서 현재 버전·대상·진행 상태를 먼저 확인한다. 필요하면 `POST /api/update/check` 후 다시 확인하고, 설치가 시작되지 않았을 때만 「설치」 또는 `POST /api/update/install {"version":"<version>"}`을 쓴다. Host가 받은 묶음의 해시·파일·`ghost version`을 확인해 `releases/<version>-<commit>`에 두고, 진행 중 대화·실행이 없을 때 `backups/pre-<version>-<commit>-<ms>/`에 백업한 뒤 `current`를 원자 교체하고 정상 종료한다. launchd가 새 릴리스를 띄운다. 새 릴리스가 정상 시작하면 실행 중 릴리스 직전 백업 하나만 남기고 이전 설치의 `pre-*` 백업, 이전 릴리스, 이전 릴리스가 풀어 둔 Chromium(`browser/chromium-<sha256>`)을 지운다(백업은 이름이 `pre-<version>-<commit>-<ms>`이고 완료된 `backup.json`이 있는 디렉터리만). 저장 형식이 바뀌는 설치 직전 백업을 더 오래 두려면 다음 설치 전에 이름을 바꿔 옮긴다. 유휴가 오지 않으면 `waiting`에 머문다. 끊지 말고 차단 사유로 보고하고, 필요하면 `POST /api/update/cancel`.
5. `GET /api/update`의 `lastResult.outcome`이 `installed`이고 `lastResult.to`가 이번 `<version>-<commit>`인지, health 버전·준비 상태·기존 Ghost·대화·맡긴 일 보존을 Owner API로 확인한다. 운영 루트에는 `ghost doctor`를 실행하지 않는다. **설치된 Ghost 앱**에서 바뀐 화면을 실제로 연다. 셸 버전을 올린 릴리스는 같은 화면의 「앱 업데이트」로 앱을 바꾸고 다시 연 뒤 확인한다. iPhone 빌드를 올린 릴리스는 iPhone 앱의 「앱 업데이트」(이전 셸이면 Mac 설정 › 고급 › 업데이트 › iPhone 앱의 QR 코드)로 설치하고, 설치 확인은 iPhone에서 소유자가 누른다.
6. 새 Host가 세 번 연속 뜨지 못하면 launcher가 저장 형식 지문이 같은 경우에만 이전 릴리스로 되돌리고 `rolled_back`을 남긴다. 지문이 다르면 `failed`로 남기고 되돌리지 않는다. 데이터 복원·파괴적 마이그레이션·secrets 복원은 별도 승인이 필요하다. 수동 전환도 저장 호환성과 유휴 상태를 확인한 경우에만 `current`를 이전 릴리스로 바꾸고 `launchctl kickstart -k gui/$(id -u)/com.a7.ghost`. 버전·백업·검증 결과는 [설치와 운영 이력](rollouts.md#설치와-검증-기록)에 기록한다.

다른 원격의 브랜치 푸시가 실패해도 GitHub 게시 조건을 충족해 Release를 올릴 수 있으면 운영 반영은 진행한다. 푸시 실패를 숨기거나 완료로 간주하지 않고 미전송 커밋과 원격 차단 사유를 따로 보고한다. GitHub에 Release를 올릴 수 없으면 `dist/release/<version>/`에 검증한 묶음을 보존하고 차단 사유를 보고한다.

운영 루트에 두 번째 Host를 띄우거나 진행 중인 대화와 실행을 끊지 않는다. 설치된 앱 창에 현재 Space에서 접근할 수 없다면 강제로 앞으로 가져오지 않는다. 안전하게 설치한 뒤 Owner API와 제공된 UI까지 확인하고, 네이티브 앱 조작을 확인하지 못했다고 따로 보고한다.

### 단일 Ghost 전환 확인

[전환 규칙](architecture.md#single-ghost-cutover)에 따라 기본 Ghost·대화 ID와 기존 기록 개수, 현재 권한이 유지되는지 확인한다. 이전 실행자는 읽기 전용이고 그 자동 활동과 예약은 멈춘다. 다시 필요하면 원래 대상과 범위를 확인해 새 활동을 승인하거나 새 일을 맡긴다. 이전 연결·금고·PC 권한을 합치지 않는다. 결과를 알 수 없는 외부 효과는 확인할 일에서 실제 결과만 대사한다. 처음 여는 앱은 대화창을 표시해야 한다. 저장 형식이 바뀌므로 문제가 있다고 구 버전을 같은 루트에 임의로 실행하지 않는다.

## 브라우저·메일·문자 연결

- 대화의 **브라우저 화면**은 Mac·iPhone에서 같은 세션을 표시한다. `browser_handoff`로 직접 조작한 뒤 제어권을 돌려주면 Ghost가 새 화면을 확인하고 이어간다. CAPTCHA·패스키는 소유자가 처리한다.
- 원격 브라우저에서 입력란을 클릭하면 바로 타이핑할 수 있다. 한글은 조합이 끝난 글자만 전달한다. 터치 화면에서는 입력란을 탭하고 아래에 글을 쓴 뒤 **글자 보내기**를 누른다. **Enter**는 별도의 키 입력이다.
- WebGL·Canvas를 직접 조작할 때 Mac에서는 마우스를 쓴다. 원격 터치 화면은 기본적으로 손가락을 끌면 페이지가 스크롤된다. 입력란 옆 손 모양 **직접 드래그**를 켜면 선을 그리거나 3D 모델을 돌릴 수 있다. 다시 누르면 스크롤로 돌아간다. 가로로 긴 표는 좌우로 밀고, 작은 화면에서 사이트의 오른쪽이 잘리면 **넓은 화면**(↔)으로 전환한다. 같은 탭의 표시 폭을 최소 1024 CSS 픽셀로 바꾸므로 글씨가 작아질 수 있다. 다시 누르면 패널 폭으로 돌아간다.
- HTTPS 페이지에서 열쇠 모양 **로그인 정보**를 열고 **로그인 추가** → **금고에 저장**을 누른다. 현재 사이트에서 Ghost가 사용할 수 있게 저장하며, 같은 아이디의 비밀번호 변경은 **금고**에서 한다. 저장만으로 로그인되지는 않는다. 페이지에서 해당 칸을 선택하고 열쇠 메뉴에서 **아이디** 또는 **비밀번호**를 눌러 채운 뒤 사이트에서 로그인한다. 다른 사이트, 개발 서버 미리보기, 프레임 안에는 입력하지 않는다.
- **메일 → 메일 계정 연결**에서 공용 연결 설정을 연다. Gmail·iCloud·Naver·Daum 프리셋이나 직접 IMAP/SMTP, 등록한 Outlook OAuth2를 지원한다. IMAP은 TLS, SMTP는 465 암시적 TLS 또는 587 STARTTLS다. Gmail·iCloud는 제공자 앱 비밀번호가 필요하다. 기존 Google OAuth 연결은 계정 식별·Drive용이지 Gmail 메일 권한이 아니다. 주 계정 비밀번호나 임의 OAuth 클라이언트로 우회하지 않는다.
- 메일 쓰기·답장·전달은 소유자가 앱에서 직접 보낸다. Ghost의 메일 도구는 별도 허용이며, `mail_send`는 수신인·제목·본문 전체 승인 뒤 전송한다. 전송 결과가 불명확하면 같은 요청의 상태만 확인하고 새 요청으로 재발송하지 않는다. 전송 뒤 목록을 다시 읽으며, **메일 새로고침**으로 이후 도착한 메일을 확인할 수 있다.
- **메일** 화면은 계정이 둘 이상이면 **전체 계정**(모든 받은편지함을 날짜순으로 합침)으로 열린다. 한 번 고른 계정 또는 전체 계정은 기억한다. 목록은 90초마다와 화면으로 돌아올 때 조용히 새 메일을 읽어 맨 위에 더하며, 검색 중에는 갱신하지 않는다. 새로 쓰는 메일과 전달은 보내는 계정을 고르고, 답장은 받은 계정에서만 보낸다.
- `host_message_codes`는 Mac 도구 허용에 더해 실행 중인 Host의 **전체 디스크 접근 권한**이 필요하다. iPhone의 SMS를 받으려면 같은 Apple 계정의 Mac으로 **문자 메시지 전달**을 켠다. Messages DB는 읽기 전용이며, 권한을 우회하거나 DB/WAL을 따로 복사해 읽지 않는다.
- 카드·이름·전화·주소·상세주소·우편번호는 **금고**에 저장한다. 카드 채우기는 사이트·금액·끝 네 자리·입력 항목을 묶어서 승인하고, 구매 버튼은 별도로 승인한다. 새 연락처 필드 보존을 위해 저장 지문에 `/browser-vault-2`를 넣으므로 이전 지문으로의 자동 롤백은 하지 않는다.
- 자동 로그인 저장은 페이지의 필드 표기만 믿지 않는다. 카드 번호처럼 보이는 12–19자리 값은 로그인 정보로 저장하지 않고, 3–8자리 숫자형 비밀번호는 CVC·인증번호와 구분할 수 없어 제외한다. 실제 숫자 ID·PIN은 **금고**의 보안 양식에 직접 저장한다. 카드 입력 뒤에는 모델 스크린샷 차단과 숫자 형식 변경 마스킹을 유지한다.
- Host의 비공개 Chrome 관찰 연결이 끊기면 실패한 입력을 자동 재전송하지 않는다. 다음 새 조작에서 복구한다. 실제 Mac 창의 관찰 손실이나 안전하지 않은 관찰 문서는 기존 브라우저 종료를 확인한 뒤 세션 전용 새 저장 키·빈 화면으로 전환하므로 재로그인이 필요할 수 있다. 이전 저장 파일은 삭제하지 않는다. 전화의 화면 스트림 재접속과는 다른 보호 절차이며, 화면 크기 변경·백그라운드 캡처만으로 실제 창을 종료하지 않는다.

<a id="development-preview"></a>
### 개발 서버와 Ghost 활동 보기

- 원격 작업 화면에서는 주소창 옆 `…`에서 화면 폭 전환, 로그인 정보, 요소 선택, Mac 창 열기 또는 개발 서버 보기 종료를 선택한다. 현재 세션에 해당하는 항목만 보인다. Mac 내장 탭은 페이지가 입력을 직접 받고, 원격 화면은 Host가 보낸 화면과 같은 크기의 프레임을 확인한 뒤 입력을 전달한다.
- Ghost와 연결된 기기에서 포트를 등록하지 않고도 `http://localhost:5173`이나 `http://127.0.0.1:3000`을 열 수 있다. 1024–65535 중 62062와 Ghost Host 포트는 제외한다. 인증 없는 로컬 관리 화면도 브라우저 권한으로 열 수 있으므로 민감한 서비스에는 별도 인증을 둔다. Mac 상태 루트 `config.json`의 `browser.previewPorts`는 자주 쓰는 포트의 바로가기 목록이다(최대 16개).
- Mac에서 서버를 `127.0.0.1`에 띄운다. 연결된 기기의 새 대화에서 **작업 화면**를 열고 포트를 고르거나 `localhost:5173/path`를 입력한다. Mac의 빈 내장 패널은 직접 대화의 첫 탐색을 한 대화·한 네트워크에 연결한다. Ghost가 먼저 열어도 작업 화면에서 같은 탭에 직접 입력한다. 개발 서버는 탭 개수 버튼에서 **보기 종료**로 닫는다. 닫은 패널을 새 네트워크에 연결하려면 Mac 앱을 다시 연다. 그 전에는 원격 화면을 쓰거나 첫 이동 전에 **독립 Chromium 창에서 열기**를 선택한다. 독립 창은 **독립 창에 개발자 도구도 열기**도 지원한다. iPhone은 원격 화면을 쓴다. 이미 원격으로 연 세션은 자동으로 전환하지 않는다. 외부에 포트를 열 필요가 없다. HTTP와 같은 포트의 실시간 변경은 지원하지만 다른 포트의 API나 외부 CDN에는 연결하지 않는다. **보기 종료**는 개발 서버는 그대로 두고 브라우저 세션만 닫는다.
- 공개 사이트는 Mac 내장 패널 또는 **독립 Chromium 창에서 열기**를 선택한다. 같은 Ghost·대화의 영속 쿠키를 복원하고, 쿠키 변경 저장 또는 정상 종료 후 24시간 동안 세션 쿠키도 자동으로 이어 쓴다. **설정 → 일반 → Mac 브라우저 → 세션 쿠키 24시간 유지**는 이 Mac의 모든 대화에 적용되지만 쿠키는 대화끼리 공유하지 않는다. 이 옵션을 끄면 각 대화에서 다음에 공개 사이트용 브라우저를 시작할 때 저장된 세션 쿠키를 지운다. 사이트가 로그인을 만료시키면 다시 로그인해야 한다. 이전 탭은 최대 12개로, HTTPS 사이트와 짧은 단일 경로만 보관하고 쿼리·프래그먼트는 버린다. 로그인 등 민감한 경로는 사이트 첫 화면으로 바꾼다. 폼 내용·개발 서버는 복원하지 않는다. 마지막 3초의 변경은 유실될 수 있다. 탭을 복원한 뒤 원하는 주소를 직접 연다.
- [요소 선택과 주석](../apps/ghost-ui/README.md#독립-창과-요소-선택)은 표시된 화면의 구조와 수치만 읽는다. 주석은 입력란에 추가하고 직접 확인해 보낸다.
- **작업 화면**은 Ghost의 브라우저와 Mac 작업을 따라간다. 직접 탐색 중에는 **Ghost 활동 보기**로 전환하고 **브라우저 열기**로 돌아온다. 실제 좌표를 확인한 동작만 커서로 표시한다. 맡긴 일 상세에서는 해당 일의 대화를 본다.
- 브라우저는 처음에 **보기 전용**이다. **넘겨받기**를 누르면 진행 중인 브라우저 명령이 끝난 뒤 **직접 조작 중**으로 바뀐다. Ghost가 먼저 요청했다면 **직접 조작**을 누른다. 패널을 닫아도 Ghost에게 돌아가지 않는다. 대화의 인계 요청에서 다시 열 수 있다. 다른 도구나 Mac 전체를 일시 정지하는 기능은 아니다.
- 마친 뒤 필요하면 **다음 지시**에 이어서 할 일을 적고 **Ghost에게 돌려주기**를 누른다. 지시는 원래 대화의 답변으로 남으므로 비밀번호·인증 코드는 넣지 않는다. 결제·전송 승인은 별개다. 모델 연결이 끊기면 알림을 확인하고 연결을 복구한다. `browser.handoff: false`, 권한 밖의 대화와 개발 서버 미리보기에서는 새 인계를 시작할 수 없다.
- 진행 상태가 바뀌는 페이지에서는 “내보내기 중이 뜬 뒤 다운로드 준비가 되는지 확인해 줘. 오류가 먼저 뜨면 멈춰”처럼 요청한다. 탭 하나에서 Ghost가 짧게 문구 변화를 지켜본다. **넘겨받기**나 페이지 이동은 관찰을 중단한다. 확인 시간이 지나도 제출·전송이 실패했다는 뜻이 아니므로 먼저 실제 처리 내역을 확인한다.
- Mac 전체 화면을 녹화하지 않는다. Ghost가 도구로 확인한 창의 마지막 이미지와 그 이미지에 대응하는 클릭·드래그만 표시한다. 접근성 동작만 있으면 동작 종류만, 보호된 입력란이 있으면 안내만 보인다. 창 이미지는 90초 뒤, 탭을 숨기거나 연결이 끊길 때 지운다.

<a id="browser-handoff"></a>
브라우저의 새 로그인 인계 요청을 끄려면 기존 `config.json`의 `browser` 객체에 `"handoff": false`를 추가하고 정상 재시작한다. 생략하면 켜진다. 이미 시작한 인계는 소유자가 답할 때까지 유지되며, 자동화를 재개하면 새 스냅샷이 필요하다. 이 옵션은 금고를 삭제하거나 브라우저 자체를 끄지 않는다.

릴리스는 `stage-chromium.sh`에서 Apple Silicon용 ungoogled-chromium 159.0.8154.58-1.1의 해시·서명자·Gatekeeper 판정을 확인한다. 업데이트할 때 버전과 SHA-256을 함께 갱신하고 로그인 인계와 복귀를 시험한다. Host는 `browser`가 설정된 경우 동봉한 `chromium.zip`을 상태 루트의 `browser/` 아래 해시별로 풀어 쓴다. 개발 실행은 `browser.chrome`이나 설치된 Chrome을 사용한다. Obscura는 배포하거나 도구로 선택하지 않는다.

PC 조작은 릴리스의 `Ghost Control.app`·`agent-desktop` 1.2.0·Geist 2.0.0을 자동 감지한다. 끄려면 `config.json`에 `"desktop": null`을 넣는다. 개발 사본은 `"desktop": {"control": "/절대경로/Ghost Control.app", "agentDesktop": "/절대경로/agent-desktop", "geist": "/절대경로/geist"}`로 지정한다. `stage-desktop.sh`는 Geist 저장소의 고정 커밋 `7caf4c0`만 빌드하며 미커밋 편집은 포함하지 않는다(`GEIST_REPO`로 저장소 위치 지정).

처음에는 설치된 `Ghost Control.app/Contents/MacOS/ghost-control permissions --request`를 실행하고 시스템 설정에서 **Ghost Control**의 손쉬운 사용과 화면 기록을 승인한다. 앱은 권한 확인 전에 LaunchServices에 등록된다. 등록이 없으면 macOS가 승인을 저장하고도 설정 목록에서 숨기는 `kLSApplicationNotFoundErr`가 발생한다. 같은 번들 ID·Developer ID로 다시 빌드한 사본과 별도 launchd 작업에서 두 권한이 유지되는 것을 확인했다. 테스트용 ad-hoc 빌드는 별도 번들 ID를 써서 운영 권한을 덮어쓰지 않는다.

Ghost 설정에서 **PC 조작** 도구와 **PC 직접 실행**을 함께 허용해야 한다. 화면과 입력은 실제 로그인한 사용자의 앱에 적용된다. 구조 읽기·일반 입력은 agent-desktop의 접근성 조작, 캔버스·좌표 입력은 Geist의 물리 조작이다. `desktop_pointer`·`desktop_keys`는 기본으로 백그라운드 입력을 보낸다(대상 앱을 활성화하지 않고 소유자의 포인터를 움직이지 않으며 전달은 검증되지 않는다). 앱이 백그라운드 입력을 무시할 때만 `headed: true`로 전경 입력을 요청할 수 있고, 백그라운드 실패를 전경으로 자동 전환하지는 않는다. `desktop_press`는 앱 대상 키 입력이며 의미 기반 전달을 보장하지 않는다. 다른 Space의 창도 `desktop_screenshot`과 백그라운드 입력으로 먼저 조작한다. 소유자가 전환을 요청하면 `desktop_focus`에 정확한 `window_id`를 지정한다. 다른 Space라면 해당 Space로 전환한 뒤 새로 관찰하며, 창을 강제로 앞으로 가져오지 않는다. Geist는 잠든 디스플레이를 깨울 수 있지만 잠금은 해제하지 않는다. 비밀번호·카드 입력은 브라우저 금고 경로를 쓴다.

Geist worker의 IPC는 실행 파일 identity를 기준으로 나뉘므로 Host마다 `<root>/desktop/runtime/geist-*`에 전용 실행 파일을 APFS clone으로 만든다. 정상 종료가 확인되면 해당 사본을 제거한다. 강제 종료나 정리 실패 뒤에는 복구를 위해 보존하고, 다음 헬퍼는 새 사본을 쓴다.

PC 통합 검증(2026-11-10): 전용 임시 창에서 Host 도구 → 효과 원장 → 서명 헬퍼 → agent-desktop/Geist 경로로 한글 값 채우기, 체크박스 변경, 화면 JPEG와 좌표 클릭 결과를 재관찰했다. Geist의 실제 키보드 한글 입력도 확인했다. 격리 Host가 제공하는 설정 화면에서 **PC 조작 16/16**과 **PC 직접 실행** 저장을 Owner API로 확인했다. PC 검사 20개·100개 단언과 타입 검사를 통과했다. 독립 검토의 출력 파이프 정리 제한·종료 단축키 일관성·다른 Space 창 거부를 반영했다. 물리 클릭은 전달 성공만으로 앱 반영을 단정하지 않는다. 시험 창은 첫 클릭이 활성화만 한 경우가 있어, 명시적 창 포커스 뒤 새 화면에서 클릭하고 결과를 확인했다.

## 같은 웹 주소로 Tailnet에서 접속

Tailnet의 `ghost.a7garden.com` 전용 분할 DNS는 Mac Studio의 `ghost-web` 노드(`100.75.85.53`)를 가리킨다. 이 노드는 HTTPS 페이지 요청을 기존 `ts.net:8443` 입구로 리디렉션할 뿐이다. 소유자 판정은 기존 `tailscaleIdentity`가 맡는다. 공개 DNS, Cloudflare Access 정책 및 터널은 그대로 유지한다.

1. Mac Studio에서 `go`, `lego` 5, `cf`, `jq`를 준비한다. `cf auth login --no-browser --scopes account:read zone:read dns_records:edit`를 Safari에서 승인하고 `cf zones list --name a7garden.com`으로 운영 계정을 확인한다.
2. `scripts/tailnet-web/install.sh`를 실행한다. 인증서 상태·노드 상태·로그는 `~/Library/Application Support/Ghost Tailnet Web`(0700)에 둔다. 설치 및 갱신은 `_acme-challenge.ghost.a7garden.com`의 검증 TXT만 변경한다. `com.a7.ghost-tailnet-web-renew`가 매일 인증서를 확인하며, OAuth 승인이 만료되면 다시 승인한다.
3. `com.a7.ghost-tailnet-web.log`의 가입 URL을 Safari에서 승인한다. `ghost-web` 노드의 IPv4 주소로 DNS UDP/TCP 53과 HTTPS 443을 확인한 뒤, Tailscale 관리 콘솔 DNS에서 `ghost.a7garden.com`에만 **restricted nameserver**로 그 IPv4 주소를 추가한다. 기기의 **Use Tailscale DNS**가 켜져 있어야 한다.
4. Tailnet 기기에서 `https://ghost.a7garden.com/`이 `ts.net:8443`으로 이동하고 세션 없이 Ghost가 열리는지 확인한다. 공개 DNS 결과로 접속했을 때는 Cloudflare Access 로그인으로 이동해야 한다. 되돌리려면 restricted nameserver부터 제거하고 `com.a7.ghost-tailnet-web` 및 `com.a7.ghost-tailnet-web-renew`를 내린다.

## 도구 진단

`ghost tool-health --days 7`은 Host를 시작하지 않고 로컬 기록을 읽어 JSON으로 요약한다. 설치된 버전은 `~/.local/share/ghost/current/ghost tool-health --days 7`, 개발용은 `GHOST_ROOT="$dev_root" bun apps/ghost-host/src/main.ts tool-health`로 실행한다. 기본 7일, 1–90일. 기존 `doctor`와 달리 모델이나 플러그인을 시작하지 않는다. `doctor`는 여전히 격리 루트에서만 쓴다.

- `checks`: 기본 Ghost의 설정상 도구 허용 목록과 PC 실행 설정, 셸·grep·격리 실행 파일, 읽을 수 없는 프로젝트 루트 개수. 설정은 해당 대화나 일의 실제 실행 권한을 보장하지 않는다.
- `tools`: Host와 코딩 세션을 구분한다. 성공률은 기록된 도구 응답 중 오류가 아닌 비율이며, 명령 승인이나 백그라운드 작업 완료율이 아니다. `repeated`는 같은 대화·도구에서 앞선 호출과 같은 유형으로 연이어 실패한 횟수다. 성공하면 끊긴다. 오류 문구로 추정한 분류와 복구 안내는 실행 권한이나 재실행 근거가 아니다.
- `coverage`: Pi 최근 30,000개 항목, 기간 내 수정된 코딩 세션 최근 32개(각 마지막 4 MiB)를 검사한다. 상한 적용 여부와 건너뛴 기록을 함께 확인한다. `host: unreadable`은 집계 불가이며 종료 코드 1이다. 별도 통계 DB는 없고 원문·명령 인자·경로·대화 ID는 출력하지 않는다. 외부 도구 이름은 `extension`으로 묶는다.

## 확인

```sh
curl -fsS http://127.0.0.1:62062/api/health
```

실행 중 Host의 준비 상태는 인증된 `GET /api/state`로 확인한다. `ghost doctor`는 DB와 엔진을 열기 때문에 운영 루트에 쓰지 않는다. 필요하면 별도 임시 상태 루트에만 실행한다.

## 제공자 설정

웹·Mac UI에서 **설정 → 모델 → 제공자 → 제공자 추가**를 열고 OpenAI, Anthropic, Google Gemini, Z.AI Coding Plan, MiniMax 또는 OpenAI 호환 서버를 선택한다. 구현 변경은 위의 자동 운영 반영 절차로 설치한다.

- 기본 이름·ID·주소를 채워 준다. API 키를 저장하면 해당 공식 접점의 모델이 대화·Ghost 모델 선택기에 자동으로 나타난다. 제공자 설정에서 모델을 하나씩 켤 필요는 없다. **API 키 발급**은 각 제공자의 공식 키 관리 페이지를 연다.
- 모델은 [models.dev](https://models.dev/api.json)에서 자동 갱신한다. 기동 시와 매시간 확인하며, 마지막 성공 후 6시간이 지나면 다시 가져온다. 신규 호환 모델은 Ghost 코드 수정·재배포 없이 반영된다. Z.AI Coding Plan과 일반 API 목록은 구분한다. 목록은 계정의 실제 호출 권한을 보증하지 않는다. OpenAI 호환 서버·사용자 지정 주소는 모델 ID를 직접 등록한다.
- **고급 설정**에서 이름·내부 ID·API 형식·서버 주소를 바꾼다. 기존 ID는 고정이며, 같은 제공자를 추가하면 새 ID를 배정한다. API 형식을 바꿀 때는 새 API 키를 입력하거나 기존 인증 정보를 명시적으로 삭제한다.
- 기존 제공자를 저장할 때 API 키를 비워 두면 저장된 인증을 유지한다. 직접 추가한 모델과 기존 모델 지정은 보존하며, 알려진 ID의 이미지 입력·추론·컨텍스트·출력 한도는 최신 카탈로그를 따른다. 직접 추가한 ID는 제공자 설정에서 삭제할 수 있다.
- 저장 후 **기본 모델** 또는 Ghost의 모델을 선택한다. 인증 상태 표시는 키/OAuth의 저장 여부이며 실제 모델 호출 성공을 뜻하지 않는다.
- 네트워크·카탈로그 오류가 나면 마지막 성공 목록을 계속 사용하고, 캐시가 없으면 설치된 SDK 목록을 사용한다. `models.json`은 공개 API 메타데이터, `codex-models.json`은 해시된 계정 식별자에 묶인 구독 모델 메타데이터다. 토큰과 원격 지시문은 캐시에 저장하지 않는다.
- 추론 방식도 카탈로그 선언을 따른다. 추론을 끌 수 없는 모델에서 `끔`을 선택하면 저장된 설정은 유지하되 실제 요청은 지원되는 최저 추론 수준으로 보낸다. MiniMax의 adaptive thinking도 모델 이름별 코드 없이 처리한다.

설정 흐름은 [OpenCode의 제공자 선택·인증·모델 선택](https://github.com/anomalyco/opencode/blob/21bf6b493b76efcf3769ade999f05163760d61af/packages/app/src/settings/providers/providers.tsx)과 [Cherry Studio의 기본 주소·모델 목록](https://docs.cherryai.com.cn/docs/en-us/pre-basic/providers/openrouter.md)을 참고했다. 외부 앱의 코드나 시각 자산은 복사하지 않았다.

## OpenAI OAuth

**설정 → 모델 → 제공자 추가 → OpenAI**에서 **ChatGPT 구독 → ChatGPT로 로그인**을 누른다. 서버 주소는 비워 둔다. 표시된 코드를 **인증 페이지 열기**에서 입력하고 승인한다. 계정에서 기기 코드 로그인을 허용해야 한다. 로그인 뒤에는 해당 계정의 Codex 모델 목록을 자동 조회한다.

Mac 앱의 **인증 페이지 열기**·**API 키 발급**과 대화의 웹 링크는 기본 브라우저로 연다. 웹뷰의 Host 전용 이동 제한은 유지하며, 네이티브 명령은 HTTP(S) 주소만 허용한다. 열기에 실패하면 링크 옆에 오류를 표시하고 다시 누를 수 있다. 일반 웹 브라우저의 링크 동작은 바꾸지 않는다.

로그인 완료 후 기본 모델 또는 Ghost의 모델로 해당 제공자를 선택한다. ChatGPT OAuth는 Codex 경로를 사용하며 일반 OpenAI API 키와 별개다. 지원 모델·구독·조직 정책은 해당 계정의 허용 범위를 따른다.

인증 정보는 Host의 `secrets/<provider>.json`에만 저장한다(0600). 만료 전 자동 갱신하며 새로고침 토큰도 원자적으로 교체한다. 로그인 취소는 기존 인증 정보를 유지한다. 로그아웃은 제공자 설정의 **고급 설정 → 저장된 인증 정보 삭제**를 선택한 뒤 저장한다. API 키로 전환하려면 인증 방법을 **API 키**로 바꾸고 새 키를 입력해 저장한다. Host를 재시작하면 미완료 로그인만 다시 시작해야 한다.

## Claude OAuth

**설정 → 모델 → 제공자 추가 → Anthropic**에서 **Claude 구독 → Claude로 로그인**을 누른다. 서버 주소는 비워 둔다. **인증 페이지 열기**에서 claude.ai 인증을 마치면 이 Mac의 콜백(`localhost:53692`)이 자동으로 완료 처리한다. 브라우저가 다른 기기에서 열렸으면 Anthropic이 보여 주는 코드(또는 마지막 주소)를 대화상자에 붙여넣어 계속한다.

로그인 완료 후 Claude 구독 범위 안에서 모델을 선택한다. 저장 토큰은 pi-ai가 만료 전 자동 갱신하며, 요청은 `anthropic-messages` API에 Bearer 인증과 OAuth 베타 헤더로 나간다. 구독 로그인은 약 30일마다 재로그인이 필요하고, 갱신 토큰이 만료되면 로그인부터 다시 한다. 서버 주소를 직접 설정한 Anthropic 제공자는 API 키만 받는다. 인증 정보 저장·갱신·삭제와 API 키 전환 절차는 OpenAI OAuth와 같다.

## Z.AI · Kimi · OpenRouter · xAI 로그인

같은 절차로 제공자를 추가하고 **구독** 인증 방법을 고른 뒤 로그인한다. 서버 주소는 비워 둔다.

- **Z.AI**: 브라우저에서 chat.z.ai 로그인을 마치면 표시되는 코드나 마지막 주소를 대화상자에 붙여넣는다. Host가 ZCode 데스크톱 로그인과 같은 방식으로 business API를 호출해 `Ghost` 이름의 영구 API 키를 발급해 저장한다. 키는 일반 API 키와 같은 방식으로 쓰이며 갱신이 필요 없다. Z.AI 계정의 API 키 목록에서 언제든 확인·삭제할 수 있다.
- **Kimi For Coding**: 기기 코드 로그인. 표시된 코드를 kimi.com의 인증 페이지에서 입력하면 완료된다. 토큰은 만료 전 자동 갱신된다.
- **OpenRouter**: 브라우저에서 openrouter.ai 로그인을 마치면 이 Mac의 콜백이 자동 완료하고, 다른 기기에서는 코드를 붙여넣는다. 발급된 키로 모든 OpenRouter 모델을 쓴다.
- **xAI**: 기기 코드 로그인(SuperGrok·X Premium). 표시된 코드를 accounts.x.ai의 인증 페이지에서 입력하면 완료된다. 토큰은 만료 전 자동 갱신된다.
- **GitHub Copilot**: 기기 코드 로그인(github.com 계정). 표시된 코드를 github.com/login/device에서 입력하면 완료된다. 로그인한 계정의 Copilot 구독이 제공하는 모델만 자동으로 켜지고 나머지는 목록에서 제외된다. Claude 모델은 `anthropic-messages`, Gemini는 `openai-completions`, GPT는 `openai-responses`로 요청한다. GitHub Enterprise 도메인은 아직 지원하지 않는다.

인증 정보 저장·갱신·삭제와 API 키 전환 절차는 OpenAI OAuth와 같다. 서버 주소를 직접 설정한 제공자는 API 키만 받는다.

## 자동 활동과 PC 실행

1. **설정 → 연결 계정**에서 GitHub/Gitea 토큰 또는 IMAP/SMTP 앱 암호를 저장하고 연결을 확인한다. 값은 다시 표시하지 않는다. SMTP는 implicit TLS 또는 STARTTLS를 요구하며 연결 검사는 메일을 보내지 않는다. 운영 메일·PR을 시험 대상으로 자동 선택하지 않는다.
2. **설정 → 자동 활동**에서 예약/PR/메일 원본, 조건, 지시·완료 기준, 도구, 실행 환경, 시간·일일·동시 한도와 알림을 설정한다. PR 댓글·메일 회신은 금지/승인/허용 중 고른다. 이는 원본에 묶인 답글 정책이며 일반 브라우저·PC 명령을 격리하지 않는다.
3. PC를 쓰려면 **Ghost 설정 → PC 직접 실행**을 별도로 허용하고 맡긴 일/활동에서 PC와 절대 cwd를 고른다. cwd 밖 파일·네트워크·자격에도 OS 권한으로 접근할 수 있다. 기존 Ghost는 자동 허용되지 않는다. 컨테이너 선택은 드라이버가 없어도 PC로 대체하지 않으며, 셸 없이 격리 파일/API 작업만 가능하다.
4. 시험 실행 뒤 기록·보류 사유·오류·한도를 확인한다. 읽기 전용 시험은 운영 커서를 진행하거나 원본에 답글을 보내지 않는다. 일시 중지는 새 실행만 막고, 실행도 중지하는 선택과 **모두 중지**는 하위 맡긴 일과 프로세스까지 취소한다.
5. 계정 주소·자격 교체는 기존 실행 권한을 끊는다. 새 자격 입력 또는 저장 자격 제거를 명시하고 연결을 다시 확인한다. 이름만 바꾸면 커서와 자격은 보존한다. 결과가 불명확한 전송은 다시 누르지 말고 효과를 대사한다.

원장 마이그레이션 7은 운영 마이그레이션 6의 질문·수정 이력을 유지하고 PC 권한·Work 실행 범위·`connections`·`activities`·`activity_runs`를 추가한다. 스키마 6 Host로 링크만 되돌리면 원장을 거절한다. 스키마 6 백업과 이전 릴리스는 보존하며 데이터 복원은 별도 소유자 승인이 필요하다.


## 원장 스키마 5와 요청 재시도

동기 API 명령은 원장 변경·이벤트·성공 기록을 한 트랜잭션으로 저장한다. 비동기 명령은 I/O 전에 요청 ID·주체·명령 해시를 `pending`으로 보존하고, 기존 Pi 제출 ID나 효과 기록으로 재시도를 처리한다. 명령 본문과 자격은 요청 기록에 저장하지 않는다. 외부 결과가 불명확하면 소유자 확인을 요구하며, 확인했다는 사실만으로 API 성공 응답을 만들어 내지 않는다.

마이그레이션 5는 `requests.state`를 추가한다. 기존 성공 기록은 `done`이 되고, 미완료 요청은 30일 정리 대상에서 제외된다. 스키마 4 Host는 업그레이드된 원장을 거절한다. 배포 전 백업과 이전 릴리스를 보존하되, 업그레이드 뒤 이전 실행 파일로 링크만 되돌리지 않는다. 데이터·자격 복원은 별도 소유자 승인이 필요하다.

## 백업

`ghost backup <빈 디렉터리>`는 `ledger.db`, `pi.db`와 존재하는 `memory.db`에 SQLite writer 잠금을 확보한 뒤 `VACUUM INTO`로 복사한다. DB 복사가 끝나면 잠금을 풀고 무결성·해시를 검증한 뒤 `ghost-backup/2` manifest를 마지막에 쓴다. Host를 재시작하지 않지만 복사 중 쓰기와 이를 기다리는 API는 지연될 수 있다. 복사가 Host의 5초 busy timeout을 넘으면 쓰기가 `SQLITE_BUSY`로 실패할 수도 있으므로 배포 백업은 유휴 상태에서 수행한다. 잠금을 확보하지 못하거나 복사가 실패하면 완료 manifest를 만들지 않는다.

[백업 구현](../apps/ghost-host/src/backup.ts)은 코딩 세션 기록과 첨부를 파일 단위로 복사하지만 `worktree-*` 체크아웃은 복사하지 않는다. 외부 프로젝트 파일이나 미커밋 변경의 백업이 아니다.

`ghost backup`은 금고가 있으면 `vault/vault.db`의 일관된 사본·무결성·해시와 `vault/key`(0600)도 manifest에 담는다. 금고는 원장과 공유 트랜잭션을 쓰지 않는다. `artifacts/`, `skills/`, `secrets/` 전체, `config.json`과 앱 console 설정은 권한 유지로 별도 보관한다. 브라우저 로그인 상태는 이 DB 백업에 포함되지 않는 소모성 상태다. `lock.db`는 복구 입력이 아니며 같은 루트의 두 번째 Host·`doctor`·`import`는 거절된다. 운영 점검은 Owner API를 쓴다.

## 개발 Host

[임시 루트와 포트로 실행](../README.md#개발) · [예제 상태로 실행하고 종료](../apps/ghost-ui/README.md#예제-데이터로-실행)

## 이전 Host에서 옮기기

Bun Host는 이전 Rust Host의 상태 루트를 읽지 않는다. 옮길 때는 다음 순서를 따른다. 실제 운영 전환은 소유자 승인 후 별도로 진행한다.

1. 이전 Host(`com.a7.ghost`)에 실행 중인 업무가 없는지 확인하고 멈춘다.
2. 이전 상태 루트 전체를 보관 위치로 복사한다.
3. 새 상태 루트를 만들고 `ghost import --from <이전 루트> --root <새 루트> --artifacts ~/.local/state/ghost/w/e --artifacts ~/.local/state/ghost/w/o --artifacts ~/.local/state/ghost/w/p --artifacts ~/.local/state/ghost/w/r`를 실행한다. `--artifacts`는 이전 작업자 저널의 산출물 위치다. 이전 루트와 저널은 읽기만 한다. 출력의 `skipped`가 옮기지 않은 항목과 이유다. 가져온 맡긴 일은 이미 보고된 기록으로 들어가 다시 알리지 않는다.
4. 새 루트로 `ghost serve`를 띄우고 Ghost·대화·맡긴 일이 보이는지 확인한다.
5. iPhone은 다시 페어링한다(이전 기기 토큰은 옮기지 않는다).
6. LaunchAgent를 새 실행 파일과 새 루트로 바꾼다. 되돌릴 때는 이전 실행 파일과 이전 루트로 LaunchAgent를 복구한다.
