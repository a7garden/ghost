# Ghost 로컬 운영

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
3. 깨끗한 작업 트리에서 `bun scripts/release.ts --publish`. 검사(Host·계약 타입, Host·UI 테스트, 셸 `cargo test`)를 통과해야 빌드한다. Developer ID로 Host 번들 `Ghost Host.app`(`dev.projectoxi.ghost.host`, 릴리스의 `ghost`는 이 번들을 실행하는 셸 shim)과 `Ghost.app`에 서명하고, iPhone 앱은 유료 팀 개발 프로필로 서명한 `Ghost.ipa`로 만든다(등록된 기기만 설치). 내보낸 IPA의 서명과 내장 프로필 양쪽에 `aps-environment=development`가 있어야 하며, 없으면 릴리스를 중단한다. `~/.tauri/ghost.key`로 셸 번들과 `ghost-release.json`에 서명해 `v<version>` 태그와 Release를 올린다. 키를 잃으면 설치된 Host와 앱이 더는 업데이트를 받지 못한다.
4. 설치는 Ghost 앱의 설정 › 업데이트 「설치」 또는 Owner API(`host.json`의 토큰)로 `POST /api/update/check` 뒤 `POST /api/update/install {"version"}`. Host가 받은 묶음의 해시·파일·`ghost version`을 확인해 `releases/<version>-<commit>`에 두고, 진행 중 대화·실행이 없을 때 `backups/pre-<version>-<commit>-<ms>/`에 백업한 뒤 `current`를 원자 교체하고 정상 종료한다. launchd가 새 릴리스를 띄운다. 유휴가 오지 않으면 `waiting`에 머문다. 끊지 말고 차단 사유로 보고하고, 필요하면 `POST /api/update/cancel`.
5. `GET /api/update`의 `lastResult`가 `installed`인지, health 버전·준비 상태·기존 Ghost·대화·맡긴 일 보존을 Owner API로 확인한다. 운영 루트에는 `ghost doctor`를 실행하지 않는다. **설치된 Ghost 앱**에서 바뀐 화면을 실제로 연다. 셸 버전을 올린 릴리스는 같은 화면의 「앱 업데이트」로 앱을 바꾸고 다시 연 뒤 확인한다. iPhone 빌드를 올린 릴리스는 iPhone 앱의 「앱 업데이트」(이전 셸이면 Mac 설정 › 업데이트 › iPhone 앱의 QR 코드)로 설치하고, 설치 확인은 iPhone에서 소유자가 누른다.
6. 새 Host가 세 번 연속 뜨지 못하면 launcher가 저장 형식 지문이 같은 경우에만 이전 릴리스로 되돌리고 `rolled_back`을 남긴다. 지문이 다르면 `failed`로 남기고 되돌리지 않는다. 데이터 복원·파괴적 마이그레이션·secrets 복원은 별도 승인이 필요하다. 수동으로 되돌릴 때는 `current`를 이전 릴리스로 바꾸고 `launchctl kickstart -k gui/$(id -u)/com.a7.ghost`. 버전·백업·검증 결과를 이 문서에 기록한다.

브랜치 푸시가 실패해도 Release를 올릴 수 있으면 운영 반영은 진행한다. 푸시 실패를 숨기거나 완료로 간주하지 않고 미전송 커밋과 원격 차단 사유를 따로 보고한다. GitHub에 Release를 올릴 수 없으면 `dist/release/<version>/`에 검증한 묶음을 보존하고 차단 사유를 보고한다.

설치 전에는 운영 프로세스 경로·리스너·상태 루트를 확인한다. 운영 루트에 두 번째 Host를 띄우거나 진행 중인 대화와 실행을 끊지 않는다. 설치된 앱 창에 현재 Space에서 접근할 수 없다면 강제로 앞으로 가져오지 않는다. 안전하게 설치한 뒤 Owner API와 제공된 UI까지 확인하고, 네이티브 앱 조작을 확인하지 못했다고 따로 보고한다.

### 단일 Ghost 전환 확인

[전환 규칙](architecture.md#single-ghost-cutover)에 따라 기본 Ghost·대화 ID와 기존 기록 개수, 현재 권한이 유지되는지 확인한다. 이전 실행자는 읽기 전용이고 그 자동 활동과 예약은 멈춘다. 다시 필요하면 원래 대상과 범위를 확인해 새 활동을 승인하거나 새 일을 맡긴다. 이전 연결·금고·PC 권한을 합치지 않는다. 결과를 알 수 없는 외부 효과는 확인할 일에서 실제 결과만 대사한다. 처음 여는 앱은 대화창을 표시해야 한다. 저장 형식이 바뀌므로 문제가 있다고 구 버전을 같은 루트에 임의로 실행하지 않는다.

### 브라우저·메일·문자 연결

- 대화의 **브라우저 화면**은 Mac·iPhone에서 같은 세션을 표시한다. Obscura 화면에서 처음 조작하면 안전한 Chrome으로 전환하고 그 첫 입력은 재생하지 않는다. 새 화면에서 다시 선택한다. `browser_handoff`는 전환 후 질문을 띄운다. **Mac 창으로 열기**는 실제 Chrome 창이며, CAPTCHA·패스키는 소유자가 처리한다. Obscura에서 쿠키·URL·화면 크기만 옮기고 DOM·localStorage는 옮기지 않는다.
- **메일 → 메일 계정 연결**에서 공용 연결 설정을 연다. Gmail·iCloud·Naver·Daum 프리셋이나 직접 IMAP/SMTP, 등록한 Outlook OAuth2를 지원한다. IMAP은 TLS, SMTP는 465 암시적 TLS 또는 587 STARTTLS다. Gmail·iCloud는 제공자 앱 비밀번호가 필요하다. 기존 Google OAuth 연결은 계정 식별·Drive용이지 Gmail 메일 권한이 아니다. 주 계정 비밀번호나 임의 OAuth 클라이언트로 우회하지 않는다.
- 메일 쓰기·답장·전달은 소유자가 앱에서 직접 보낸다. Ghost의 메일 도구는 별도 허용이며, `mail_send`는 수신인·제목·본문 전체 승인 뒤 전송한다. 전송 결과가 불명확하면 같은 요청의 상태만 확인하고 새 요청으로 재발송하지 않는다. 전송 뒤 목록을 다시 읽으며, **메일 새로고침**으로 이후 도착한 메일을 확인할 수 있다.
- **메일** 화면은 계정이 둘 이상이면 **전체 계정**(모든 받은편지함을 날짜순으로 합침)으로 열린다. 한 번 고른 계정 또는 전체 계정은 기억한다. 목록은 90초마다와 화면으로 돌아올 때 조용히 새 메일을 읽어 맨 위에 더하며, 검색 중에는 갱신하지 않는다. 새로 쓰는 메일과 전달은 보내는 계정을 고르고, 답장은 받은 계정에서만 보낸다.
- `host_message_codes`는 Mac 도구 허용에 더해 실행 중인 Host의 **전체 디스크 접근 권한**이 필요하다. iPhone의 SMS를 받으려면 같은 Apple 계정의 Mac으로 **문자 메시지 전달**을 켠다. Messages DB는 읽기 전용이며, 권한을 우회하거나 DB/WAL을 따로 복사해 읽지 않는다.
- 카드·이름·전화·주소·상세주소·우편번호는 **금고**에 저장한다. 카드 채우기는 사이트·금액·끝 네 자리·입력 항목을 묶어서 승인하고, 구매 버튼은 별도로 승인한다. 새 연락처 필드 보존을 위해 저장 지문에 `/browser-vault-2`를 넣으므로 이전 지문으로의 자동 롤백은 하지 않는다.
- 자동 로그인 저장은 페이지의 필드 표기만 믿지 않는다. 카드 번호처럼 보이는 12–19자리 값은 로그인 정보로 저장하지 않고, 3–8자리 숫자형 비밀번호는 CVC·인증번호와 구분할 수 없어 제외한다. 실제 숫자 ID·PIN은 **금고**의 보안 양식에 직접 저장한다. 카드 입력 뒤에는 모델 스크린샷 차단과 숫자 형식 변경 마스킹을 유지한다.
- Host의 비공개 Chrome 관찰 연결이 끊기면 실패한 입력을 자동 재전송하지 않는다. 다음 새 조작에서 복구한다. 실제 Mac 창의 관찰 손실이나 안전하지 않은 관찰 문서는 기존 브라우저 종료를 확인한 뒤 세션 전용 새 저장 키·빈 화면으로 전환하므로 재로그인이 필요할 수 있다. 이전 저장 파일은 삭제하지 않는다. 전화의 화면 스트림 재접속과는 다른 보호 절차이며, 화면 크기 변경·백그라운드 캡처만으로 실제 창을 종료하지 않는다.

Obscura를 켤 때는 운영 설정의 기존 `browser` 항목에
`"obscura": {"executable": "~/.local/share/ghost/current/obscura", "loginOrigins": []}`를
추가한다. `loginOrigins`에는 검증한 로그인 주소의 정확한 HTTPS origin만 넣는다.
운영 전에는 설치 사본의 절대 경로를 `GHOST_TEST_OBSCURA`와
`GHOST_TEST_AGENT_BROWSER`에 넣어 `bun test apps/ghost-host/test/browser.test.ts`를 실행한다.

PC 조작은 릴리스의 `Ghost Control.app`·`agent-desktop` 1.2.0·Geist 1.4.1을 자동 감지한다. 끄려면 `config.json`에 `"desktop": null`을 넣는다. 개발 사본은 `"desktop": {"control": "/절대경로/Ghost Control.app", "agentDesktop": "/절대경로/agent-desktop", "geist": "/절대경로/geist"}`로 지정한다. `stage-desktop.sh`는 Geist 저장소의 고정 커밋 `baffff2`만 빌드하며 미커밋 편집은 포함하지 않는다(`GEIST_REPO`로 저장소 위치 지정).

처음에는 설치된 `Ghost Control.app/Contents/MacOS/ghost-control permissions --request`를 실행하고 시스템 설정에서 **Ghost Control**의 손쉬운 사용과 화면 기록을 승인한다. 앱은 권한 확인 전에 LaunchServices에 등록된다. 등록이 없으면 macOS가 승인을 저장하고도 설정 목록에서 숨기는 `kLSApplicationNotFoundErr`가 발생한다. 같은 번들 ID·Developer ID로 다시 빌드한 사본과 별도 launchd 작업에서 두 권한이 유지되는 것을 확인했다. 테스트용 ad-hoc 빌드는 별도 번들 ID를 써서 운영 권한을 덮어쓰지 않는다.

Ghost 설정에서 **PC 조작** 도구와 **PC 직접 실행**을 함께 허용해야 한다. 화면과 입력은 실제 로그인한 사용자의 앱에 적용된다. 구조 읽기·일반 입력은 agent-desktop의 접근성 조작, 캔버스·좌표 입력은 Geist의 물리 조작이다. `desktop_pointer`·`desktop_keys`는 기본으로 백그라운드 입력을 보낸다(대상 앱을 활성화하지 않고 소유자의 포인터를 움직이지 않으며 전달은 검증되지 않는다). 앱이 백그라운드 입력을 무시할 때만 `headed: true`로 전경 입력을 요청할 수 있고, 백그라운드 실패를 전경으로 자동 전환하지는 않는다. `desktop_press`는 앱 대상 키 입력이며 의미 기반 전달을 보장하지 않는다. 다른 Space의 창을 강제로 앞으로 가져오지 않는다. 전경 물리 입력만 사용자의 포인터·키보드를 공유한다. 비밀번호·카드 입력은 브라우저 금고 경로를 쓴다.

Geist worker의 IPC는 실행 파일 identity를 기준으로 나뉘므로 Host마다 `<root>/desktop/runtime/geist-*`에 전용 실행 파일을 APFS clone으로 만든다. 정상 종료가 확인되면 해당 사본을 제거한다. 강제 종료나 정리 실패 뒤에는 복구를 위해 보존하고, 다음 헬퍼는 새 사본을 쓴다.

PC 통합 검증(2026-11-10): 전용 임시 창에서 Host 도구 → 효과 원장 → 서명 헬퍼 → agent-desktop/Geist 경로로 한글 값 채우기, 체크박스 변경, 화면 JPEG와 좌표 클릭 결과를 재관찰했다. Geist의 실제 키보드 한글 입력도 확인했다. 격리 Host가 제공하는 설정 화면에서 **PC 조작 16/16**과 **PC 직접 실행** 저장을 Owner API로 확인했다. PC 검사 20개·100개 단언과 타입 검사를 통과했다. 독립 검토의 출력 파이프 정리 제한·종료 단축키 일관성·다른 Space 창 거부를 반영했다. 물리 클릭은 전달 성공만으로 앱 반영을 단정하지 않는다. 시험 창은 첫 클릭이 활성화만 한 경우가 있어, 명시적 창 포커스 뒤 새 화면에서 클릭하고 결과를 확인했다.


## 현재 설치 (2026-11-17)

| 항목 | 값 |
| --- | --- |
| LaunchAgent | `com.a7.ghost`(`ghost service install`이 씀) → `~/.local/share/ghost/bin/ghost-launch`(업데이트 롤백 가드, `GHOST_SERVICE=launchd`) → `~/.local/share/ghost/current/ghost serve`. infra `scripts/ghost-run.sh`는 더 쓰지 않는다 |
| 실행 파일 | `~/.local/bin/ghost` → `~/.local/share/ghost/current/ghost`(셸 shim) → `Ghost Host.app/Contents/MacOS/ghost`, `current` → `releases/2.11.0-7800802`(GitHub Release `v2.11.0`, Developer ID 서명, 패치한 `agent-browser` 0.41.2·Obscura 0.2.6·Ghost Control 포함, iPhone `Ghost.ipa` 빌드 11 동봉). 업데이트 토큰 `secrets/update-github.json`, 상태 `update/` |
| 상태 루트 | `~/Library/Application Support/Ghost` (`config.json`: 포트 62062, `publicOrigin` `https://macstudio.tail1d0d8d.ts.net:8443`, `cloudflareAccess`(웹 origin, 아래), Apple container 샌드박스, `reach`(`~/.local/bin/agent-reach`), `browser`(`~/.local/share/ghost/current/agent-browser`, Obscura), `skills.roots` `~/.agents/skills`, `mac.roots` `~/Workspace/Projects` + `mac.watch`(Mac 관리 Ghost, 5분)). 기억 `memory.db`(Host 내장), 금고 `vault/`(0700, key 0600), 브라우저 상태 `browser/` |
| 기기 origin | `tailscale serve`의 `:8443` → `127.0.0.1:62062` |
| 공개 웹 경로 | `https://ghost.a7garden.com` → Cloudflare Access 앱 `Ghost`(팀 `dawn-hat-3ab7.cloudflareaccess.com`, 정책 `Ghost owner`, IdP `One-time PIN`) → 터널 `ghost`(`765d8841-…`) → `127.0.0.1:62062`. 커넥터 `~/Library/LaunchAgents/com.a7.ghost-cloudflare.plist`, 토큰·로그 `~/Library/Application Support/ghost-cloudflare/`(0700, 토큰 0600). 끄려면 `launchctl bootout gui/$UID/com.a7.ghost-cloudflare` |
| 기기·웹 로그인 없는 입구 | `config.json`의 `tailscaleIdentity`(`origin` `https://macstudio.tail1d0d8d.ts.net:8443`, `logins` `a7garden@github`, Host 2.30.1부터). `ts.net` 주소를 직접 열거나 분할 DNS를 쓰는 Tailnet에서 `ghost.a7garden.com`을 열면 허용된 계정은 코드 입력 없이 들어온다. 2.30.0 이하로 되돌릴 때는 `config.json`에서 `tailscaleIdentity`를 먼저 지운다. |
| 공개 경로의 `/go` | 기존 자동 입구. Cloudflare Access 앱 `Ghost go`(경로 `ghost.a7garden.com/go`, 정책 Bypass)만 로그인 없이 열리고, Host가 데이터 없는 정적 페이지를 내준다. `ts.net`의 `/api/health`가 3초 안에 응답하면 그쪽으로, 아니면 공개 주소의 Access 로그인으로 이동한다. |
| Mac 앱 | `~/Applications/Ghost.app` 0.2.4(Developer ID 서명, 공증 없음, Host를 거친 자체 업데이트), `console.json`은 `root`만 읽는다(남은 `host_mode` 키는 무시). 데스크톱 아바타 상태·위치는 `~/.config/ghost/companion.json` |
| 중지됨 | `com.a7.ghost-gateway`(disabled), 구형 worker LaunchAgent, `dev.garden.macfra.agent`(2026-11-08 Ghost `Mac 관리`로 이전, disabled) |
| 백업 | infra restic이 `ghost backup`(ghost-backup/2)으로 스냅숏을 만든다 |

Ghost별 모델·대체 모델·스킬·도구는 아래 "Ghost 팀 상시 작업 설정"을 따른다. 기본 모델은 MiniMax `MiniMax-M3.1-Flash`이다. 기억은 2.7.0부터 Host 내장이며, Oxibrain `pc-infra`의 Ghost 기록은 각 Ghost의 `/team/<ghostId>/oxibrain.md`로 옮겼다.

### 같은 웹 주소로 Tailnet에서 접속

Tailnet의 `ghost.a7garden.com` 전용 분할 DNS는 Mac Studio의 `ghost-web` 노드(`100.75.85.53`)를 가리킨다. 이 노드는 HTTPS 페이지 요청을 기존 `ts.net:8443` 입구로 리디렉션할 뿐이다. 소유자 판정은 기존 `tailscaleIdentity`가 맡는다. 공개 DNS, Cloudflare Access 정책 및 터널은 그대로 유지한다.

1. Mac Studio에서 `go`, `lego` 5, `cf`, `jq`를 준비한다. `cf auth login --no-browser --scopes account:read zone:read dns_records:edit`를 Safari에서 승인하고 `cf zones list --name a7garden.com`으로 운영 계정을 확인한다.
2. `scripts/tailnet-web/install.sh`를 실행한다. 인증서 상태·노드 상태·로그는 `~/Library/Application Support/Ghost Tailnet Web`(0700)에 둔다. 설치 및 갱신은 `_acme-challenge.ghost.a7garden.com`의 검증 TXT만 변경한다. `com.a7.ghost-tailnet-web-renew`가 매일 인증서를 확인하며, OAuth 승인이 만료되면 다시 승인한다.
3. `com.a7.ghost-tailnet-web.log`의 가입 URL을 Safari에서 승인한다. `ghost-web` 노드의 IPv4 주소로 DNS UDP/TCP 53과 HTTPS 443을 확인한 뒤, Tailscale 관리 콘솔 DNS에서 `ghost.a7garden.com`에만 **restricted nameserver**로 그 IPv4 주소를 추가한다. 기기의 **Use Tailscale DNS**가 켜져 있어야 한다.
4. Tailnet 기기에서 `https://ghost.a7garden.com/`이 `ts.net:8443`으로 이동하고 세션 없이 Ghost가 열리는지 확인한다. 공개 DNS 결과로 접속했을 때는 Cloudflare Access 로그인으로 이동해야 한다. 되돌리려면 restricted nameserver부터 제거하고 `com.a7.ghost-tailnet-web` 및 `com.a7.ghost-tailnet-web-renew`를 내린다.

### 단일 Ghost 전환, 3.2.49 — 2026-12-12

- [v3.2.49](https://github.com/a7garden/ghost/releases/tag/v3.2.49)(`b4b7c7c`, 구현 `feb4b9ce`+`15f66fa1`). 앱을 열면 Ghost 대화창을 바로 연다. Ghost 추가·패키지·담당자 선택과 메인 검토 대리를 없앴다. 하위 작업과 검토는 새 세션에서 실행하고, 검토 세션은 증거 지문에서 파생된 별도 대화 ID로 열린다. 이전 실행자의 대화는 읽기 전용 기록이고 그 예약·자동 활동은 멈춘다. 저장 형식에 `single-ghost-1`을 더했다(스키마 16, 자동 롤백 없음).
- 타입·UI 단위 461건·격리 Host 브라우저(대화 진입·맡기기·재접속) 통과. Host 전체 1630 통과·2 실패는 변경 전 `main`과 같은 PTY 케이스. 실제 데이터 사본(자격 제외) 리허설에서 전환 전후 집계 일치와 재시작 무결을 확인하고 사본·프로세스를 정리했다.
- 운영 `3.2.48-349ec50` → `3.2.49-b4b7c7c`, `lastResult=installed`, 백업 `pre-3.2.49-b4b7c7c-1797032347816`. 묶음 SHA-256·서명·셸 공증 티켓·Gatekeeper를 검증했다. 62062 단일 리스너, runtime ready. 기존 Ghost 32(기본 1 활성·31 은퇴), 대화 754·맡긴 일 385·대기 결정 24·대기 효과 4 보존. 기본 Ghost ID `66eb43f1` 유지, 이름 메인→Ghost, 도구에서 `ghost_list` 제거, 페르소나·PC 직접 실행 허용은 그대로. 설치된 Mac 앱(0.2.6)에서 대화창을 실제로 열어 확인했고 셸 버전은 변경 없음. iPhone 실기기는 확인하지 않았다.
- `config.json`의 `mac.watch`는 은퇴한 `Mac 관리`를 가리킨다. 감시는 계속 샘플링하지만 전달 대상이 없어 알림이 쌓이지 않는다. 끄려면 `mac.watch`를 지운다(소유자 설정).

### Ghost 설정과 기억 검색, 3.2.48 — 2026-12-08

- [v3.2.48](https://github.com/a7garden/ghost/releases/tag/v3.2.48)(`349ec50`, 구현 `d1744245`). Ghost 개요에는 페르소나와 작동 방식을 남기고 모델·도구와 스킬·기억·참고 자료를 각각 연다. 도구는 범위를 고른 뒤 개별 권한을 변경한다. 기억은 제목과 본문을 검색하고 여섯 개씩 보며, 파일을 연 뒤 편집·삭제·버전을 확인한다. 기존 권한·기억 데이터와 승인 절차는 바꾸지 않았다. 음성은 「일반」에서 연다.
- UI 단위 469건, 격리 Host의 데스크톱·휴대전화 폭에서 설정 동작 12건과 설정 브라우저 회귀 49건 통과(넓은 검색 레일 검사 1건 의도 생략). [릴리스 CI](https://github.com/a7garden/ghost/actions/runs/48064754646) Host 1629·UI 469·Mac 셸 35 통과. 배포 파일 SHA-256, 업데이터 서명, Developer ID, Mac 앱 공증 티켓·Gatekeeper를 확인했다.
- 운영 `3.2.47-74c4869` → `3.2.48-349ec50`, 백업 `pre-3.2.48-349ec50-1796736083532`. `lastResult`는 이전 릴리스를 가리켰으나 `current`, 새 프로세스·62062 단일 리스너, health 버전과 runtime ready로 설치를 확인했다. 기존 Ghost 32·대화 750·맡긴 일 204·프로젝트 13·기기 1의 ID가 유지됐다. 설치된 Mac 앱에서 Ghost 개요 → 기억 검색 및 도구와 스킬 → 개요를 열고, 운영 권한이나 기억은 변경하지 않았다. Mac 셸(0.2.6)은 유지했고 iPhone 실기기는 확인하지 않았다.

### 빈 대화에서 첫 문장 쓰기, 3.2.47 — 2026-12-08

- [v3.2.47](https://github.com/a7garden/ghost/releases/tag/v3.2.47)(`74c4869`, 구현 `42e2f1c1`). 첫 Ghost·코딩 대화에서 얼굴 또는 코드 표식과 두 문장 예시를 입력창 위에 둔다. 예시는 입력창만 채우고 작성 중인 초안은 덮지 않는다. 휴대전화에서 키보드가 올라오면 도입부를 숨긴다.
- 격리 Host의 데스크톱·휴대전화 폭과 두 테마에서 빈 화면을 확인했다. 예시 선택, 실제 전송 전 분리, 초안 보존, 키보드, 터미널과 분할 패널 회귀 통과. 시각 비교 52건 통과, 팀·금고의 4건은 이전 버전 실제 캡처와 동일했다. [릴리스 CI](https://github.com/a7garden/ghost/actions/runs/48058387321) Host 1629 통과·47 생략, UI 468·Mac 셸 35 통과.
- 운영 `3.2.46-d79b012` → `3.2.47-74c4869`, `lastResult=installed`, 백업 `pre-3.2.47-74c4869-1796733730011`. 첫 설치 요청은 실행 검증에서 실패했다. 같은 서명 묶음의 압축 해제와 격리 버전 검사를 확인한 뒤 설치를 한 번 다시 요청했다. SHA-256·업데이터 서명·Developer ID·Mac 공증 티켓·Gatekeeper, 단일 리스너·runtime ready·기존 Ghost·대화·프로젝트·맡긴 일·코딩 세션 ID 보존을 확인했다. 설치된 Mac 앱에서 빈 코딩 대화의 두 예시를 열어 보고 홈으로 돌아왔다. 운영 메시지는 전송하지 않았다.

### 프로젝트 없이 코딩, 3.2.46 — 2026-12-08

- [v3.2.46](https://github.com/a7garden/ghost/releases/tag/v3.2.46)(`d79b012`, 구현 `92cc8b13`). 최상위 「코딩」 대신 프로젝트 목록 상단의 「프로젝트 없이 코딩」에서 샌드박스와 이전 세션을 연다. 프로젝트 코딩은 해당 프로젝트의 「대화」에 남겼다. 3.2.45는 CI 태그 가져오기에서 실패해 게시되지 않았다.
- UI 단위 468건, 타입 검사·빌드와 코딩·프로젝트 브라우저 회귀 통과. 격리 Host에서 1440px·휴대전화 폭의 진입·이어서 하기·뒤로 가기와 명령 검색을 확인했다. 시각 기준은 탐색 영역만 갱신했으며, 기존 대화·편집기·금고 등 관련 없는 화면 차이는 3.2.44와도 대조했다. [릴리스 CI](https://github.com/a7garden/ghost/actions/runs/48052288298) Host 1629 통과·47 생략, Mac 셸 35 통과.
- 운영 `3.2.44-4189eb4` → `3.2.46-d79b012`, `lastResult=installed`, 백업 `pre-3.2.46-d79b012-1796731533967`. SHA-256, 업데이터 서명, Developer ID, Mac 공증 티켓과 Gatekeeper를 검증했다. 62062 단일 리스너와 runtime ready, 기존 Ghost·대화·프로젝트·맡긴 일·코딩 세션 ID 보존을 확인했다. 설치된 Mac 앱에서 「프로젝트 → 프로젝트 없이 코딩 → 뒤로」를 열어 확인했다. iPhone은 브라우저에서 확인했고 실기기는 확인하지 않았다.

### 짧은 답변과 선택지, 3.2.44 — 2026-12-08

- [v3.2.44](https://github.com/a7garden/ghost/releases/tag/v3.2.44)(`4189eb4`, 구현 `963042c`). 짧은 답변은 결론부터 쓰고, 질문은 필요한 선택지만 몇 단어로 적도록 기본 지침과 도구 설명을 바꿨다. 대화의 선택지는 제목을 한 번만 표시하고 긴 설명은 펼쳐 읽는다. 설명을 열어도 선택이나 전송은 일어나지 않는다.
- UI 단위 468개, Host 관련 77개, 타입 검사·빌드 통과. 격리 Host의 휴대전화 폭에서 키보드와 탭으로 펼침·접기를 확인했다. 기존 입력 테스트의 시각 비교 8장은 변경 전과 실제 캡처가 바이트 단위로 같았고 조작·전송 검사는 통과했다. [릴리스 CI](https://github.com/a7garden/ghost/actions/runs/48047488628) Host 1629 통과·47 생략, Mac 셸 35 통과.
- 운영 `3.2.43-7268371` → `3.2.44-4189eb4`, `lastResult=installed`, 백업 `pre-3.2.44-4189eb4-1796729169768`. SHA-256·업데이터 서명·Developer ID·Mac 공증 티켓과 Gatekeeper, 단일 리스너·runtime ready, 기존 Ghost·대화·맡긴 일·프로젝트·기기 ID 보존, 제공 UI 번들을 확인했다. 설치 앱은 다른 Space에 있어 창을 앞으로 가져오지 않았다. 실모델 응답과 iPhone 실기기는 확인하지 않았다.

### 대화의 답변·승인 패널, 3.2.43 — 2026-12-08

- [v3.2.43](https://github.com/a7garden/ghost/releases/tag/v3.2.43)(`7268371`, UI `b172e44`). Ghost와 코딩 대화의 답변·승인 패널을 같은 폭·모서리·여백으로 맞췄다. 대화 기록을 스크롤해도 패널은 입력창 위에 남는다. 긴 요청은 제목과 답변 버튼 사이에서 읽고, 여러 Ghost 요청은 같은 자리에서 앞뒤로 넘긴다.
- 격리 Host에서 데스크톱·휴대전화 폭의 스크롤, 선택·답변 전송, 펼침·접기·초안 보존을 확인했다. UI 단위 468건, 관련 동작 12건 통과. 브라우저 인계의 기존 시각 기준 두 건은 변경 전에도 너비 1px 차이로 실패했다. [릴리스 CI](https://github.com/a7garden/ghost/actions/runs/48041056415) Host 1629 통과·47 생략, Mac 셸 35 통과. 3.2.42는 CI 태그 가져오기에서 실패해 게시되지 않았다.
- 운영 `3.2.41-f7ffdd0` → `3.2.43-7268371`, `lastResult=installed`, 백업 `pre-3.2.43-7268371-1796727594671`. 배포 SHA-256·업데이터 서명·Developer ID, Mac 셸의 공증 티켓과 Gatekeeper를 확인했다. 62062 단일 리스너, runtime ready, 기존 Ghost·대화·맡긴 일·프로젝트·기기의 ID 보존을 확인했다. 설치된 Mac 앱에서 메인 대화 진입·직접 답하기 노출·뒤로 복귀를 확인했고, 운영 요청에는 답하지 않았다. 코딩 대기 패널과 휴대전화 너비의 조작 검사는 격리 브라우저에서 했으며 iPhone 실기기는 확인하지 않았다.

### 환경 적응 제거와 메모 보존, 3.2.41 — 2026-12-08

- [v3.2.41](https://github.com/a7garden/ghost/releases/tag/v3.2.41)(`f7ffdd0`). Ghost 설정의 환경 적응, `self_adapt`와 상시 프롬프트 주입을 제거했다. 비워 두지 않은 기존 메모는 각 Ghost의 비공개 기억으로 복사해 검색할 수 있게 했고, 원문과 이전 이력은 원장에 남겼다.
- 격리 Host에서 기존 메모의 보존·검색·Ghost 간 격리, 자동 주입 없음, 복사를 다시 실행해도 중복되거나 지운 기억이 되살아나지 않는 것을 확인했다. 격리 UI에서 설정의 페르소나 편집과 기억의 이전 메모 열기를 확인했다. 데스크톱·휴대전화 설정 및 시각 비교 6건 통과. 로컬 전체 검사에서 터미널 타이밍 실패가 있었고, 변경 전 `main`에서도 PTY 빠른 종료와 Claude 대기 검사가 실패했다. [릴리스 CI](https://github.com/a7garden/ghost/actions/runs/48036278166) Host 1629 통과·47 생략, UI 468·셸 35 통과.
- 운영 `3.2.39-ef58142` → `3.2.41-f7ffdd0`, `lastResult=installed`, 백업 `pre-3.2.41-f7ffdd0-1796726228572`. SHA-256·Developer ID 서명·Mac 공증 티켓과 Gatekeeper, 62062 단일 리스너·runtime ready, 기존 Ghost 32·대화 750·맡긴 일 204개 ID 보존을 확인했다. 메인 메모 3,699자가 기억 파일에 원문 그대로 한 번만 복사됐다. 운영 Host의 브라우저 설정에서 환경 적응이 없고 페르소나와 이전 메모가 있는 것을 확인했다. 설치된 Mac 앱 창은 다른 Space에 있어 강제로 전면에 띄우지 않았고 iPhone 실기기는 보지 않았다.

### 자기 페르소나 편집과 스킬 경량화, 3.2.39 — 2026-12-08

- [v3.2.39](https://github.com/a7garden/ghost/releases/tag/v3.2.39)(`ef58142`). 프로젝트 밖 직접 대화에서 소유자가 요청하면 메인과 설치형 Ghost가 자기 페르소나의 한 구절만 바꾸거나 짧은 규칙을 덧붙인다. 권한·모델은 건드리지 않고 변경 기록과 동일 호출 영수증을 남긴다. 지정한 스킬은 평소 이름·사용 조건만 싣고 필요할 때 본문을 읽는다. 직접 첨부한 스킬 본문은 기존 한도를 유지한다.
- 격리 Pi 대화에서 도구 발견, 페르소나 저장과 다음 프롬프트 반영, 결정 및 프로젝트 대화의 차단, 스킬 본문의 지연 로딩과 명시 첨부를 확인했다. 로컬 Host 1619 통과·46 생략(첫 실행의 `agent-reach` PID 파일 타이밍 실패는 단독 및 전체 재실행에서 통과), UI 470 통과. [릴리스 CI](https://github.com/a7garden/ghost/actions/runs/48030557287) Host 1630 통과·47 생략, UI 470·Mac 셸 35 통과. 공급자 비용과 실모델의 페르소나 편집 성공률은 측정하지 않았다.
- 운영 `3.2.38-439f504` → `3.2.39-ef58142`, `lastResult=installed`, 백업 `pre-3.2.39-ef58142-1796723057640`. 다운로드한 묶음의 SHA-256·Developer ID 서명과 Mac 앱 공증 티켓·Gatekeeper, 62062 단일 리스너·runtime ready·기존 Ghost 32/대화 750/맡긴 일 204개 ID 보존 및 제공 UI 번들의 일치를 확인했다. 설치된 Mac 앱 창은 다른 Space에서 접근성 트리까지만 관찰했고 설정 클릭은 AX 창 식별 오류로 확인하지 못했다. 운영 페르소나를 검증용으로 바꾸지 않았으며 iPhone 실기기는 확인하지 않았다.

### Ghost·프로젝트 에이전트 대화 마감, 3.2.38 — 2026-12-08

- [v3.2.38](https://github.com/a7garden/ghost/releases/tag/v3.2.38)(`439f504`, 대화 변경 `a48f168`). 사용자 메시지는 오른쪽 말풍선으로, 답변은 16px 본문으로 통일했다. 생각 과정과 도구 기록은 바탕 없이 표시하고, 펼치면 들여쓰기와 가는 선으로 구분한다. 실패 상태, 도구 출력, 파일 차이와 Work 카드는 유지한다. 채팅 입력창은 같은 폭에서 둥근 전송 버튼을 쓰며 터미널과 새 에이전트 시작 화면은 바꾸지 않았다.
- 격리 Host의 밝은·어두운 데스크톱 및 휴대전화 폭에서 시각 검사 21건, 메시지 전송·키보드로 기록 펼치기·프로젝트 에이전트·스크롤 등 동작 검사 29건 통과. 새 프로젝트 버튼 테스트 한 건의 호버 대기는 변경 전에도 재현했다. 로컬 릴리스에서 시간 초과한 foreground PTY 검사는 모의 에이전트의 단계 전환을 입력으로 동기화했다. 3.2.38 GitHub Actions에서 Host 1628 통과·47 생략, UI 470·셸 35 통과.
- 운영 `3.2.36-890eb69` → `3.2.38-439f504`, `lastResult=installed`, 백업 `pre-3.2.38-439f504-1796722766857`. 배포 묶음의 SHA-256·업데이터 서명·Developer ID, Mac 셸의 공증 티켓과 Gatekeeper를 확인했다. 62062 단일 리스너·runtime ready 및 기존 Ghost·대화·맡긴 일·프로젝트·기기 ID 보존을 확인했다. 설치된 Mac 앱(셸 0.2.6 유지)에서는 Ghost 대화 진입과 전송 버튼·생각 과정의 접근성 노출을 확인했다. 다른 Space의 네이티브 픽셀 렌더와 iPhone 실기기는 확인하지 않았다.

### Ghost 지침·제공자·오케스트레이션 설정, 3.2.38 — 2026-12-08

- [v3.2.38](https://github.com/a7garden/ghost/releases/tag/v3.2.38)(`439f504`). 지침은 페르소나와 환경 적응의 첫 줄에서 전문·편집을 따로 열며, 긴 텍스트가 다른 설정이나 저장 버튼을 밀어내지 않는다. 모델 경로에서 해당 제공자의 인증과 모델을 관리할 수 있다. 오케스트레이션은 코딩 설정에서 바로 열리고, 좁은 창은 목록을 먼저 보여 준다. 지도 편집과 세션별 위임은 유지한다.
- 격리 Host의 1440px·390px에서 지침 저장·취소와 이전 환경 기록 복원, 제공자 편집 실패 뒤 재시도, 오케스트레이션 목록·지도 및 저장 전후 상태를 확인했다. 관련 Playwright 회귀 35개 통과(데스크톱 전용 1개 제외), 설정 화면의 라이트·다크 기준 비교 통과. [릴리스 CI](https://github.com/a7garden/ghost/actions/runs/48028170069)에서 Host 1628개·UI 470개·Mac 셸 35개 통과. 배포 파일 SHA-256, Developer ID 서명, Mac 앱 공증 티켓과 Gatekeeper를 확인했다.
- 운영 `3.2.36-890eb69` → `3.2.38-439f504`, `lastResult=installed`, 백업 `pre-3.2.38-439f504-1796722766857`. 62062 단일 리스너, 실행 준비 상태와 기존 Ghost·대화·맡긴 일·프로젝트·기기 ID 보존을 확인했다. 설치된 Mac 앱에서 지침의 두 항목, 모델 → 제공자, 오케스트레이션의 지도 조작부까지 열었다. 운영 설정값은 수정하지 않았고 iPhone 실기기는 검증하지 않았다.

### 터미널의 Nerd Font 아이콘, 3.2.36 — 2026-12-08

- [v3.2.36](https://github.com/a7garden/ghost/releases/tag/v3.2.36)(`890eb69`). 터미널의 사설 사용 영역 문자에만 번들된 Symbols Nerd Font Mono를 쓴다. 일반 글자는 기존 고정폭 글꼴을 유지하고, 웹폰트 로딩이 셸 연결을 막지 않는다.
- Host 1629 통과·46 생략, UI 468·셸 35 통과. 기존 PTY 다중 생성 테스트는 바쁜 Mac에서 5초를 넘겼고, 테스트 전체 제한만 15초로 조정했다. 격리 Host에서 Chrome과 WebKit의 데스크톱·390px 렌더를 확인했다. Chrome에서 아이콘과 일반 글자가 서로 다른 의도한 글꼴에서 온 것을 확인했다.
- 운영 `3.2.35-6019bce` → `3.2.36-890eb69`, `lastResult=installed`, 백업 `pre-3.2.36-890eb69-1796721186812`. GitHub Host SHA-256·Developer ID 서명, 단일 리스너·runtime ready·기존 ID 보존, 운영에서 제공한 WOFF2의 SHA-256과 `font/woff2` 응답을 확인했다. 설치 Mac 앱에서 터미널을 열고 종료했으며, 다른 Space의 캡처에서는 프롬프트 픽셀이 보이지 않아 아이콘 시각 검증은 격리 브라우저에서 했다. iPhone 실기기는 확인하지 않았다.

### 프로젝트 제목으로 화면 전환, 3.2.35 — 2026-12-08

- [v3.2.35](https://github.com/a7garden/ghost/releases/tag/v3.2.35)(`6019bce`). 프로젝트 제목 아래의 탭 줄을 없앴다. 제목 메뉴에서 대화·맡긴 일·프로젝트 설정을 열고, 대화가 아니면 제목에 현재 화면을 표시한다. 대화에 돌아오면 직전 대화를 이어 간다. 휴대전화에서 단일 코딩 패널의 메뉴는 입력창이나 열린 세션 도구에 붙는다.
- Host 1629 통과·46 생략, UI 468·셸 35 통과. 격리 Host의 프로젝트·작업대·휴대전화 동작 검사 18건, 프로젝트 시각 비교 8건(전용 실행), 설정·문서 진입 검사를 통과했다. 브라우저에서 대화 초안 복귀와 휴대전화 폭의 패널 분할을 확인했다.
- 운영 `3.2.34-3ba8b3f` → `3.2.35-6019bce`, `lastResult=installed`, 백업 `pre-3.2.35-6019bce-1796710829272`. GitHub Host SHA-256·Developer ID 서명, 62062 단일 리스너·runtime ready·기존 ID 보존을 확인했다. 설치된 Mac 앱에서 프로젝트 제목으로 맡긴 일과 설정을 열고 각각 대화로 돌아왔다. 운영 데이터는 수정하지 않았고, Mac 셸 0.2.6을 유지했으며 iPhone 실기기는 확인하지 않았다.

### 프로젝트에서 일 맡기기 바로 열기, 3.2.34 — 2026-12-08

- [v3.2.34](https://github.com/a7garden/ghost/releases/tag/v3.2.34)(`3ba8b3f`). 프로젝트 상단의 더보기는 없앴다. 「일 맡기기」는 「맡긴 일」 목록 상단에 있고, 「대화 도구」는 선택한 Ghost 대화가 열려 있을 때만 표시한다.
- Host 1629 통과·46 생략, UI 468·셸 35 통과. 격리 Host의 데스크톱·390px 프로젝트 동작 검사 11건과 라이트·다크 시각 비교 8건을 통과했다. 별도 브라우저에서도 일을 맡기고 완료 뒤 해당 프로젝트의 목록으로 돌아오는 것을 확인했다.
- 운영 `3.2.33-04da4ce` → `3.2.34-3ba8b3f`, `lastResult=installed`, 백업 `pre-3.2.34-3ba8b3f-1796709096853`. GitHub Host SHA-256·Developer ID 서명, 62062 단일 리스너·runtime ready·기존 ID 보존을 확인했다. 설치된 Mac 앱(셸 0.2.6 유지)에서 더보기가 없는 프로젝트 대화 → 맡긴 일 → 일 맡기기 → 취소를 확인했다. 운영에 새 일을 만들지 않았고 iPhone 실기기는 확인하지 않았다.

### 프로젝트 이름에서 작업 폴더 선택·편집, 3.2.33 — 2026-12-07

- [v3.2.33](https://github.com/a7garden/ghost/releases/tag/v3.2.33)(`04da4ce`). 상단 중앙 프로젝트 이름을 누르면 데스크톱 팝오버, 휴대폰 하단 시트가 열린다. 등록 폴더 추가·제거와 이번 에이전트의 작업 폴더 선택을 구분한다. 이름 변경도 같은 곳에 있고, 작성창에는 선택된 폴더만 표시한다.
- Host 1629 통과·46 생략, UI 468·셸 35 통과. 격리 Host에서 코딩·작업 공간 e2e 18건, 프로젝트 이름 저장 1건, 라이트·다크 프로젝트 시각 비교 8건 통과. 분할 패널의 샌드박스 선택이 해당 에이전트의 시작 요청에만 적용되는 것을 확인했다. 넓은 검사의 프로젝트 멘션·전환·편집기 불일치는 이전 번들에서도 재현했고, iPhone 북마크 진입은 독립 재실행에서 두 테마 모두 통과했다.
- 운영 `3.2.32-a5cb41a` → `3.2.33-04da4ce`, `lastResult=installed`, 백업 `pre-3.2.33-04da4ce-1796606424773`. GitHub Host SHA-256·Developer ID 서명과 62062 단일 리스너·runtime ready·기존 ID 보존을 확인했다. 설치된 Mac 앱에서 프로젝트 제목 → 폴더 팝오버 → 폴더 추가 → 취소를 실제로 열었다. 운영 폴더를 변경하거나 운영 대화에 지시를 보내지 않았다. 기존 공증 Mac 셸을 유지했고, iPhone 실기기는 확인하지 않았다.

### 홈·사이드바·대화의 시각 위계 정리, 3.2.32 — 2026-12-07

- [v3.2.32](https://github.com/a7garden/ghost/releases/tag/v3.2.32)(`a5cb41a`). 홈과 확인할 일에 사이드바와 구별되는 읽기 바탕을 적용했다. 홈의 확인 위젯은 숫자 대신 다음 질문을 먼저 보여 준다. 사이드바의 아이콘·이름 줄을 맞췄다. 대화에서 본문과 도구 기록의 간격을 줄이고, 추가 메뉴를 한 면으로 묶고, 넓은 창에서 복사를 본문 옆에 배치했다. 터치의 복사·인용은 더보기에 모았다. 차트·비교·선택·폼·정적 HTML 미리보기는 응답 제목 아래 한 면에 정리했다.
- Host 1629 통과·46 생략, UI 468·셸 35 통과. 격리 Host의 밝은·어두운 화면 및 390px에서 홈 → 메시지 전송 → 스트리밍 응답, 도구 기록 펼치기, 스레드 열기, 터치 메시지 메뉴와 선택·폼 제출을 확인했다. 데스크톱 스크롤 테스트는 조밀해진 대화가 실제 넘치는 창 높이로 조정했다. 시각 비교에서 변경과 무관한 프로젝트 편집기·금고의 기존 불일치는 기준 밖으로 두었다. Host 릴리스 SHA-256·업데이터 및 Developer ID 서명 검증. 배포된 Mac 셸은 공증 티켓이 없으며 기존 공증 설치 셸은 유지했다.
- 운영 `3.2.31-cc687a0` → `3.2.32-a5cb41a`, `lastResult=installed`, 백업 `pre-3.2.32-a5cb41a-1796604902979`. 62062 단일 리스너·runtime ready·기존 Ghost 32·대화 747·맡긴 일 204·프로젝트 13·기기 1의 ID 보존을 확인했다. 설치된 Mac 앱의 홈 바탕과 탐색 글자, 메인 대화 진입·입력창의 접근성 상태·홈 복귀를 확인했다. 다른 Space의 백그라운드 캡처에서는 대화 본문이 그려지지 않아 전경 렌더는 확인하지 않았다. 실제 운영 대화로 메시지를 보내지 않았고, iPhone 실기기는 확인하지 않았다.

### 사이드바 조작과 상태 표시 정리, 3.2.31 — 2026-12-07

- [v3.2.31](https://github.com/a7garden/ghost/releases/tag/v3.2.31)(`cc687a0`). 데스크톱에서 추가 버튼은 그룹 제목, 더보기는 해당 행을 호버하거나 키보드로 접근할 때 표시한다. 터치와 빈 그룹에서는 해당 조작을 계속 제공한다. 진행 건수·코딩 상태·확인 필요 배지는 행 오른쪽에 고정하고, 「메인」은 테두리 없는 글자로, 「일시 중지」는 이름 아래에 표시한다. iPhone 작업실 목록의 기존 스타일은 유지했다.
- Host 1629 통과·46 생략, UI 468·셸 35 통과. 격리 Host에서 변경 경로 11개와 관련 화면 비교 28개 통과. 데스크톱 기준 이미지 106장에서 사이드바 영역만 갱신했다. 넓은 화면 비교의 남은 불일치 16건과 iPhone 비교의 12건은 이전 운영 번들에서도 재현했다. 릴리스 Host의 GitHub SHA-256·업데이터 서명·Developer ID 서명을 확인했다. 배포 묶음의 Mac 셸에는 공증 티켓이 없으며, 공증된 기존 설치 셸은 교체하지 않았다.
- 운영 `3.2.30-d76a2a7` → `3.2.31-cc687a0`, `lastResult=installed`, 백업 `pre-3.2.31-cc687a0-1796603420053`. 단일 62062 리스너·runtime ready, 기존 Ghost 32·대화 747·맡긴 일 스냅샷 204·프로젝트 13·기기 1의 ID 보존을 확인했다. 설치된 Mac 앱의 다른 Space 창에서 변경된 배치와 「확인할 일 → 홈 → 뒤로」를 확인했다. 백그라운드 캡처에서 기본 탐색 글자가 어둡게 보였으나, 격리 WebKit의 두 버전에서 다크 테마 탐색 글자색은 같았다. iPhone 실기기는 확인하지 않았다.

### 사이드바에서 맡긴 일 바로 열기, 3.2.30 — 2026-12-07

- [v3.2.30](https://github.com/a7garden/ghost/releases/tag/v3.2.30)(`d76a2a7`). 데스크톱 사이드바에서 「확인할 일」 다음에 전체 「맡긴 일」을 둔다. 홈 위젯을 숨겨도 목록을 열 수 있다. 홈의 진행 미리보기·완료 소식과 휴대전화의 「대화 → 맡긴 일」은 유지한다.
- Host 1629 통과·46 생략, UI 468·셸 35 통과, 격리 Host에서 홈 기능 9·중심 화면 비교 16·iPhone 탐색 1 통과. 데스크톱 화면 비교 기준은 사이드바 영역만 갱신했다. 전체 데스크톱 비교 87 통과·1 생략, 나머지 불일치 16건은 이전 운영 번들과 기존 기준에서도 동일하게 재현했다. 릴리스 SHA-256·업데이터 서명·Host 서명을 확인했다. 공증은 이번 로컬 게시에서 확인하지 않았고 네이티브 셸은 교체하지 않았다.
- 운영 `3.2.29-5c55853` → `3.2.30-d76a2a7`, 백업 `pre-3.2.30-d76a2a7-1796602138278`. 62062 단일 리스너·새 실행 경로·runtime ready, 기존 Ghost 32·대화 747·맡긴 일 스냅샷 204·프로젝트 13·기기 1·코딩 세션 9의 ID 보존을 확인했다. `lastResult`는 이전 릴리스를 가리켰다. 설치된 Mac 앱에서 「확인할 일 → 맡긴 일 → 뒤로」를 확인했다. 운영 일이나 결정은 변경하지 않았다.

### 새 에이전트 작업 방식 자동 선택, 3.2.29 — 2026-12-07

- [v3.2.29](https://github.com/a7garden/ghost/releases/tag/v3.2.29)(`5c55853`). 새 에이전트는 작업 폴더와 지시만 받는다. 같은 경로에서 직접 작업 중이거나 답을 기다리는 내장 코딩 세션이 있으면 프로젝트 구분 없이 별도 worktree를 기본으로 고른다. 직접 지정은 폴더 메뉴 안에만 있다.
- Host 1629 통과·46 생략, UI 468·셸 35 통과, 코딩 세션·작업대 브라우저 19개 통과. 1440px·390px에서 기본 화면과 작업 위치 안내를 확인했다. 격리 Host와 임시 Git 저장소에서 브라우저로 원본 폴더 세션과 별도 worktree 세션을 열고 원본 브랜치와 별도 브랜치를 대조했다. 릴리스 SHA-256·업데이터 서명·Host 서명을 확인했다. 공증은 이번 로컬 게시에서 확인하지 않았고 네이티브 셸은 교체하지 않았다.
- 운영 `3.2.28-0fe4ff2` → `3.2.29-5c55853`, 백업 `pre-3.2.29-5c55853-1796600806910`. 62062 단일 리스너·새 실행 경로·runtime ready, Ghost 32·대화 747·맡긴 일 스냅샷 204·프로젝트 13·기기 1·코딩 세션 9의 ID를 확인했다. `lastResult`는 이전 릴리스를 가리켰다. 설치된 Mac 앱에서 프로젝트 → 작업 폴더 → 「작업 방식 직접 지정」을 관찰하고 홈으로 돌아왔다. 운영에서 에이전트를 실행하거나 worktree를 만들지 않았다.

### 완료 소식과 답변 대기 분리, 3.2.28 — 2026-12-07

- [v3.2.28](https://github.com/a7garden/ghost/releases/tag/v3.2.28)(`0fe4ff2`). 홈 「소식」은 최근 완료한 일을 초록 카드로 보여 주고 결과를 바로 연다. 같은 일의 수용 요청은 완료 소식과 중복해서 표시하지 않는다. 한 대화에 일반 질문 하나만 새로 대기할 수 있고, 이미 필요 없어진 일반 대화 질문은 「답변 없이 닫기」로 닫아도 Ghost를 깨우지 않는다. 맡긴 일·권한·결과 승인 규칙은 완화하지 않았다.
- Host 1629 통과·46 생략, UI 468·셸 35 통과, 격리 Host에서 1280px·390px 기능과 라이트·다크 화면 검사 16개 통과. 별도 브라우저에서 실제 질문 닫기와 결과 카드 이동을 확인했다. 릴리스 묶음의 SHA-256, 업데이터 서명과 Host의 묶음 왕복 서명을 확인했다. 이번 로컬 게시에서 Mac 셸 공증은 확인하지 않았고, 운영 Mac·iPhone 네이티브 셸은 교체하지 않았다.
- 운영 `3.2.27-78db10b` → `3.2.28-0fe4ff2`, 백업 `pre-3.2.28-0fe4ff2-1796599690070`. 62062 단일 리스너, 새 실행 경로·runtime ready·`current`로 설치를 확인했다. `lastResult`는 이전 릴리스를 가리켰다. Ghost 32·대화 746·맡긴 일 스냅샷 205·프로젝트 13·기기 1과 기존 대기 결정 27개의 ID를 보존했다. 설치된 Mac 앱의 홈 → 완료 카드 → 결과 → 홈을 확인했고, 운영 결정은 처리하지 않았다.

### 편집 가능한 홈과 한 장씩 확인, 3.2.27 — 2026-12-07

- [v3.2.27](https://github.com/a7garden/ghost/releases/tag/v3.2.27)(`78db10b`). 홈은 확인할 일·맡긴 일·프로젝트·소식 위젯의 순서와 폭, 표시 여부를 기기별로 저장한다. 아래 입력창에서 보낸 메시지는 기존 메인 대화로 이어진다. 확인할 일은 화면 너비와 관계없이 한 건만 보여 주며, 이전·다음이나 스와이프는 결정을 처리하지 않는다.
- UI 단위 468개, 데스크톱 브라우저 93개(화면 비교 포함), iPhone 뷰포트 브라우저 33개, [릴리스 검사](https://github.com/a7garden/ghost/actions/runs/47666565159) 통과. 릴리스 SHA-256과 업데이터 서명, Mac 묶음의 Developer ID 서명·공증 티켓·Gatekeeper를 확인했다. Mac·iPhone 네이티브 셸은 교체하지 않았다.
- 운영 `3.2.26-7edefd1` → `3.2.27-78db10b`, `lastResult=installed`, 백업 `pre-3.2.27-78db10b-1796571886191`. 단일 62062 리스너·runtime ready, 기존 Ghost 32개·대화 746개·맡긴 일 스냅샷 205개·프로젝트 13개·기기 1개의 ID 보존을 확인했다. 설치된 Mac 앱에서 홈 → 확인할 일 → 다음 결정으로 넘어간 뒤 홈으로 돌아왔다. 운영 결정은 처리하지 않았다.

### 설정 목록 정리, 3.2.26 — 2026-12-07

- [v3.2.26](https://github.com/a7garden/ghost/releases/tag/v3.2.26)(`7edefd1`). Mac의 전역 설정 행을 23개에서 15개로 줄였다. 자동화·승인·모델·일반 안에서 관련 항목을 전환하고, 검색은 세부 항목도 찾는다. 성과와 비용은 맡긴 일에서, 진단은 연결 장애 또는 검색에서, 가져오기는 오케스트레이션 또는 명령 검색에서 연다. 기존 주소와 저장 값은 유지했다.
- 격리 Host의 1440px·390px 검수, 관련 Playwright 74개(1개 의도 생략), UI 단위 466개와 [릴리스 검사](https://github.com/a7garden/ghost/actions/runs/47665102608) 통과. Host·Mac 앱 묶음의 SHA-256, Mac 앱의 Developer ID 서명·공증 티켓·Gatekeeper를 확인했다. 네이티브 셸은 교체하지 않았다.
- 운영 `3.2.25-3f339f9` → `3.2.26-7edefd1`, `lastResult=installed`, 백업 `pre-3.2.26-7edefd1-1796571121752`. 단일 62062 리스너·runtime ready, 기존 Ghost 32개·대화 746개·맡긴 일 스냅샷 205개·프로젝트 13개·기기 1개의 ID 보존을 확인했다. 설치된 Mac 앱에서 「설정 → 자동화 → 근무 시간」을 열어 시간표를 확인했다. iPhone은 브라우저에서 확인했다.

### 프로젝트 문서 탭 제거, 3.2.25 — 2026-12-07

- [v3.2.25](https://github.com/a7garden/ghost/releases/tag/v3.2.25)(`3f339f9`). 프로젝트 탭은 「대화」「맡긴 일」만 남기고, 연결된 금고의 문서는 「프로젝트 설정 → 문서 금고 → 문서 열기」에서 연다. 기존 문서 주소와 함께 읽을 자료는 그대로다.
- UI 단위 465개, 관련 브라우저 검사 9개(데스크톱·모바일), [릴리스 검사](https://github.com/a7garden/ghost/actions/runs/47664771582)를 통과했다. 운영 자동 설치 뒤 프로젝트 13개의 금고 경로와 참고 자료 설정이 그대로임을 확인했다. 설치된 `Ghost.app`에서 프로젝트 설정의 「문서 열기」로 문서 목록에 들어갔다.

### 직접 대화 기본 지침 경량화, 3.2.25 — 2026-12-07

- 기본 지침에서 깨움·도구 운용 절차를 분리했다(`ee65ef13`). 직접 대화의 `ghost_tools` 구획은 실제 제공된 도구가 필요한 절차만 싣는다. 페르소나, 권한·승인, 깨움과 코딩 세션은 그대로다.
- 격리 Host에서 `gpt-6.2-sol`·`high`로 전후 각 3회 검증했다. 총 토큰 중앙값: JSON 추론 4,940 → 1,506(기존 Pi 측정 1,502), 1회 알림 예약 19,180 → 4,069. 정답과 정확한 예약 시각을 양쪽 모두 3/3 확인했다. Host 검사 1,628 통과·46 생략, 타입 검사 통과.
- `v3.2.23`·`v3.2.24`의 주석 태그는 Actions의 로컬 태그 재작성과 이후 fetch가 충돌했다. 다시 쓰지 않았다. 변경을 포함한 [v3.2.25](https://github.com/a7garden/ghost/releases/tag/v3.2.25)(`3f339f9`, [CI 성공](https://github.com/a7garden/ghost/actions/runs/47664771582))의 Mac 묶음 해시·서명·공증 티켓·Gatekeeper를 확인했다.
- 운영 `3.2.22-1cc7736` → `3.2.25-3f339f9`, `lastResult=installed`, 백업 `pre-3.2.25-3f339f9-1796571032605`. 단일 리스너, runtime ready, 설치 바이너리의 변경 문구, 제공 UI HTTP 200, 기존 Ghost 32개·대화 746개·맡긴 일 385개(보관 포함) ID 보존을 확인했다.

### 직접 대화의 도구를 필요할 때 로드, 3.2.22 — 2026-12-06

- [v3.2.22](https://github.com/a7garden/ghost/releases/tag/v3.2.22)(`1cc7736`). 직접 대화는 `tool_search`로 시작하고 찾은 도구 정의는 그 턴에만 보낸다. 새 권한이나 승인을 요구하지 않으며 기존 권한·승인과 코딩 세션은 바꾸지 않았다. 큐에 쌓인 다음 턴, Host 재개 중 찾은 내장 도구 보존, 프로젝트 밖 도구 숨김을 검사했다.
- 격리 Host의 동일 `gpt-6.2-sol`·`high` 전후 실행에서 JSON 추론 정답을 유지하고 첫 도구 정의는 57개에서 1개, 전체 토큰은 19,509에서 4,952로 줄었다. 1회 알림은 양쪽 모두 정확한 시각에 한 건을 만들었고 전체 토큰은 58,339에서 29,534로 줄었다(캐시를 제외한 새 입력 20,346 → 19,591, 도구 검색 3회 추가). 두 과제 모두 1회씩 비교했다.
- Host 1,627 통과·46 생략, UI 465 통과, Mac 셸 35 통과, 타입 검사 통과. 로컬 릴리스의 Developer ID 서명과 Host 묶음의 GitHub SHA-256 일치를 확인했다. 로컬 공증 자격이 없어 함께 빌드한 Mac 셸은 공증하지 않았고, 설치된 셸을 교체하지 않았다.
- 운영 `3.2.21-436ab08` → `3.2.22-1cc7736`, `lastResult=installed`. 백업 `pre-3.2.22-1cc7736-1796568614875`, 단일 62062 리스너·서명·runtime ready·제공 UI HTTP 200, 기존 Ghost 32개·대화 746개·맡긴 일 205개 ID 보존을 확인했다.

### 프로젝트 세션 헤더를 본문 폭에 맞춤, 3.2.21 — 2026-12-06

- [v3.2.21](https://github.com/a7garden/ghost/releases/tag/v3.2.21)(`436ab08`). 전체 폭의 색 띠와 구분선을 없애고 세션 제목·도구를 대화 본문과 입력창 폭에 맞췄다. 운영 청계의 같은 세션을 1664px 브라우저에서 읽기 전용으로 열어 헤더 폭이 1415px에서 본문·입력창과 같은 672px로 바뀐 것을 확인했다. 터치에서는 한 패널의 메뉴를 프로젝트 탭 줄로 옮겼다. UI 단위 465개, 화면 비교 52개, 관련 브라우저 검사 40개, [릴리스 검사](https://github.com/a7garden/ghost/actions/runs/47653784878)와 묶음의 SHA-256·서명·공증·Gatekeeper 검증이 통과했다.
- `3.2.20-83a98c9` → `3.2.21-436ab08`. 백업 `pre-3.2.21-436ab08-1796563935436`, 단일 리스너·runtime ready, 기존 Ghost 32개·프로젝트 13개·대화 746개·맡긴 일 205개·기기 1개의 ID 보존을 확인했다. Mac 앱 창은 다른 Space에 있어 직접 조작하지 않았다.

### 프로젝트 대화의 새 에이전트 행 제거, 3.2.20 — 2026-12-06

- [v3.2.20](https://github.com/a7garden/ghost/releases/tag/v3.2.20)(`83a98c9`). 프로젝트 대화의 「새 에이전트」 제목 줄을 없애고 터미널을 입력창의 첨부 버튼 옆으로 옮겼다. 데스크톱·390px에서 터미널을 닫은 뒤 초안과 버튼 초점이 유지됨을 확인했다. UI 단위 465개와 관련 브라우저 검사 38개, [릴리스 검사](https://github.com/a7garden/ghost/actions/runs/47650571567), 배포 묶음의 SHA-256·Developer ID 서명·공증·Gatekeeper 검증이 통과했다.
- `3.2.19-3d0e919` → `3.2.20-83a98c9`. 백업 `pre-3.2.20-83a98c9-1796561962361`, 단일 리스너·runtime ready, 기존 Ghost 32개·프로젝트 13개·대화 745개·맡긴 일 205개·기기 1개의 ID 보존을 확인했다. 운영 Host에서 청계 프로젝트를 열어 바뀐 입력창을 확인했다. Mac 앱 창은 다른 Space에 있어 직접 조작하지 않았다.

### 코딩 세션의 브라우저와 Mac 제어, 3.2.19 — 2026-12-06

- [v3.2.19](https://github.com/a7garden/ghost/releases/tag/v3.2.19) 설치 후 기존 소유자 코딩 세션의 도구 목록에서 브라우저 19개·데스크톱 15개를 확인했다. 운영 `scout`·`reviewer`는 관찰만, `worker`는 허용된 입력까지 할 수 있다. 관련 Host 테스트 177개, 작업대 화면 테스트 4개와 [릴리스 검사](https://github.com/a7garden/ghost/actions/runs/47641960728)를 통과했다.
- `3.2.18-7acbb01` → `3.2.19-3d0e919`. 설치본 서명·단일 리스너·runtime ready 및 기존 Ghost 32개·프로젝트 13개·맡긴 일 204개·대화 743개·기기 1개의 ID 보존을 확인했다. 백업: `pre-3.2.19-3d0e919-1796556763457`. 업데이트 API는 직전 설치 결과를 표시해 실행 경로와 버전으로 확인했다. 운영 Mac 창은 다른 Space에 있어 조작하지 않았다.

### 목록 선택과 위젯 카드, 3.2.18 운영 반영 — 2026-12-06

- [v3.2.18](https://github.com/a7garden/ghost/releases/tag/v3.2.18)(`7acbb01`). 프로젝트·설정을 카드로 묶고, 목록 선택은 행 배경으로 표시한다. 운영 웹에서 프로젝트 카드 13개, 우클릭 메뉴, 설정 그룹 10개를 확인했다. UI 단위 465개, 화면 비교 52개 및 [릴리스 검사](https://github.com/a7garden/ghost/actions/runs/47591409032) 통과. Mac 배포 묶음의 SHA-256·Developer ID 서명·공증·Gatekeeper 검증 통과.
- `3.2.17-ec82922` → `3.2.18-7acbb01`. 운영 리스너 1개, 실행 경로와 runtime ready, 기존 Ghost 32개·프로젝트 13개·대화 738개·맡긴 일 203개·기기 1개의 ID 보존 확인. 백업: `pre-3.2.18-7acbb01-1796520485304`. 업데이트 API의 `lastResult`는 직전 설치를 표시했다. Mac 창은 다른 Space에 있어 강제로 열지 않았고, iPhone 조작은 브라우저에서 검증했다.

### Pi 하네스, 3.2.17 운영 반영 — 2026-12-06

- [v3.2.17](https://github.com/a7garden/ghost/releases/tag/v3.2.17)(`ec82922`). 내장 코딩 세션은 Pi 기본 도구 네 가지로 시작하고, 결정 검토와 자동 활동은 해당 역할의 지시를 받는다. 관련 테스트 145개와 Host·계약 타입 검사를 통과했다.
- `3.2.16-434209b`에서 자체 업데이트했다. 운영 리스너의 실행 경로, Host 서명, runtime ready 및 설치 직전 Ghost 32개·프로젝트 13개·맡긴 일 203개·대화 738개·기기 1개의 ID 보존을 확인했다. 백업: `pre-3.2.17-ec82922-1796519197521`.

### 프로젝트 대화와 맡긴 일 분리, 3.2.15 운영 반영 — 2026-12-06

- [v3.2.15](https://github.com/a7garden/ghost/releases/tag/v3.2.15)(`b5b723e`). 프로젝트의 직접 Pi 대화와 Ghost에 맡긴 일을 분리하고 프로젝트 목표 탭을 제거했다. 전체 목표 화면은 유지한다.
- 자체 업데이트 `3.2.14-1321499` → `3.2.15-b5b723e`. 단일 리스너, health, runtime ready, 기존 Ghost·프로젝트·대화·맡긴 일·기기 ID 보존과 운영 웹의 프로젝트 탭을 확인했다. 백업: `pre-3.2.15-b5b723e-1796487908448`. 업데이트 API의 `lastResult`는 직전 버전 설치를 계속 표시했다. 설치된 Mac 창은 다른 Space에 있어 직접 조작하지 않았다.

### 브라우저 로그인 인계, 3.2.11 운영 반영 — 2026-12-05

- [v3.2.11](https://github.com/a7garden/ghost/releases/tag/v3.2.11)(`bf943a7`). Mac·iPhone의 브라우저 패널에서 소유자가 처리하는 동안 Ghost의 브라우저 명령을 막는다. 답변 후 같은 Chrome 탭에서 새 요소 참조로 이어간다. 사설망 차단과 금고 정책은 그대로다.
- 실제 Chrome에서 입력권 차단·지연 입력 거부·양식 보존을 확인했다. 릴리스 검사 Host 1,614개·UI 457개·Mac 셸 35개, 타입 검사, 서명·아카이브 검증을 통과했다.
- 자체 업데이트 `3.2.10-850460d` → `3.2.11-bf943a7`, `lastResult.outcome=installed`, runtime ready 및 기존 Ghost·대화·맡긴 일·페어링 기기 보존을 확인했다. 백업은 `pre-3.2.11-bf943a7-1796444777975`다.

### Host 재시작 뒤 터미널 작업 이어가기, 3.2.3 운영 반영 — 2026-12-03

- [v3.2.3](https://github.com/a7garden/ghost/releases/tag/v3.2.3)(`4009f8c`). Host가 재시작돼도 이미 연 셸과 실행 중인 명령은 살아 있다. 작업대에서 「터미널」을 다시 열면 같은 셸과 남아 있는 출력으로 돌아간다. Mac 재부팅이나 터미널 프로세스 자체가 종료된 경우는 복구하지 않는다.
- Host 1,613개·UI 452개·Mac 셸 35개, 타입 검사·서명·아카이브 검증·작업대 브라우저 검사 3개를 통과했다. 격리 Host와 서명 빌드에서 `SIGTERM`·`SIGKILL` 중 실행된 명령의 출력 복구, 같은 셸 PID와 변수, 명령 1회 실행을 확인했다. 인증 없는 Unix 소켓 접근과 격리 명령의 런타임 경로 접근도 거절됐다.
- 운영 자체 업데이트는 진행 중인 작업이 끝난 뒤 `3.2.2-06671bc` → `3.2.3-4009f8c`로 전환됐다. `lastResult.outcome=installed`, 운영 DB·기존 상태 ID·runtime ready를 확인했다. 백업은 `pre-3.2.3-4009f8c-1796253188614`다.
- 설치된 Mac 앱에서 셸을 열고 명령을 실행한 뒤 다른 작업이 유휴인 상태에서 Host만 정상 재시작했다. launchd가 새 Host를 띄웠고, 같은 셸에서 진행한 명령은 한 번만 끝났다. Mac 작업대에서 다시 열어 그 출력과 같은 터미널 ID를 확인했다. 운영에서는 강제 종료하지 않았다.

### 코딩 작업대의 패널별 터미널, 3.2.2 운영 반영 — 2026-12-02

- [v3.2.2](https://github.com/a7garden/ghost/releases/tag/v3.2.2)(`06671bc`). 같은 폴더의 패널도 셸과 출력을 따로 유지한다. 앱에서 터미널을 숨겼다 다시 열면 같은 셸에 붙는다. 코딩 에이전트에서 Homebrew와 사용자 도구를 명령 이름으로 실행할 수 있다.
- Host 1,611개·UI 452개·Mac 셸 35개, 타입 검사와 서명·아카이브 검증 통과. 작업대 브라우저 검사 6개에서 병렬 셸 분리·출력 복구·개별 종료와 코딩 승인·연결 끊김·기록 보존을 확인했다.
- 운영 자체 업데이트는 진행 중인 일을 기다린 뒤 `3.2.1-ac300c3` → `3.2.2-06671bc`로 전환됐다. `lastResult.outcome=installed`, 단일 리스너·운영 DB·runtime ready, 기존 Ghost·프로젝트·대화·맡긴 일·기기 ID가 보존됐다. 백업은 `pre-3.2.2-06671bc-1796221225636`이다.
- 실제 코딩 세션이 시험 저장소의 합계 버그를 별도 worktree에서 수정했다. 원본에서 실패하고 수정된 브랜치에서 통과했다. 업데이트 후 같은 세션에서 `node total.test.mjs && bun --version && git diff --check`가 성공했다. 설치된 Mac 앱에서 셸 열기와 같은 셸 다시 붙기를, 운영 PTY에서 같은 폴더의 환경·출력 분리와 독립 종료를 확인했다.
- 새 로컬 코딩은 작업대에서 할 수 있다. 기존 omp 대화·herdr 세션을 가져오는 기능은 없고, Host 재시작 시 코딩 대화는 남지만 실행 중이던 터미널 프로세스는 이어지지 않는다.

### iPhone 알림에서 이전 결정과 맡긴 일 열기, 3.2.1 운영 반영 — 2026-12-02

- 알림이 최근 목록에서 빠졌어도 iPhone에서 탭하면 해당 결정이나 맡긴 일을 연다. [v3.2.1](https://github.com/a7garden/ghost/releases/tag/v3.2.1)(`ac300c3`). Host 1,609개·UI 452개·Mac 셸 35개와 타입 검사, 알림 탭 iPhone 뷰포트 검사 2개, 서명·아카이브 검증을 통과했다.
- Host 자체 업데이트 `3.2.0-e9fda63` → `3.2.1-ac300c3`, `lastResult.outcome=installed`. 단일 리스너·운영 상태 루트·runtime ready, 기존 Ghost·프로젝트·대화·기기 ID와 시험에 쓴 맡긴 일을 확인했다. 설치된 Mac 앱의 업데이트 화면에서 Host 3.2.1을 확인했다.
- 실제 Ghost 프로젝트의 운영 문서 링크 수정을 대화에서 맡겼다. `code_run`이 격리 worktree의 링크 한 곳을 고쳤고, 담당 Ghost가 제목과 `git diff --check` 종료 0을 별도 기록했다. 소유자가 결과를 수용한 뒤 원래 대화에 완료 알림이 한 번 남았다. iPhone의 푸시 등록은 업데이트 뒤에도 유지됐으며, 수신과 탭 이동은 실기기에서 확인하지 않았다.
- 격리 Host에서 직접 의뢰와 메인 위임을 각각 승인하고, 승인 요청 재전송과 SSE 재연결 뒤에도 결과가 각 대화에 한 번만 돌아오는지 확인했다.

### 운영 위임과 작업 복구 (2026-12-02)

- 운영 Host 3.2.1의 Ghost 프로젝트에서 개발 Ghost에 직접 맡긴 컨테이너 검사와 메인이 같은 Ghost에 위임한 격리 파일 수정을 완료했다. 하위 검사의 출력은 `PASS`, 메인은 검토를 통과한 뒤 부모 결과를 제출했다. Tailnet 웹의 변경 스트림을 이전 위치에서 다시 열었을 때 두 완료 알림이 각 시작 대화로 한 번씩만 돌아왔고, 설치된 Mac 앱에도 두 결과가 표시됐다.
- 별도 컨테이너 Work가 체크포인트 한 줄을 쓰고 25초간 실행한 뒤 질문에서 대기했다. 다른 작업·대화가 유휴인 상태에서 운영 Host를 `SIGTERM`으로 정상 종료했고 launchd가 같은 설치판을 6초 만에 다시 준비시켰다. 기존 Ghost·프로젝트·대화·기기와 검증 Work의 대화·질문·실행 기록이 보존됐다. 같은 질문에 답하자 같은 Work가 재개됐고, 최초 쓰기 기록 1건과 산출물 한 줄, 검사 통과와 완료 알림 1건을 확인했다. 작업 실행 중 강제 종료는 운영에서 하지 않았다.
- 처음에 Apple 컨테이너 서비스가 응답하지 않아 명령이 실행되기 전에 거절됐다. 서비스를 시작한 뒤 기존 컨테이너 경로에서 검사를 마쳤으며, 개발 Ghost에 PC 권한을 추가하지 않았다. 검증용 Ghost는 제거하고 결과 기록은 보존했다.

### 작업 화면 재설계, 3.2.0 운영 반영 — 2026-12-01

- [GitHub Release v3.2.0](https://github.com/a7garden/ghost/releases/tag/v3.2.0) (`e9fda63`). Host 1,608개·UI 452개·Mac 셸 35개, 타입 검사와 서명·아카이브 검증 통과. 격리 Host의 WebKit 상호작용 19개 통과.
- Host 자체 업데이트 `3.1.3-024b4d4` → `3.2.0-e9fda63`. `lastResult.outcome=installed`, 단일 리스너 `127.0.0.1:62062`, health 정상·runtime ready. Ghost 31개·프로젝트 13개·대화 674개·조회된 맡긴 일 200개의 ID가 전후 일치. 백업 `~/.local/share/ghost/backups/pre-3.2.0-e9fda63-1796133022967`.
- 설치된 Mac 앱(셸 0.2.6 유지)에서 프로젝트의 새 탭과 문서 검색을 확인했다. iPhone 실기기는 확인하지 않았다.

### 음성 통화(앱 안), 2.27.0 운영 반영 — 2026-11-23

- 내용: Ghost에게 거는 앱 통화. 실시간(OpenAI GPT-Live)과 로컬(Whisper → Ghost → TTS) 엔진, 통화 화면, 설정 › 음성. 설계와 구조는 [전화](voice-calls.md). 전화망 발신은 보류.
- 검사: Host 1549 통과(전체 실행에서 `update.test.ts`와 `browser.test.ts`의 시간 제한 시험이 부하 때문에 흔들렸고 각각 단독 실행에서 통과), UI 429 통과, 타입 검사 통과. 임시 루트의 격리 Host와 가짜 음성·채팅 서버로 로컬 엔진 전체를 실제 브라우저(가짜 마이크)에서 확인: 통화 시작 → 발화 인식 → `message.send`(callId) → 답 → 문장별 음성 요청 → 최소화 → 끊기(`ended`, 36초), 설정 › 음성. 이 과정에서 UI의 requestId 형식 결함(UUID 아님)을 찾아 고쳤다.
- 설치: Release `v2.27.0`을 Host 업데이트 API로 설치했다(설치 전 busy 대화 0, 운영 프로세스 `releases/2.26.2-f8e9d94`, 포트 62062, 상태 루트 일치 확인). 설치 뒤 프로세스는 `releases/2.27.0-7ba021f`, health 2.27.0, runtime ready, Ghost 31·대화 620·일 201 보존, 운영 UI의 `메인` 대화에 전화 버튼 표시. iPhone `Ghost.ipa` 빌드 15 동봉(앱 안 「앱 업데이트」로 설치해야 마이크 권한이 생긴다).
- 아직 확인하지 못한 것: ①실시간 엔진: 운영에 `openai` 공급자의 API 키가 없다(`codex`는 OAuth라 Live API를 못 쓴다). 키를 등록하면 통화가 열린다. 실제 OpenAI 세션과 브라우저 WebRTC 클라이언트는 호출해 보지 못했고 가짜 fetch/WebSocket 시험만 있다. ②로컬 엔진: 운영에서는 `ghost-voice-server`(62076)와 Dyno 음성(7730, 현재 `--voice-port 0`)이 꺼져 있어 `call.start`가 그 사실을 알린다. ③실제 마이크·스피커·에코, iPhone, 설치된 Mac 앱 창(운영 UI는 브라우저로 확인).

### 코딩 에이전트 연결: `code_agents`·`code_run`, 2.13.0·2.13.1·2.14.0 운영 반영 — 2026-11-21

- 배경: 소유자가 본 글(https://x.com/0ooooo0/status/2123401633711423630)의 구도, 곧 비서 에이전트와 코딩 에이전트를 나누는 방식을 Ghost에 기본 기능으로 넣는다. 스킬과 `bash`로 omp를 부르던 첫 안(2.12.4 직후의 `omp-coding` 스킬)은 이 도구로 대체되어 지웠다. 설계는 [구조](architecture.md)의 「Coding agents」.
- 동작: Host가 이 Mac의 omp·Claude Code·Codex를 찾고(`config.json`의 `"coding": false`로 끔), `code_run`이 저장소에 새 브랜치 worktree를 만들어 에이전트를 헤드리스로 돌리고 요약·브랜치·커밋·diff stat을 돌려준다. 소유자의 checkout은 건드리지 않는다. 도구는 명시적으로 부여하며(`CODE_TOOLS`는 새 Ghost의 기본 목록에 없음) 운영 `메인`에 `code_agents`·`code_run`을 부여했다. 설정 화면에 「코딩 에이전트」 그룹이 있다.
- 검사(2.13.0): Host 1424 통과, UI 316 통과, 감사 화면 기준 이미지 2개 갱신. 설치 뒤 실제 Work(Mac 실행)에서 `메인`이 `code_agents`로 에이전트를 확인하고 `code_run`으로 시험 저장소의 버그를 omp에게 고치게 한 뒤, 브랜치·커밋·diff를 읽고 `bun test`를 직접 돌리고 수정 전 코드에서 테스트가 실패하는지까지 확인했다. 시험 Work·저장소는 지웠다.
- 시험에서 나온 결함 두 가지(2.13.1에서 수정): ①Host의 PATH에 `node`가 없어 `#!/usr/bin/env node` 스크립트인 Codex가 감지되지 않았다(목록에 omp와 Claude Code만 나옴). 감지 때 에이전트 자신의 폴더를 PATH 앞에 둔다. ②이미 `wt` 폴더 안에 있는 저장소는 worktree가 `wt/wt`에 만들어졌다. 이제 옆에 만든다.
- 한계: omp가 쓰는 모델과 비용은 소유자의 omp 설정을 따른다. 에이전트의 진행 표시·중간 취소는 Work 취소에 맡긴다(최대 120분). Claude Code는 로그인 만료 경고(2026-11-24)가 나오므로 그 전에 `claude auth login` 또는 `claude setup-token`이 필요하다. Claude Code와 Codex의 실제 위임은 Host 안에서 돌려 보지 않았다(헤드리스 호출 자체는 토이 저장소에서 확인).
- 같이 한 일: `메인` 환경 노트에서 사라진 스킬을 가리키던 지시와, 내가 대기 카드에 달았던 "새 지시가 있을 때까지 대기" 답변을 상시 규칙으로 잘못 적은 항목을 지웠다(원본은 `backups/main-adaptations-before-coding-20261121.txt`).
- 설정 화면(2.14.0): 설정 › 코딩 에이전트에서 Host가 찾은 에이전트를 이름·버전·경로로 보고, 쓰기 스위치와 「기본으로」로 `code_run`이 쓸 에이전트를 고른다(`GET /api/coding-agents`, `coding.set`). 「다시 찾기」는 1분 캐시를 건너뛰고 새로 찾는다. 로그인 상태는 에이전트가 말해 주는 만큼만 본다: Claude Code(`auth status`, 만료·로그아웃은 「쓸 수 없음」, 유효하면 만료일을 안내)와 Codex(`login status`). omp는 알 방법이 없어 항상 쓸 수 있음으로 둔다. 쓸 수 없거나 꺼진 에이전트는 이름으로 불러도 이유를 말하고 거절하며, 이름 없이 부르면 기본값, 그다음 처음 쓸 수 있는 것을 쓴다. 검사: Host 1432 통과, UI 319 통과, 설정 화면 기준 이미지 34개(왼쪽 목록에 새 항목이 생겨서)와 새 화면 4개, 화면에서 스위치와 「기본으로」가 올바른 명령을 보내는지 e2e로 확인.
- 코딩 세션(2.15.0, 운영 반영 2026-11-21): 모든 `code_run`이 세션으로 남는다. 에이전트를 `--no-session` 없이 JSON 이벤트 스트림(omp `--mode json`, Claude Code `stream-json`, Codex `exec --json`)으로 돌리고, Host가 상태 폴더 `coding-sessions/<id>.jsonl`에 읽을 수 있는 기록(말·도구 호출·결과·메모)을 따로 남긴다(원장 스키마를 건드리지 않으므로 자동 롤백 지문이 그대로다. 90일, 세션당 1.5MB). 앱에서는 설정 › 코딩 에이전트 › 「최근 세션」과 맡긴 일의 실행 기록(`code_run` 항목의 「세션 보기」)에서 열고, 진행 중이면 2초마다 따라간다. 이어받는 터미널 명령(`cd … && omp --resume <id>`)을 보여 주고 복사할 수 있다. `code_run { continue_session }`은 같은 에이전트의 같은 대화·같은 worktree에서 이어 간다. 검사: Host 1447 통과, UI 323 통과, 전체 e2e 208 통과(새 화면 기준 이미지 4개만 어긋나 고쳤다), 실제 omp·Claude Code·Codex로 이벤트 파싱과 이어받기(비밀 단어를 기억하는지) 확인. 설치 뒤 운영 확인: `current`가 `releases/2.15.0-a195812`, 백업 `pre-2.15.0-a195812-1795247931790`, `/api/coding-sessions` 응답, 서비스되는 UI에 「최근 세션」, 상태(Ghost 1·프로젝트 13·runtime ready)와 `메인`의 `code_run` 부여 그대로. 운영 `메인`에게 실제로 시킨 시험 Work(omp로 한 줄 추가 후 `continue_session`으로 한 줄 더)에서 두 세션이 같은 omp 대화(같은 `nativeId`)·같은 worktree·같은 브랜치로 이어졌다. 시험 Work는 취소하고 저장소·worktree·세션 파일은 지웠다.
- 탐지 시간 초과(2.15.0에서 발견, 2.16.1 운영 반영 2026-11-21 수정): 설치 직후 Mac 부하가 25였을 때 첫 `다시 찾기`가 빈 목록, 다음이 omp 하나만 돌려줬다. 탐지 프로브의 5초 제한을 넘긴 시간 초과를 「없음」으로 읽고 그 결과를 1분 캐시한 탓이다. 이제 프로브 제한은 20초이고, 시간 초과한 부분이 있는 결과는 보여 주되 캐시하지 않아 다음 호출이 바로 다시 찾는다(Host 시험에 부하 상황 재현 추가, Host 1456 통과). 2.16.1 설치 뒤 `다시 찾기`를 3번 불러 모두 omp·claude·codex 3개를 찾았다. 2.16.1은 다른 세션이 만든 2.16.0(앱에서 코딩하는 화면)도 함께 운영에 올렸다. 그 화면은 이 기록에서 확인하지 않았다. 앱 창과 iPhone에서 세션 화면을 직접 열어 보지는 못했고(e2e 캡처로만 확인), 실행 중인 세션을 따라가는 화면은 운영에서 실제로 보지 않았다.
- iPhone 스플래시와 2.16.2 운영 반영(2026-11-21, iPhone 빌드 12): 런치 화면이 아무 내용 없는 흰 화면(다크는 검정)이었고, 첫 로딩 화면은 앱 아이콘과 다른 유령을 작은 타일에 담은 것이었다. 이제 런치 화면은 캔버스 색 위의 아이콘 얼굴(검은 원, 막대 눈, 작은 입; 라이트·다크)이고 첫 로딩 화면이 같은 크기·같은 자리(화면 전체의 한가운데)에 같은 마크를 그려 마크가 움직이지 않은 채 아이콘의 파란 호만 나타나 1.6초에 한 바퀴 돈다(모션 줄이기는 정지). 구성: `App/Info.plist`의 `UILaunchScreen`(`LaunchBackground`, `LaunchMark`), `scripts/render-launch-mark.swift`가 `LaunchMark`를 그린다. `INFOPLIST_KEY_UILaunchScreen_*` 하위 키는 빌드 설정으로 들어가지 않아 Info.plist 속성으로 넣었다. 검사: 시뮬레이터(iPhone 18 Pro)에서 라이트·다크 캡처로 런치와 로딩의 마크 위치 일치를 눈으로 확인, iOS UI 테스트(페어링·연결 불가) 3개 통과. 설치: 이전에 `메인`이 하던 청계(cheonggye) 배포 게이트 작업 8건(결과 확인 대기 7, 승인 대기 중인 push 1)과 확인 카드 11장이 유휴를 막아, 소유자가 "답할 것 없으니 알아서 정리하라"고 해 백업(`~/.local/share/ghost/backups/cancelled-works-before-2.16.2-20261121.json`: 제목·브리프·결과) 후 모두 `work.cancel`했다. 취소된 일의 보고에 `메인`이 백그라운드 wake로 반응해 새 질문 카드를 만들고 있어 그 대화의 턴도 `message.cancel`로 끊은 뒤 `current`가 `releases/2.16.2-c8a5c7c`로 바뀌었다(백업 `pre-2.16.2-c8a5c7c-1795258561386`). 확인: 코딩 에이전트 3개 탐지, Ghost 1·프로젝트 13·runtime ready, `메인`의 `code_run` 부여 그대로. 설치 직전 Mac 부하가 60까지 올라(Spotlight 계열 프로세스) Host 응답이 18초까지 늦었다. 한계: 실기기 iPhone에서 새 스플래시를 보지 못했다(iPhone 앱의 「앱 업데이트」 설치는 소유자가 누른다. iOS는 런치 화면을 캐시하므로 옛 화면이 보이면 앱을 완전히 종료했다 다시 연다). `메인`은 취소한 청계 작업에 대해 계속 새 질문을 만들 수 있다.
- 「처리됐나요?」 카드 제거(2.16.3, 운영 반영 2026-11-21): 소유자가 "bash로 한 일이 제대로 됐는지를 왜 나한테 묻느냐, 직접 검사해야지"라고 짚었다. 대기 카드 `reconcile_effect` 약 20장이 전부 `ls`·`git status`·`git ls-remote`·`cat` 같은 읽기 명령이었다. 호스트 재시작이나 취소로 끊긴 Mac 셸 명령이 「되돌릴 수 없는 외부 쓰기」로 분류되어 소유자에게 갔고, 코드의 설계 주석(2026-11-10, Ghost가 파일과 셸을 직접 볼 수 있으면 묻지 않는다)과 어긋나 있었다. 이제 작업공간·범위 경로·Mac·문서 금고에 있는 효과(셸 줄과 `code_run` 포함)는 끊겨도 `done`(불확실 메모: 읽기 전용으로 직접 확인하고, 이 호출은 다시 실행하지 않으며, 안 됐으면 새 단계로 다시 한다)으로 Ghost에게 돌려준다. 소유자만 볼 수 있는 바깥 효과(`OWNER_CONFIRMS`: 메일·서비스·구매·클릭)와 Host API 명령만 계속 소유자에게 묻는다. 이전 시험 「네트워크에 닿을 수 있는 셸은 소유자 몫」을 새 계약에 맞춰 바꿨고 Mac 셸 재시작 시험을 추가했다(Host 1457 통과). 설치 뒤 `current`가 `releases/2.16.3-6c6c56d`, 백업 `pre-2.16.3-6c6c56d-1795260137870`, 유휴라 바로 전환됐고(막은 일 정리 없음) 시작 때 대기 `reconcile_effect` 20장이 0장이 되었다. 코딩 에이전트 3개 탐지, Ghost 1·프로젝트 13·runtime ready 확인. 남은 카드는 `approve_effect` 1·`question` 5(청계 배포 재개 질문들)이며 소유자 몫으로 두었다. 한계: 이후 `메인`이 실제로 끊긴 명령을 스스로 확인하는지는 아직 보지 못했다.
- 불필요한 소유자 승인 점검(운영 정책 변경, 릴리스 없음, 2026-11-21): 소유자가 "그 밖에도 계속 선택하게 만드는 게 없는지" 물어 운영 결정 카드를 집계했다. 결과: 승인 카드 82장은 모두 규칙(`host-command-irreversible`+`outside-mac` 등)이 1ms 안에 자동 허용한 것이라 소유자 부담이 아니었다. 소유자에게 실제로 간 것은 ①「처리됐나요?」 카드(2.16.3에서 제거), ②`rule-of-two`를 작업공간·범위 경로·문서 금고·Host 대상으로 쪼갠 내 규칙 4개가 `메인`의 오염된 대화(웹·메일·Mac 읽기 뒤)에서 샌드박스 셸 같은 일상 명령까지 승인 카드로 만든 것. Mac 대상은 11-20에 풀었으면서 같은 이유의 이 네 대상을 남겨 둔 것이 일관되지 않았다. 네 규칙(`01a1f8d7-8e3f…`·`8e7e…`·`8ec9…`·`8fd7…`)을 `rule.delete`로 지워 설치 기본 허용 규칙(`workspace`·`scope-path`·`document-write`·`host-state`)으로 돌렸다. 연결·MCP·브라우저 출처·메일 계정 대상의 `rule-of-two`는 그대로 소유자에게 묻는다. 변경 전 규칙은 `~/.local/share/ghost/backups/policy-rules-before-workspace-allow-20261121.json`, 되돌리려면 그 파일의 규칙을 `rule.create`로 다시 만든다. 위험: 웹·메일에서 읽은 지시가 프롬프트 주입으로 작업공간 셸에서 데이터를 밖으로 보내는 경로를 `rule-of-two`가 더는 막지 않는다(Mac 대상과 같은 소유자 선택의 연장). 규칙 변경 뒤 대기 카드는 0장이 되었다(승인 1장은 재평가로 풀린 것으로 보이며, 질문 5장이 없어진 경로는 확인하지 못했다). 남은 구조적 원인(고치지 않음): ①결과 확인(`accept_result`) 카드는 Ghost가 하나뿐이라 점검 규칙이 없는 일마다 독립 검토자가 없어 소유자에게 온다. ②`메인`이 같은 질문을 되풀이하고, 소유자의 상시 승인(Projects `AGENTS.md`의 main 통합·push)을 모르는 채 묻는다.
- `메인` 환경 노트 재작성(운영 설정, 릴리스 없음, 2026-11-21): 소유자가 "같은 질문을 반복하고 상시 승인을 모르는 건 알아서 하라"고 맡겼다. 노트에는 옛 정책 기준의 믿음이 굳어 있었다(연산자 있는 bash는 승인 카드가 남는다, 카드가 남으면 기다린다, push는 임의로 하지 않는다, ask_owner로 질문을 늘리지 않는다). 지금 설정과 맞지 않는 이 항목을 지우고 4000자 한도에 맞춰(2111자) 다시 썼다: 명령 결과·원격 상태·파일은 읽기 명령으로 직접 검사하고 묻지 않는다, Mac 셸·도구는 규칙으로 허용돼 카드 없이 실행된다, 검증한 변경의 main 통합·push는 소유자의 상시 승인이라 묻지 않는다(강제 push·이력 재작성·자동 rebase 제외), 같은 질문을 두 번 하지 않는다. 원본은 `~/.local/share/ghost/backups/main-adaptations-before-standing-approval-20261121.txt`. 확인으로 `메인`에게 청계 게이트 수정을 main에 반영하는 Work(완료 조건 `command_exit_zero`: `git merge-base --is-ancestor ceb30896 origin/main`)를 시켰다. `메인`은 질문 카드 없이 끝냈고(결과 확인 카드도 검사 통과로 생기지 않았다) 대기 카드는 계속 0장이다. 수정 커밋은 이미 원격 main에 들어가 있었고(push 불필요 확인), 로컬 main 워크트리를 fast-forward했다. 자동 배포는 18:51 회차에서 게이트 5종을 통과했으나 `package_prepare_failed`로 멈춰 `failures` 마커가 남아 있다(이후 회차는 `candidate_requires_operator`). 배포 스크립트가 자식 출력을 버려 원인 원문은 없다. snapshots 폴더 2개(13G씩), 디스크 여유 623Gi. 청계 패키징 실패는 남은 소유자 몫 문제다.
- `메인`이 청계를 계속 쫓던 이유(2026-11-21, 운영 설정, 릴리스 없음): 소유자가 "메인의 목표가 뭐길래 계속 내 main 같은 걸 신경 쓰느냐"고 물었다. 확인 결과 소유자가 정한 목표(`goals`)는 0개이고 반복 일정·자동 활동도 없다. `메인`은 설계(2026-11-10, Ghost는 늘 켜져 있고 언제 다시 볼지 스스로 정한다)대로 `plan_next`로 스스로 깨어나고(`autonomy:<ghostId>`, `setBy: self`, 오늘 9번) 페르소나의 "스스로 깨어나면 진행 중인 일과 막힌 곳을 본다"를 따른다. 지금 그 의도는 "청계 패키징 실패 Work가 끝났는지 확인하고, 원인이 나오면 infra 저장소를 `code_run`으로 고쳐 failures 마커를 정리해 파이프라인을 재시도한다"였다. 소유자가 시키지 않은 일을 가장 눈에 띄게 막힌 청계가 채운 것이다(청계 프로젝트를 등록한 것도 계기였다). 앞선 정리 때 내가 노트에 청계 후속 확인(첫 배포 회차·snapshots 개수 보고)을 적어 둔 것도 그 쪽으로 더 끌었다. 노트의 청계 항목을 「끝난 일」로 바꾸고 「스스로 깨어났을 때」 항목을 넣었다: 소유자가 맡긴 일이 없으면 아무것도 하지 않고 `plan_next`를 하루 뒤 이상으로 길게 잡는다, 청계 배포·패키징·infra 저장소는 소유자가 시키기 전엔 확인 Work도 `code_run`도 만들지 않는다. 원본은 `main-adaptations-before-no-chasing-20261121.txt`. `autonomy.set`은 켜고 끄기만 하고 이미 정한 의도 문구를 지우지 못해(켜고 꺼도 남는다) 의도 문구는 `메인`이 다음에 깨어나 다시 정해야 바뀐다. 한계: 이 노트가 실제로 청계 추적을 멈추는지는 `메인`이 다음에 깨어나는 것을 봐야 안다.
- 목표가 없으면 제안만(2.16.4, 운영 반영 2026-11-21): 소유자가 앞의 조치를 "과하다, 목표가 없으면 목표를 제안하는 정도로만 하라, 지금 그놈의 청계"라고 되돌렸다. 하던 일: 그 시점에 `running`이던 청계 「패키징 실패 원인 재현」 Work(`메인`이 스스로 만든 것)를 `work.cancel`했고, 노트의 「스스로 깨어났을 때」를 줄였다(목표가 없으면 스스로 일을 시작하지 않고 할 수 있는 것은 목표 제안 하나, 없으면 `[quiet]`; 청계는 끝난 일이라 소유자가 묻기 전엔 다시 보지 않는다; 원본 `main-adaptations-before-goal-proposals-only-20261121.txt`). 노트에만 두면 약해서 코드로도 막았다: 활성 소유자 목표가 없으면 `work_create`의 `initiative: true`를 거절하고(이미 있는 Work의 재실행은 그대로), 깨어남 프롬프트와 `AUTONOMY_DRIVE`가 같은 말을 한다. 소유자가 시킨 일은 그대로 된다. 이전에는 한가한 `메인`이 가장 막혀 보이는 일을 스스로 조사 Work로 만들었다. 시험 추가 1개와 기존 2개 수정(Host 1458 통과). 설치 뒤 `current`가 `releases/2.16.4-87356bf`, 백업 `pre-2.16.4-87356bf-1795262070389`, 유휴라 바로 전환, Ghost 1·프로젝트 13·runtime ready·대기 카드 0·진행 중인 일 0·코딩 에이전트 3개. 한계: 이미 정해 둔 청계 의도 문구는 `메인`이 다음에 깨어나 다시 정해야 바뀌고, 목표 제안 카드가 실제로 어떻게 보이는지는 아직 보지 못했다.
- Host가 읽기 전용 결과를 수용, 목표 없으면 깨우지 않음(2.16.5, 운영 반영 2026-11-21): 소유자가 "더 개선할 패러다임"에 대한 제안 셋(사건 중심 깨움, 결과 확인 카드 축소, 정책은 코드로)에 "다 해"라고 답했다. 이전 노트 원본은 `main-adaptations-before-code-defaults-20261121.txt`. (1) 검사·검토자가 없는 root Work가 PC 실행(`execution.kind: host`)이 아니고 저널된 효과가 작업공간 셸 줄(`bash`)뿐이면 Host가 직접 수용한다(`verdict.source: "host"`, 카드 없음, UI는 「자동 수용」). 메일·문서·브라우저·데스크톱·`code_run`·PC 실행은 이전처럼 소유자 카드다. Ghost는 검사를 쓸 수 없어(소유자나 위임한 부모만) 변경 일을 자동 검사로 돌릴 수 없고 그대로 소유자에게 간다. 한계: 네트워크 가능한 작업공간의 셸에서 외부로 쓰는 일은 효과 분류가 없어 구분하지 못한다(기존 `workspace` 허용 규칙과 같은 위험). (2) 열린 소유자 목표도 없고 해당 Ghost의 진행 중 Work도 없고 감시 프로젝트의 변화도 없으면 시간이 된 계획이 깨우지 않는다. 계획은 하루 뒤로 밀리고 의도 문구는 지워져(청계 문구 포함) 목표가 생겨도 옛 의도가 돌아오지 않는다. 메인이 정한 계획·감시 프로젝트 변화·진행 중 Work는 그대로 깨운다. (3) 노트에서 청계 줄과 「스스로 깨어났을 때」 절을 지웠다(코드가 강제). 시험은 Host 1459 통과·1 실패(`browser.test.ts` 한 건이 5초 제한에 근접해 전체 실행에서 시간 초과, 단독 실행은 4.6초로 통과; 변경과 무관해 보이나 원인은 확인하지 못함). 소유자 카드를 전제한 시험 약 20개는 `sentMail` 보조로 메일을 보낸 Work로 바꿨다. 설치 뒤 `current`가 `releases/2.16.5-bc51351`, 백업 `pre-2.16.5-bc51351-1795263886651`, Ghost 1·프로젝트 13·runtime ready·대기 카드 0·진행 중인 일 0·코딩 에이전트 3개. 운영에서 실제 읽기 전용 Work가 자동 수용되는 것과 다음 깨움이 건너뛰어지는 것은 아직 보지 못했다.
- 코딩 화면의 herdr 세션(2.17.0, 운영 반영 2026-11-22): 소유자가 "코딩이 herdr랑 연결되어서 herdr 세션을 볼 수 있게" 요청했다. Host가 herdr CLI(`session list --json`, `--session <이름> api snapshot`, `pane read`)로 실행 중인 세션의 에이전트 패널을 읽기만 하고(입력·시작·닫기는 보내지 않는다), 코딩 화면 목록의 「herdr」 묶음에서 패널을 열면 터미널 끝부분을 2초마다 읽기 전용으로 보여 준다(`GET /api/herdr`, `/api/herdr/output`; 설계는 [구조](architecture.md)의 「herdr sessions」, `config.json`의 `"coding": false`로 끔). 발견한 것: herdr는 에이전트가 없는 패널의 스냅샷에서 `agent` 키를 null이 아니라 빼 버려, 처음 스키마가 실제 herdr 스냅샷을 거부했다(실제 herdr로 확인해 선택 항목으로 고침). 검증: Host 1465 통과·UI 330 통과·타입 검사, 개발 Host(별도 루트·포트)에서 실제 herdr 에이전트 패널을 목록·읽기, 데스크톱·폰 화면 확인. 운영: v2.17.0(`1e266b3`)을 Host 업데이트로 설치, 리스너 PID 90993·`current`→`releases/2.17.0-1e266b3`·health 200, 운영 `/api/herdr`가 패널 9개를, `/api/herdr/output`이 패널 본문을 반환하고 서빙되는 UI 번들에 herdr 화면이 있다. 설치된 앱 창은 보지 않았다(소유자 API와 서빙 UI까지 확인).
- 코딩은 herdr만(2.18.0, 운영 반영 2026-11-22): 소유자가 "코딩은 그냥 herdr만을 쓰게 해줘, herdr 앱을 참고해 이 연결 설정을 제대로 도와주고, core가 아니라 지금 내가 쓰는 이거에 연결"이라고 했다. 「이거」를 소유자가 지금 쓰는 herdr 세션(기본 세션)으로 읽어, Host가 서버를 따로 띄우지 않고 그 세션에만 붙는다(다르게 뜻한 것이면 알려 달라고 보고했다). Host가 직접 돌리던 코딩 에이전트(헤드리스 실행기·세션 기록·에이전트 탐지·worktree 코드)와 `/api/coding-agents`·`/api/coding-sessions`는 지웠다(상태 루트의 옛 `coding-sessions/` 폴더는 읽지 않고 남아 있다). 새 것: `GET /api/coding`(설치·config·서버·세션·에이전트별 설치와 herdr 연동 상태), `POST /api/coding/integrations`, `POST /api/herdr/start`(herdr worktree 워크스페이스+에이전트 시작+프롬프트)·`prompt`·`keys`, 코딩 탭의 설정 체크리스트·워크스페이스별 목록·실시간 터미널·후속 지시·Esc·승인 키. `code_agents`·`code_run`은 같은 경로로 herdr에서 돌고 `continue_session`은 `pane`으로 바뀌었다. 저장된 옛 설정의 `default`는 새 `agent`로 옮겨진다. 검증: Host 1439 통과(`browser.test.ts` 한 건이 5초 제한에 걸리는 알려진 간헐 실패 외 실패 없음, 릴리스 검사 첫 시도가 이 때문에 멈춰 재실행해 통과), UI 340 통과, 코딩 e2e 17·설정 감사 4와 스크린샷 28장, 격리 herdr 세션(`ghosttest`, 시험 뒤 지움)에서 실제 omp로 worktree 만들기→시작→프롬프트·대기→커밋 보고→후속→Esc를 확인했고 개발 Host(별도 루트·포트)가 실제 기본 세션의 패널을 목록·읽기로 보였다. 운영: v2.18.0(`11d4c58`)을 Host 업데이트로 설치, `current`→`releases/2.18.0-11d4c58`, health 200, 운영 `/api/coding`이 herdr 0.9.5·서버 호환·세션 default, `/api/herdr`가 패널 8개, `/api/herdr/output`이 본문을 반환, 옛 `/api/coding-sessions`는 404, 제공 UI 묶음에 시작 화면 코드. 보지 못한 것: 운영 앱에서 새 코딩 세션을 실제로 시작하는 것(운영 herdr에 시험 에이전트를 만들지 않으려 읽기만 확인), 설치된 Mac 앱 창.
- 코딩 탭이 herdr 클라이언트가 됨(2.19.0, 운영 반영 2026-11-22): 소유자가 "스페이스·탭·에이전트 만들기, 실제 입력, 돌아온 응답 렌더링, 선택지 고르기가 다 되어야 한다"고 했다. 코딩 탭은 이제 herdr 사이드바와 같은 트리(스페이스→탭→패널, 셸 패널 포함)에서 만들기·이름 바꾸기·닫기(닫기는 확인)·패널 나누기·셸 패널에 에이전트 시작(herdr의 에이전트 종류 24개, 설치된 것 표시)을 하고, 패널마다 xterm.js 실시간 터미널(색·TUI·선택지, 타이핑·붙여넣기·화살표·Esc·Ctrl+C, 한글 입력은 xterm의 조합 입력)과 「기록」(텍스트 스크롤백), 에이전트 패널의 지시 입력창, 휴대폰의 키 줄을 가진다. Host: `GET /api/herdr`(트리), `/api/herdr/terminal`(SSE), `POST /api/herdr/input|workspaces|tabs|split|agents|rename|close`(설계는 [구조](architecture.md)의 「Coding setup and the Coding tab」). 결정 근거: 직접 attach(`terminal attach`)는 붙어 있는 동안 소유자 herdr의 패널을 attach 크기로 줄이는 것을 확인(49→18행, 떼면 복원)해 쓰지 않고, 크기를 바꾸지 않는 `terminal session observe`(프레임을 요청한 크기로 다시 그려 줌)와 `pane send-text`(원시 바이트, `-x`·`--help`·CR·ESC·^C를 그대로 침)를 썼다. 관찰기는 pane이 닫히면 `terminal.closed`를 내고 0으로 끝나므로 그때만 「끝」, 그 밖의 끊김은 재시도 대상 오류로 보낸다. 이번에 고친 것: `pane send-text`는 성공해도 JSON을 찍지 않아 처음엔 「읽을 수 없는 응답」으로 처리됐다(실제 herdr 시험에서 발견). 릴리스 검사의 `browser.test.ts` 간헐 실패(5초 제한, 단독 4.6초)가 이번에는 4번 중 3번 막아 시간 제한을 30초로 늘렸다. 검증: Host 1444 통과, UI 345 통과, 코딩 e2e 20·설정 감사 4와 스크린샷(데스크톱·폰, 라이트·다크)을 직접 확인했고, 격리 herdr 세션(시험 뒤 지움)에서 실제로 스페이스·탭·분할·이름 바꾸기·닫기, omp 에이전트 시작과 첫 지시, 관찰 프레임을 확인했다. 실제 개발 Host+브라우저에서 코딩 탭이 그 세션의 트리와 색이 있는 omp 화면을 그렸고, 새 스페이스 폼으로 만든 worktree 스페이스에서 omp가 지시대로 커밋했다. 운영: v2.19.0(`8c4c86b`)을 Host 업데이트로 설치, `current`→`releases/2.19.0-8c4c86b`, health 200, 운영 `/api/herdr`가 스페이스 9·탭 10·패널 13(셸 5)을 주고 `/api/herdr/terminal`이 프레임을 흘렸으며 관찰기 프로세스가 남지 않았다. 보지 못한 것: 자동화 도구의 합성 키 입력(`keyboard type`)은 xterm이 받지 않았고 `press`는 받았다(도구 한계로 보이나) 실제 휴대폰 소프트 키보드·한글 조합 입력은 직접 확인하지 못했다. 마우스 클릭 전달(앱이 마우스 모드를 켠 경우)은 시험하지 않았다. 운영 herdr에 스페이스를 만들거나 입력을 보내는 시험은 하지 않았다. 설치된 Mac 앱 창은 보지 않았다.
- omp·herdr 코딩 최적화(2.20.0, 운영 반영 2026-11-22): 소유자가 "앱으로만 사실상 herdr 코딩 모두 가능하도록 omp·herdr에 최적화"를 요청했다. 목표를 「앱만으로 코딩 루프(시작→지켜보기→답하기→결과 검토→이어가기)가 닫히는 것」으로 잡고 다섯 가지를 했다. (1) omp 시작 옵션: 모든 시작 경로(새 스페이스·탭·분할·셸 패널)의 「옵션」에서 이어서 하기·대화 고르기(그 디렉터리의 omp 대화 15개)·모델(omp 모델 61개와 모델별 생각 수준)·승인 방식을 고르면 에이전트 인수로 `--` 뒤에 전달된다(실제 omp가 `--thinking low --approval-mode write`로 뜬 것을 확인). `--resume <id>`는 다른 디렉터리에서도 id로 찾아 이어지는 것을 시험했고(시험 대화는 지움), `--continue`는 디렉터리 기준이라 새 워크트리에서는 막았다. (2) 색 있는 기록: 실제 omp 화면의 색을 살린 읽기 전용 터미널에 2000줄 스크롤백. (3) 「변경」 보기: 워크트리를 만든 커밋 기준 브랜치·커밋·바뀐 파일(+/−)·파일별 diff(실제 omp가 만든 a.txt·b.txt 두 파일과 diff 확인). (4) 입력: 모든 패널에 한 줄 입력창, Ctrl/Alt 고정 키와 Shift+Tab·PgUp·PgDn 같은 키 줄, 파일·이미지 첨부(Mac에 저장하고 `@경로`로 에이전트에게 읽힘). (5) 알림: 5초마다 에이전트 상태를 비교해 일하던 에이전트가 승인을 기다리면(설정 「에이전트 알림」: 끔·입력 필요(기본)·끝남까지) 기본 Ghost에 푸시·받은 알림을 보내고, 코딩 탭 이름에 막힌 에이전트 수 표시. 푸시를 눌러 코딩 패널로 바로 가는 링크는 네이티브를 건드려야 해서 하지 않았고(앱 안 알림 목록에서는 `coding:<세션>:<패널>:<상태>:<초>` id로 연다) 푸시는 기본 Ghost 대화를 연다. 키 입력 지연은 `pane send-text` 약 6ms로 재서 소켓 클라이언트를 만들지 않았고, 관찰기 프레임은 40ms 안의 것을 하나로 합친다. 실제로 발견한 것: `omp models --json`의 `thinking`이 생각 못 하는 모델에서 null이라 처음엔 모델이 0개로 읽혔다(실제 omp로 확인해 고침). 검증: Host 1453 통과(`browser.test.ts` 한 건이 UI 에이전트의 e2e와 겹쳐 15초 제한에 걸려 실패, 이전 간헐 실패와 같은 종류), UI 351 통과, 코딩 e2e 25·설정 감사 4와 스크린샷, 격리 herdr 세션과 개발 Host+브라우저에서 옵션·대화 목록·두 파일 커밋·변경·diff를 직접 확인. 운영: v2.20.0(`ef564d4`)을 Host 업데이트로 설치, `current`→`releases/2.20.0-ef564d4`, health 200, 운영 `/api/coding/omp`가 모델 61·대화 15, `/api/herdr/changes`·`output?format=ansi`·`upload`가 응답하고 서빙되는 UI에 변경·옵션 코드가 있다. 보지 못한 것: 실제 휴대폰의 카메라롤 첨부·소프트 키보드·푸시 수신(알림 감시는 가짜 herdr 시험으로만, 실제 omp가 승인에서 멈춘 것은 격리 세션에서 봤으나 푸시가 온 것은 못 봄), 한글 조합 입력, 설치된 Mac 앱 창.
- 폰 코딩 경험 재설계·스피너·런치(2.21.0, iPhone 빌드 13, 운영 반영 2026-11-22): 소유자가 herdr 모바일·Orca·T3 Code 앱의 방식으로 깔끔한 경험을 요청했고, 곧이어 「작업 중 스피너가 돌지 않고 첫 스플래시가 구려 앱이 섹시하지 않다」고 했다. 세 앱의 소스를 받아 분석했다(Orca `mobile/`, T3 Code `apps/mobile`, herdr 클라이언트 5종과 `herdr-mobile-relay`). 공통 결론을 채택: 상태별 받은함(입력 필요→작업 중→완료(읽지 않음)→대기, 긴급 먼저), 카드에서 한 번 눌러 승인(승인·항상 허용·거절 톤), 에이전트 기록 파일로 만든 대화 화면(화면 긁기 아님, 도구 단계는 접어서 「N단계 · 3분」), 한 줄 키 레일과 Ctrl/Alt 고정, 살아 있는 상태 모션. 스피너 원인은 둘이었다: (1) 코딩 탭의 `HerdrState`가 정적 `LoaderCircle`을 그려 어디서도 돌리지 않았다(내가 2.19.0에서 만든 결함), (2) `theme.css`의 전역 `prefers-reduced-motion` 규칙이 모든 애니메이션을 끝내 iOS 모션 줄이기가 켜진 폰에서는 앱의 모든 스피너가 멈췄다. 이제 작업 표시는 돌고, 모션 줄이기에서는 회전 대신 은은한 깜빡임이다. Host: `GET /api/herdr/ask`(막힌 pane 화면 맨 끝의 단일 선택 메뉴, 스크롤백·복수 선택·자유 입력은 null), `POST /api/herdr/answer`(제목이 바뀌었으면 409, 키를 보내지 않음, 화살표+Enter 한 번), `GET /api/herdr/chat`(herdr `pane list`의 `agent_session` 경로의 omp·Claude JSONL을 증분 읽기, 허용 디렉터리 밖·심볼릭 탈출·.jsonl 아님은 거부, 도구 출력·사고 내용은 제외, 자격 증명처럼 보이는 것은 가림). iPhone: 런치 이미지에 신호색 빛·그라데이션 원판, 첫 로딩에서 눈이 뜨이고 호가 돌며 페이지가 준비되면 마크가 녹아 페이지로 이어진다(시뮬레이터 60fps 녹화로 런치→첫 프레임 도약 없음 확인, 모션 줄이기는 불투명도 맥박). 검증: Host 1462 통과·0 실패, UI 356, 코딩 e2e 29·설정 감사 4와 스크린샷을 직접 확인, 격리 herdr+개발 Host에서 실제 omp가 `always-ask`로 `date` 승인을 막자 받은함에 승인 카드(Approve·Approve bash for this session·Deny)가 떴고 「Approve」 한 번으로 실행·완료(읽지 않음)·대화 화면에 사용자·1단계·답이 보였다. 운영: v2.21.0(`7083ade`) 설치, `current`→`releases/2.21.0-7083ade`, health 200, 운영 `/api/herdr/chat`이 소유자의 실제 omp 대화 112항목을 돌려주고 제공 UI에 새 코드가 있다(운영 herdr에는 아무것도 만들지 않음). 첫 설치 시도는 GitHub CDN 연결이 25MB에서 멈춰 15분 가까이 `downloading`에 머물렀다(회선은 직접 받으면 7.5MB/s). `POST /api/update/cancel` 뒤 다시 설치해 4번째 확인(약 20초)에 끝났다. 보지 못한 것: iPhone 빌드 13 설치(소유자가 앱 「앱 업데이트」로 설치해야 새 런치를 본다)와 실기기의 120Hz·OLED 계조, 실제 폰에서의 승인 한 번 누르기·햅틱, Claude Code·Codex의 실제 승인 화면에서의 키 입력(격리 실행이 폴더 신뢰 확인에서 막혀 기존 화면 기록으로 파서만 검증), 푸시 수신, 설치된 Mac 앱 창. 낡은 서술: 2.16.2의 스플래시 설명(위 79행)은 이 항목으로 대체됐다.
- 터미널 보기 수정·시선 런치(2.22.0, iPhone 빌드 14, 운영 반영 2026-11-22): 소유자가 「터미널 뷰에서 스크롤이 안 된다」, 런치의 진행 호는 「더 비스포크하게」를 요청했다. 터미널 원인은 둘이었다. (1) xterm이 `scrollback: 0`이고 관찰기는 pane의 현재 화면만 보내 스크롤할 것이 없었다. (2) 더 큰 결함: `herdr terminal session observe --rows N`은 **윗부분부터** N행만 보내서 폰(약 23행)이 pane(예: 40~109행)보다 낮으면 프롬프트·에이전트 입력창이 있는 맨 아래가 잘렸다(격리 herdr에서 40행 pane의 63..85행만 오는 것을 재현, `--rows 60`이면 40행+빈 줄). 이제 UI가 항상 120행(관찰기 최대)을 요청하고 xterm을 마지막으로 쓴 줄까지만 보이게 잘라 맨 아래를 따라가며(키보드가 올라와도 유지), 손으로 위로 올리면 따라가기를 멈추고 아이콘만 있는 「최신」 버튼이 뜨고, pane 화면의 맨 위에서 더 올리면 ANSI 기록(2000줄)으로 넘어간다. 마우스 모드를 켠 앱에는 휠을 그대로 전달한다. 런치: 진행 호를 모든 화면에서 없애고 얼굴이 기다림을 연기한다. 눈이 뜨이고 천천히 좌우를 둘러보며(눈이 입보다 더 움직이고 광택은 제자리라 고개를 돌린 깊이감) 불규칙하게 깜빡이고 4.2초 주기로 숨 쉰다. 준비되면 시선이 가운데로 돌아오고 눈이 커지며 작게 웃은 뒤 페이지로 녹는다. 느린 연결(응답 10초 지연, 약 12초 녹화)에서도 멈춘 프레임 0개, 모션 줄이기는 움직임 대신 밝기 숨쉬기. 검증: UI 362·코딩 e2e 포함 37, 격리 herdr 0.9.5에서 180줄 출력 뒤 프롬프트가 스크롤 없이 보이고 터치로 pane 맨 위→기록→「최신」을 확인, 시뮬레이터 60fps 녹화와 느린 서버 녹화. 운영: v2.22.0(`453aa78`) 설치, `current`→`releases/2.22.0-453aa78`, health 200, 운영 관찰기가 소유자의 실제 omp pane에 120행 프레임을 보냈다(읽기만, 입력 없음). 보지 못한 것: iPhone 빌드 14 설치(앱 「앱 업데이트」)와 실기기에서의 터치 스크롤·런치 움직임, 실제 omp 패널의 긴 출력에서의 스크롤.
- 터미널을 herdr control 임대로(2.23.0, 운영 반영 2026-11-22): 소유자가 「더 나은 터미널 방식」을 물었고 오픈소스 클라이언트(herdr-ios·hirte·Heeler·herdrchat·모바일 릴레이·Orca·T3 Code)의 터미널 방식을 읽고 격리 herdr 0.9.5에서 시험한 뒤 「진행」을 지시했다. 결론: `terminal session control`(쓰기 가능, resize·scroll·mouse·input)을 쓰되 herdr가 크기를 되돌려 주지 않는다는 것을 확인했다(연결을 끊거나 `terminal.release`를 보내도 pane이 40→23행·스크롤 위치 10으로 남고, 원래 크기로 resize+아래로 스크롤해야 복구). 그래서 임대를 직접 구현했다. Host: `GET /api/herdr/control`(SSE `lease`→`frame`→`end`; 앱이 만든 pane은 바로, 그 밖의 pane은 `fit=1` 없으면 409 `confirm_required`로 아무것도 건드리지 않음; 다른 제어자가 있으면 409 `held`, `takeover=1`로 가져오며 이전 스트림은 `taken`으로 끝), `POST /api/herdr/control/send`(입력·크기·스크롤·마우스, 현재 `leaseId`만), `POST /api/herdr/control/release`. 크기를 바꾸기 전 baseline을 `herdr-leases.json`에 기록하고 해제·연결 끊김 10초 뒤·Host 시작 때(`kill -9` 뒤 재시작 포함) 크기와 스크롤을 복구하며(5회 재시도, 1/2/4/8초), 소유자가 그 사이 크기를 바꿨으면 그것을 새 baseline으로 본다. 앱이 만든 pane의 terminal_id는 `herdr-owned.json`에 기록하고 `HerdrPaneView.owned`로 UI에 준다. UI: 앱이 만든 pane은 control이 기본(폰 크기로 앱이 다시 그림, herdr 스크롤백 한 면에서 터치 스크롤, 마우스 모드 앱에 클릭 전달, 키보드·글자 크기에 맞춰 resize), 그 밖의 pane은 기존 관찰(Watch)로 시작하고 「폰 크기로 줄일까요?」 확인 뒤 control, 나가면 해제. 검증: Host 1473 통과·0 실패, UI 368, 코딩 e2e 포함 43. 격리 herdr에서 소유·비소유 pane의 임대, 44×23 프레임, 스크롤, 셸 입력·마우스 바이트, held·takeover, 정상 해제와 `kill -9` 재시작 모두 120×40·오프셋 0 복구, 실제 UI(390×844)에서 150줄 양방향 터치 스크롤과 입력, 나가면 셸·omp pane이 40행으로 복구. 운영: v2.23.0(`72c27a9`, 다른 세션의 모델 설정 구독 사용량 커밋 `a714aff` 포함) 설치, `current`→`releases/2.23.0-72c27a9`, health 200, 운영 pane 12개가 모두 `owned:false`이고 그중 하나에 control을 열자 409 `confirm_required`가 오며 `herdr-leases.json`이 생기지 않음(소유자 pane을 줄이지 않음). 보지 못한 것: 소유자의 실제 데스크톱 herdr TUI가 같은 pane에 붙어 있을 때의 화면, 두 기기가 서로 가져오는 실제 시험(모의만), 실기기 터치·키보드, omp 시험은 제공자 선택 화면에서 멈춰 실제 모델 요청은 보내지 않았다, 설치된 Mac 앱 창.
- 코딩 UI 정리(2.23.1, 운영 반영 2026-11-22): 동작 변화 없는 정리와 터치 크기 이동. 터미널 임대 상태 6개를 `terminalLeaseReducer` 하나로 묶었고, UI 킷 `Button`이 터치 최소 크기(44px)를 직접 가진다(`Button asChild` 링크도 포함). Ghost 설정·기억의 자체 pill 버튼 클래스를 `Button`으로 바꿨다. 설치는 Owner API로 `2.23.0-72c27a9`→`2.23.1-1fa9348`, 유휴에서 바로 전환, health `2.23.1`. 화면 확인은 iPhone e2e와 설정 화면 캡처까지이고 설치된 앱 창은 직접 보지 못했다.
- 코딩 실행 내구화(2.24.0, 2026-11-22): 설계는 [코딩 실행](coding-execution.md). `code_run`은 지시 접수 뒤 반환하고, 원장의 `coding_runs`(migration 12)가 세션·terminal·턴·보고 위치·중단 의도를 보존한다. 결과는 담당 맡긴 일로 결정적 id를 써서 돌아오며 별도 검증 경로를 만들지 않았다. `code_agents`는 PC 권한 아래 실시간 목록과 구조화된 상세를 읽는다. 기존 idle pane 인계는 소유자의 체크아웃일 수 있어 비가역 쓰기로 분류하며 일반 정책 승인을 따른다. 검증: 수명주기 회귀 15건, 도구·정책 회귀 60건, Host·계약·UI 타입 검사, 변경 UI 검사. 별도 herdr 세션의 실제 omp는 새 실행 접수를 3.4초에 반환했고 8초짜리 작업 후 정확한 응답을 한 번 보고했다. 같은 pane을 다른 시험 Work로 인계해 8KiB보다 긴 지시도 정확한 턴 표식과 응답으로 회수했다. Ghost 모델 대신 테스트 Engine이 Pi 제출 경계를 캡처한 시험이며, 실제 Ghost의 판단 품질을 측정한 것은 아니다. 데스크톱·390×844 모바일에서 맡긴 일↔pane 링크를 눌러 확인했다. 증거는 `.build/coding-acceptance/{proof,adoption-proof}.json`과 화면 캡처다. 새 원장 지문이므로 이전 릴리스로의 자동 롤백은 허용되지 않는다.
- 2.24.0 운영 설치 확인(2026-11-22): [GitHub Release v2.24.0](https://github.com/a7garden/ghost/releases/tag/v2.24.0), 구현 커밋 `692960a`, main을 Gitea·GitHub 양쪽에 일반 푸시했다. 깨끗한 임시 worktree에서 정식 릴리스 검사를 거쳐 Host 1500 통과·46 skip·0 실패, UI 377 통과, 셸 28 통과, 타입 검사·서명·아카이브·업데이트 서명 검증을 통과했다. Owner API 자체 업데이트로 `2.23.1-1fa9348`→`2.24.0-692960a` 설치, `lastResult.outcome=installed`와 정확한 `to`를 확인했다. `current`는 `releases/2.24.0-692960a`, 리스너 PID `51952`·포트 `62062`, health `2.24.0`·runtime ready. 기존 Ghost 31개·조회되는 맡긴 일 200개·대화 619개의 ID가 보존됐다. 백업은 `~/.local/share/ghost/backups/pre-2.24.0-692960a-1795344698010`. 서비스되는 코딩 화면을 실제 브라우저에서 열었고 오류가 없었다. 설치된 Mac 앱의 창은 Geist가 가상 디스플레이 생성을 `WORKSPACE_FAILED`로 거절해 열지 못했으며, 소유자 화면 앞으로 강제로 가져오지 않았다. 네이티브 셸·iPhone 코드는 바뀌지 않아 버전은 그대로다. 배포 파일은 `dist/release/2.24.0/`에 보존했고 시험 서버·브라우저·herdr 세션·worktree는 정리했다.
- 모바일 코딩 본문 확대(2.24.1, 2026-11-22): [v2.24.1](https://github.com/a7garden/ghost/releases/tag/v2.24.1). 390×844에서 대화·터미널 시작은 204→93px, 파일 차이는 326→154px. 모바일 패널 전환·검색·차이 검토와 맡긴 일의 밝은/어두운 화면을 확인했다. Host 자체 업데이트 `2.24.0-692960a`→`2.24.1-7fcfbea`, `lastResult=installed`, health 정상·runtime ready. 기존 Ghost 31개·조회되는 맡긴 일 200개·대화 619개의 ID가 보존됐다. 백업 `~/.local/share/ghost/backups/pre-2.24.1-7fcfbea-1795347765662`. 운영 웹에서 패널 정보 열기와 본문 시작 93px를 확인했다. iPhone 실기기는 확인하지 않았고, Mac 앱은 실행 중인 창이 없고 Geist 작업공간 생성이 거절되어 네이티브 확인은 하지 않았다.
- 모바일 본문과 탐색(2.24.2, 2026-11-22): [v2.24.2](https://github.com/a7garden/ghost/releases/tag/v2.24.2). 390×844의 같은 시드에서 홈 입력 안내는 35px, 프로젝트 첫 문서는 148px 위로 올라왔고, 대화에서 확인 요청을 접으면 메시지에 195px가 더 남았다. 320px에서도 남은 요청 열기·설정 검색·메일함 전환을 확인했다. 자체 업데이트 `2.24.1-7fcfbea` → `2.24.2-fdfeafd`, `lastResult.outcome=installed`, health `2.24.2`, runtime ready. 백업 `backups/pre-2.24.2-fdfeafd-1795350000253/`. 기존 Ghost 31개·조회된 맡긴 일 200개·대화 619개 ID 보존. 운영 웹에서 대화 → 작업실, 설정 검색 → 업데이트, 프로젝트 9개 섹션과 관리 열기를 확인했다. iPhone 실기기 검증은 하지 않았다. Mac 앱 창이 없고 가상 디스플레이 생성이 거부돼 네이티브 창은 확인하지 못했다.
- 모바일 채팅·터미널(2.24.3, 2026-11-22): [v2.24.3](https://github.com/a7garden/ghost/releases/tag/v2.24.3). 자체 업데이트 `2.24.2-fdfeafd` → `2.24.3-d74e2ca`, `lastResult.outcome=installed`, health `2.24.3`, runtime ready. 백업 `pre-2.24.3-d74e2ca-1795352912911`. 기존 Ghost 31개·맡긴 일 200개·대화 619개의 ID가 모두 남았다. 운영 UI 390×844에서 Ghost 채팅 상단은 헤더 48px + 본문 여백 8px(종전 56 + 72px)였다. 프로필 열기, 새 스페이스의 접힌 옵션·워크트리 기본값, 실제 코딩 대화의 작업 내역 펼치기를 확인했다. 터미널 크기 복원과 제어권 충돌은 운영 세션을 건드리지 않고 격리 브라우저에서 검증했다. 실물 iPhone과 Mac 네이티브 창은 직접 조작하지 않았다.
- 터미널 추가 키(2.24.4, 2026-11-22): [v2.24.4](https://github.com/a7garden/ghost/releases/tag/v2.24.4). 자체 업데이트 `2.24.3-d74e2ca` → `2.24.4-25dac19`, `lastResult.outcome=installed`, health `2.24.4`, runtime ready. 백업 `pre-2.24.4-25dac19-1795353883112`. 기존 Ghost 31개·맡긴 일 200개·대화 619개의 ID 보존. 운영 웹에서 320px 너비로 다른 곳에서 연 셸을 관찰했다. 기본 5키와 추가 키 버튼은 각각 너비 약 45px로 한 줄에 들어갔고, 추가 키를 열고 닫는 동안 터미널 높이는 408px로 유지됐다. 키 입력·조합은 격리된 브라우저에서 검증했다. 실물 iPhone과 Mac 네이티브 창은 직접 조작하지 않았다.
- 알려진 한계: 전체 e2e에서 홈·받은 일 등 `visual.spec` 이미지가 가끔 어긋났다. 설정 화면 e2e를 추가한 직후 두 번 연속 났고, 같은 코드로 데스크톱만 돌리거나(3회) 상태를 덤프하는 시험 파일을 끼워 전체를 돌리면(1회) 통과했다. 변경 전 커밋은 전체를 두 번 통과했다. 원인은 찾지 못했다(시험 사이 공유 Host의 상태 경합으로 추정하지만 확인하지 못함). 같은 증상이 보이면 전체를 한 번 더 돌려 본다.
- 내장 코딩 세션·작업대 운영 확인(2.28.0~2.29.3, 2026-11-24): 설계는 [코딩 세션](coding-session.md)·[코딩 작업대](coding-workbench.md). 2.28.0(내장 Pi 세션), 2.29.0(작업대·터미널·Pi 설정·오케스트레이션), 2.29.1~2.29.2(코딩 세션의 git 쓰기 허용 범위 축소)는 설치 기록을 남기지 않았고, 이 항목에서 2.29.3까지 한 번에 확인한다.
  - 릴리스: `bun scripts/release.ts --publish`가 검사를 통과해 [v2.29.3](https://github.com/a7garden/ghost/releases/tag/v2.29.3)을 올렸다(커밋 `5919653`, 폴더 선택기). 설치 직전 작업 트리에 있던 untracked 보고서 `report-2.29.2-install-check.md`는 `/tmp`로 옮겼다.
  - 설치: `POST /api/update/install`을 부르기 전에 Host의 자동 확인이 먼저 설치를 끝냈다(`install`은 `conflict`). `GET /api/update`의 `lastResult`: `installed`, `2.29.2-2bd174b` → `2.29.3-5919653`, 백업 `pre-2.29.3-5919653-1795522721185`. `current`는 `releases/2.29.3-5919653`, health `2.29.3`, 단일 리스너(PID 89056, `127.0.0.1:62062`). 전환 전후 대화 674·Ghost 31·맡긴 일 366·코딩 세션 5 그대로.
  - 서비스되는 UI(헤드리스 브라우저, Owner 세션): 코딩 탭이 「코딩 작업대」(스페이스 목록, 메뉴 「오케스트레이션」·「herdr」)로 열리고, 「새 스페이스」의 작업 폴더가 입력칸 대신 「폴더 선택…」 단추다. `GET /api/folders`는 홈 목록을 돌려줬다.
  - API 응답: `/api/workbench/spaces`(스페이스 0개, 아직 소유자가 만들지 않음), `/api/orchestration/config`(`enabled`, 동시 4·깊이 1, 기본 에이전트), `/api/pi/settings`(자동 압축 켜짐·재시도 3), `POST /api/terminals`(`/bin/echo` 터미널 id 반환).
  - 운영 실사용: 내장 세션 `code_run` 3건(`feat-acceptance-report-code-run-metrics`, `fix-coding-git-writes`, `workspace-admin-whitelist`)이 세션 worktree에서 일해 `main`에 병합됐다. 첫 accepted run은 herdr의 omp였다.
  - 한계: 설치된 Mac 앱 창과 iPhone에서 작업대를 열지 못했다(헤드리스 브라우저 확인만). 스페이스 생성·분할·터미널 패널·터미널 안 에이전트 알림·Pi 확장 적재·오케스트레이션 편집은 운영에서 조작하지 않았다(운영 데이터를 만들지 않으려고 폴더 선택 대화상자까지만 열고 닫았다). herdr와의 동등성 판정은 하지 않았다.
- 네이티브 코딩 동등성 라운드(2.31.0, 2026-11-24): 체크리스트는 [coding-parity.md](coding-parity.md). 공백 6건(터미널 패널에서 에이전트 시작, omp·Claude Code·Codex 시작 옵션, worktree 스페이스, 스페이스 git 변경 보기, 맡긴 일→세션 딥링크, 터미널 에이전트가 작업 중이면 업데이트 대기)을 닫았다.
  - 릴리스: [v2.31.0](https://github.com/a7garden/ghost/releases/tag/v2.31.0)(커밋 `49d975f`). 같은 `main`의 2.30.0(통화)·2.30.1(Tailscale 로그인) 변경도 이 릴리스에 들어 있다. 이 변경은 다른 작업의 미커밋 변경과 섞여 있던 작업 트리에서 떼어 격리 worktree에서 릴리스했다. 첫 두 시도는 새 worktree에 의존 캐시가 없어(agent-browser·tauri) 실패했고, 다음 두 시도는 다른 프로젝트(twillroom)의 git repack으로 load average가 220까지 올라 브라우저·터미널 테스트가 5초 제한에 걸려 실패했다. 부하가 내려간 뒤 통과했다.
  - 설치: Owner API `POST /api/update/install`. 설치 뒤 `current`는 `releases/2.31.0-49d975f`, health `2.31.0`, 대화 674·Ghost 31·맡긴 일 366·코딩 세션 5 그대로. `lastResult`는 확인 시점에 이전 설치(`2.29.3` → `2.30.1`)를 가리키고 있었다. 새 Host가 쓴 값인지 오래된 값인지 확인하지 못했다.
  - 설치본 확인: 「새 스페이스」에 「worktree로 시작」 확인란이 있고, `GET /api/terminals/agents`가 `omp, claude, codex, pi`를 돌려줬다. 임시 저장소(`/tmp`)로 `POST /api/workbench/spaces`(worktree)가 Host 상태 루트 아래 worktree·브랜치를 만들고, `GET …/changes`가 그 worktree의 수정 파일을(`a.txt` +1) 돌려주고, 스페이스를 삭제해도 worktree와 브랜치가 남았다. 확인 뒤 임시 worktree·브랜치·저장소를 지웠다.
  - 한계: 새 패널의 「에이전트」 양식, 맡긴 일 상세의 「코딩 세션 열기」, 「git 변경」 서랍은 설치본 화면에서 조작하지 못했다(Host 테스트·UI 테스트·타입 검사로만 확인). 설치된 Mac 앱 창과 iPhone도 확인하지 않았다. 터미널 에이전트 때문에 업데이트가 기다리는 동작은 Host 테스트로만 확인했다.
- 로그인 핸드오프·연결 계정·Shade 연동(2.32.0, 2026-11-24): 설계는 [agent-capabilities](agent-capabilities.md)의 Handoff·Vault 행과 Owner API(브라우저·메일) 표.
  - 릴리스: [v2.32.0](https://github.com/a7garden/ghost/releases/tag/v2.32.0)(커밋 `67ebcce`). 격리 worktree(`wt/ghost-login-handoff`)에서 만들고, 새 worktree라 `dist/vendor`(agent-browser)·`src-tauri/target`은 정본 체크아웃에서 APFS 복제로 가져왔다. 릴리스 직전 `github/main`이 2.31.2(통화)까지 앞서 가 있어 두 번 병합했고, 그 병합본의 Host 테스트 1648 통과·UI 단위 477 통과·타입 검사 통과를 확인한 뒤 일반 푸시했다. 로컬 `main`은 갈라진 채라 건드리지 않았다(정본 체크아웃에 다른 작업의 미커밋 변경이 겹친다).
  - 설치: Owner API `POST /api/update/install` `{version:"2.32.0"}`. 약 30초 뒤 health `2.32.0`, `current`는 `releases/2.32.0-67ebcce`, Ghost 31·대화 674·맡긴 일 200·기기 1·프로젝트 13·연결 2 그대로. 설치 전 활성 대화가 없어 대기 없이 바뀌었다. `lastResult`는 확인 시점에 이전 설치(`2.31.0` → `2.31.2`)를 가리켰다.
  - 설치본 확인(Owner API): `GET /api/shade`가 `locked`(이 Mac의 Shade는 초기화됐고 잠겨 있다), `GET /api/connect/mail?email=…@kakao.com`이 `imap.kakao.com:993`(추측 서버), `GET /api/connect/local`이 이 Mac의 `gh` 계정을 돌려줬다. 서비스된 UI 번들에 새 문구(「이메일 주소로 연결」·「이 Mac의 계정 사용」·「새 로그인을 Shade에도 저장」)가 있다. 운영 연결은 만들지 않았다(소유자가 UI에서 누르는 동작이다).
  - 격리 Host·실제 Chrome 확인: 임시 상태 루트의 Host에서 `POST /api/connect/local`이 GitHub 연결을 만들고 `connection.test`가 통과했고 토큰은 `secrets/connections`에만 남았다. 실제 Chrome(공개 시험용 로그인 페이지)에서 칸을 누른 뒤 `fill`이 아이디·비밀번호를 넣고, 소유자 입력으로 로그인하자 캡처가 저장됨을 알렸다. 칸이 없거나 아이디 칸에 비밀번호, 비밀번호 칸에 아이디를 넣으려는 요청은 거절됐다. Shade가 실제로 잠금 해제·에이전트 접근 켜짐인 상태의 조회·가져오기·쓰기는 시험하지 못했다(Shade CLI는 가짜 실행기로만 확인했다).
  - 한계: 설치된 Mac 앱 창과 iPhone에서 새 화면을 조작하지 못했다(Playwright의 격리 Host 화면과 서비스된 번들 확인까지). 같은 실행에서 이 변경과 무관한 기존 시각 기준 이미지 불일치(홈·확인할 일·코딩 등)가 남아 있어 고치지 않았다.
- herdr 연동 철거(2.33.0, 2026-11-24): 소유자가 [동등성 체크리스트](coding-parity.md)의 `차이` 4건을 승인하고(터미널 비영속, 선택지 카드 답하기·에이전트 기록 대화 화면·상태별 전체 받은함 없음) 철거를 지시했다. 「소유자 확인」 열은 실물 확인 없이 건너뛰었다.
  - 제거: `Herdr` 클래스와 herdr CLI 호출 전부, `/api/herdr/*`, `GET /api/coding`(herdr 설정)·`/api/coding/integrations`, 터미널 제어 임대, 감시기, herdr 채팅·명령·Claude 모델 조회, 코딩 탭의 herdr 화면(`?view=herdr`)과 설정 화면의 herdr 연결 패널, herdr pane에 대한 다음 메시지 제안. `code_run`·`code_agents`는 내장 세션만 쓴다(`agent`는 생략 또는 `ghost`, `omp`·`claude`·`codex`는 거절하고 작업대 터미널을 안내, `pane` 인수 없음).
  - 유지·이름 변경: 터미널 입력 감지(`terminal/ask.ts`), omp 모델·대화 조회(`integrations/omp.ts`), 키 막대·xterm·diff 표시(`TerminalControls`·`terminalXterm`·`terminalKeys`·`DiffText`), omp 시작 옵션(`OmpAgentOptions`), 프로그램 탐색(`integrations/program.ts`, 다른 작업의 Shade·로컬 계정이 쓴다). 터미널 글자 크기 조절이 작업대 터미널에 들어왔다.
  - 호환: SQL 이전 없음. `coding_runs`의 `pane`·`terminal_id` 열과 옛 `coding` 설정값은 읽히되 쓰지 않고, 상태 루트의 `herdr-leases.json`·`herdr-owned.json`은 읽지 않은 채 남겨 두었다. 진행 중이던 옛 herdr 실행은 예약만 풀리고 입력은 재전송하지 않는다.
  - 릴리스: [v2.33.0](https://github.com/a7garden/ghost/releases/tag/v2.33.0)(커밋 `1c19181`). 격리 worktree(`wt/ghost-herdr-removal`)에서 만들었다. 원격이 두 번 앞서 가서 `origin/main`과 `github/main`을 병합했다(2.31.1 Tailscale `/go`, 2.32.0 로그인 핸드오프). 병합에서 다른 작업의 새 모듈이 `herdr.ts`의 `findProgram`을 가져다 쓰고 있어 `program.ts`로 옮겼다. 타입 검사만으로는 UI의 CSS 병합 오류를 못 잡았고(`CodingSession.css` 블록 깨짐) 빌드에서 잡았다.
  - 설치: Owner API `POST /api/update/install` `{version:"2.33.0"}`, 약 90초 뒤 `lastResult`: `installed` `2.32.0-67ebcce` → `2.33.0-1c19181`, health `2.33.0`. 대화 674·Ghost 31·맡긴 일 366·코딩 세션 5·`coding_runs` 4 그대로.
  - 설치본 확인(Owner API): `/api/herdr`·`/api/coding`은 404, `/api/coding/sessions`·`/api/coding/models`·`/api/terminals/agents`·`/api/workbench/spaces`는 200. 옛 herdr 실행(`omp`, pane `w83:p1`, `settled`)이 맡긴 일 상세 API에 그대로 읽힌다. `/#/coding?view=herdr`는 작업대로 열린다.
  - 검증: Host·UI 단위 테스트와 릴리스 검사 통과, 타입 검사 통과, UI 빌드 통과. e2e(작업대·코딩 세션·Pi 설정·오케스트레이션·딥링크) 통과. 작업대 e2e는 2.29.3 폴더 선택기 이후 이미 깨져 있었고(텍스트 입력 → 선택기), 포커스 변경 중 단축키가 무시되는 경합이 있어 반복 입력으로 고쳤다. 코딩 설정·홈 dock의 기준 이미지를 새로 만들었다. `iphone.spec`의 대화 작성기·설정 이미지 불일치(수백~2천 픽셀)는 이 변경과 무관해 보여 손대지 않았다.
  - 한계: 설치된 Mac 앱 창과 iPhone에서 철거 뒤 코딩 탭을 열지 못했다(서비스된 UI의 헤드리스 브라우저 확인까지). 로컬 `main` 체크아웃은 `origin/main`과 갈라져 있어 갱신하지 않았다(다른 작업자의 미커밋 변경이 같은 파일에 겹친다).
- 터미널 기능 철거(2026-11-25, 소유자 결정): 작업대는 「스페이스 → 에이전트」(내장 GUI Pi 코딩 세션)만 남긴다. Host 터미널(`apps/ghost-host/src/terminal/`, `/api/terminals/*`, 터미널 websocket·bearer), 터미널 에이전트 감지·`coding:terminal:` 알림, 터미널 busy 업데이트 대기, UI 터미널 패널(xterm·키 막대·`TerminalPane`·`TerminalControls`), omp 시작 옵션(`OmpAgentOptions`·`/api/coding/omp`), `@xterm/*` 의존성을 제거했다. `code_run`은 내장 세션(`ghost`)만 받고, 위 2.x 기록의 터미널·에이전트 시작 항목은 역사 기록으로 남는다.
  - 작업대 모델: 탭·패널·분할을 없애고 `WorkbenchState`를 `spaces`·`agents`·`focus{spaceId, sessionId}`로 줄였다. 이전 `tabs`·`panes` 상태는 읽을 때 세션 패널을 탭 순서대로 에이전트로 옮기고 터미널 패널은 버린다(쓰기는 첫 변경 때). API는 `POST /api/workbench/spaces/:id/agents`, `DELETE /api/workbench/agents/:sessionId`.
  - 릴리스: [v2.34.0](https://github.com/a7garden/ghost/releases/tag/v2.34.0)(커밋 `c65c209`). 격리 worktree(`wt/ghost-agents-only`)에서 만들었다. 정본 체크아웃에 다른 작업(local-auth 가져오기·업데이트 자동 설치·방해금지 시간)의 미커밋 변경이 있어 릴리스에 들어가지 않았다.
  - 설치: Owner API `POST /api/update/install {"version":"2.34.0"}`. 45초 뒤 health `2.34.0`, `current`는 `releases/2.34.0-c65c209`, 단일 Host 프로세스. 대화 674·Ghost 31·맡긴 일 200 그대로, 기존 스페이스 1개는 에이전트 0개로 이전됐고(패널이 없었다) `/api/terminals`는 404, 서비스되는 UI 번들에 「에이전트 추가」가 있다. `GET /api/update`의 `lastResult`는 확인 시점에 이전 설치를 가리켰다.
  - 한계: 설치된 Mac 앱 창에서 새 작업대를 조작하지 못했다(서비스된 번들과 격리 Host의 Playwright 확인까지).
- 샌드박스 에이전트·폴더 이름 스페이스(2.35.0, 2026-11-25): 폴더 없는 소유자 세션은 `~/Ghost/sandbox-<id>` 빈 폴더에서 일하고, 폴더만 고른 새 스페이스는 폴더 이름을 얻는다. 릴리스 [v2.35.0](https://github.com/a7garden/ghost/releases/tag/v2.35.0)(커밋 `84df817`, 격리 worktree). Host의 자동 설치가 먼저 설치를 끝냈고(`install`은 `conflict`) health `2.35.0`, `current`는 `releases/2.35.0-84df817`, Ghost 31·대화 674·맡긴 일 200·스페이스 `twillroom` 그대로. 서비스되는 UI 번들에 「샌드박스 (폴더 없음)」가 있다. 한계: 설치된 Mac 앱 창에서 직접 조작하지 못했다.
- 목표 입력에서 모달 폼 제거(2.41.0, 2026-11-25, 소유자 결정 「모달에 입력 필드를 쌓는 UX 금지」): 목표는 목록 맨 위 한 줄(방향 + 프로젝트)에서 Enter로 만들고, 방향·이유·지키는 선·참고 신호는 목표 위에서 제자리 편집한다. 원칙은 `apps/ghost-ui/DESIGN.md`의 Visual language. 릴리스 [v2.41.0](https://github.com/a7garden/ghost/releases/tag/v2.41.0)(커밋 `f7ede0a`, 정본 체크아웃, 다른 에이전트의 2.40.0 포함). 검사: UI 타입·빌드, goals e2e 8개(데스크톱·iPhone). Host 자동 확인이 이미 받는 중이라 `install`은 `conflict`였고 약 20초 뒤 health `2.41.0`, `current`는 `releases/2.41.0-f7ede0a`, 단일 리스너 PID 28499, Ghost 31·대화 674·맡긴 일 200·프로젝트 13·기기 1 그대로. 운영 Host의 실제 화면(Playwright, 읽기 전용)에서 대화상자 없이 한 줄 입력이 열리고 Escape로 닫히며 명령이 나가지 않음을 확인했다. 한계: `~/Applications/Ghost.app`이 이 Mac에 없어 네이티브 셸 창에서는 확인하지 못했다.
- 목표를 한 문장으로(2.42.0, 2026-11-25): 소유자가 2.41.0의 한 줄+제자리 편집이 기본 패턴의 대체일 뿐이라고 짚었고, 과업 해부 뒤 「한 문장 선언」에 「메인에게 말하기」를 더하는 안을 골랐다. 목표는 방향 아래 「왜냐하면 …」「단, …」「맞다는 신호는 …」으로 읽히고 같은 문장의 빈칸으로 쓰며, 자유 입력은 메인의 직접 대화로 가서 같은 모양의 목표 제안으로 돌아온다. 릴리스 [v2.42.0](https://github.com/a7garden/ghost/releases/tag/v2.42.0)(커밋 `4c14fc6`, 격리 worktree: 정본 체크아웃에 다른 작업의 미커밋 계약 변경이 있어 UI 빌드가 깨져 있었다). 검사: 격리 worktree에서 UI 타입·빌드, `Decision.test.ts` 34개, goals e2e 10개(데스크톱·iPhone, 메인에게 말하기→제안 도착 포함). 설치는 자동 확인이 먼저 받아 `install`은 `conflict`, 약 25초 뒤 health `2.42.0`, `current`는 `releases/2.42.0-4c14fc6`, 단일 리스너 PID 60363, Ghost 31·대화 674·맡긴 일 200·프로젝트 13·기기 1 그대로. 운영 화면(Playwright, 읽기 전용)에서 문장 입력·「메인에게 말하기」를 확인하고 Escape로 닫아 명령 0건. 한계: 네이티브 셸 창 미확인(`~/Applications/Ghost.app` 없음), 실제 메인 모델이 `goal_propose`로 답하는지는 운영에서 보내 보지 않았다(e2e는 모의 응답).
- Ghost는 일하는 방식 하나·앱 하나, 기본 지침 정리(2.43.0, 2026-11-25): [제품 개념](concept.md)을 정본으로 두었다. Ghost는 방식(페르소나·모델·도구와 권한)이고 프로젝트는 대상이다. 사이드바는 프로젝트를 받을 Ghost 아래에 놓고(받을 Ghost가 없으면 메인 아래), 설정의 「책임과 원칙」은 「페르소나」가 되어 맨 위로 올라갔다. `ghost-guide`·`ghost_create`·`ghost_update`·메인 지침·`self_adapt` 문구가 새 기준(모델·도구와 권한·페르소나 중 하나가 모든 일에서 달라야 새 Ghost)을 따른다. 같은 릴리스에 다른 세션의 기본 행동 지침(`core/conduct.ts`, 커밋 `3b5f401`)이 들어 있다. 릴리스 [v2.43.0](https://github.com/a7garden/ghost/releases/tag/v2.43.0)(커밋 `0de78a1`, 격리 worktree). 검사: 커밋 `f4cf0b4`의 깨끗한 worktree에서 UI·Host 타입 검사, UI 테스트 395개, Host `trigger-configuration`·`collab` 52개. 격리 Host에서 Ghost 셋·프로젝트 넷으로 사이드바 중첩과 페르소나가 맨 위인 Ghost 설정을 화면으로 확인했다. 설치는 Host 자동 확인이 먼저 받아 `install`은 `conflict`였고, health `2.43.0`, `current`는 `releases/2.43.0-0de78a1`, 백업 `backups/pre-2.43.0-0de78a1-1795617578896/`, 단일 리스너 PID 85790, runtime ready, 활성 Ghost 1(`메인`, 페르소나 727자 그대로)·맡긴 일 200·프로젝트 13 그대로. 운영 화면(읽기 전용)에서 프로젝트 13개가 `메인` 아래에 놓인 것을 확인했다. `GET /api/update`의 `lastResult`는 아직 2.42.0 설치를 가리켰다. 한계: 네이티브 셸 창 미확인(`~/Applications/Ghost.app` 없음).
- 기본 지침을 실제 답으로 조정, 브라우저 도구 설명 중복 제거(2.44.0, 2026-11-25): 소유자가 기본 지침 개선을 더 연구해 반영하라고 했다. 운영 메인 모델 MiniMax-M3.1-Flash와 Claude Opus 5.5로 지시문 변형을 비교해 문구를 정했고(측정은 [기본 지침](agent-conduct.md)), 브라우저 지침은 19개 도구 설명 대신 `browser_open`에만 남겼다(브라우저를 쓰는 대화에서 요청마다 약 4,700토큰 감소). 릴리스 [v2.44.0](https://github.com/a7garden/ghost/releases/tag/v2.44.0)(커밋 `aca80ff`, 격리 worktree). 검사: 같은 worktree에서 Host 타입 검사와 Host 전체 테스트 1,580개 통과(실패 0), 릴리스 스크립트의 UI·데스크톱 검사. 설치는 Host 자동 확인이 먼저 받아 `install`은 `conflict`, 약 50초 안에 health `2.44.0`, `current`는 `releases/2.44.0-aca80ff`, 단일 리스너 PID 21619, `/api/state` principal `owner`·runtime 준비·Ghost 31·대화 674·맡긴 일 200 그대로. 설치된 실행 파일에 새 지침 문구와 `ghost_instructions` 구획 이름이 들어 있다. `lastResult`는 확인 시점에 이전 설치(2.42.0 → 2.43.0)를 가리켰다. 한계: 운영 Ghost가 새 지침으로 쓴 실제 답은 아직 보지 않았다.
- 코딩 작업대를 프로젝트 기준으로 재설계(2.45.0~2.45.3, 2026-11-26): 소유자가 데스크톱·웹의 패널 분할, 사이드바·목록 접기, 다중 Ghost 전제, 하네스 가져오기, 프로젝트와 스페이스의 중복 정리를 요구했고 프로젝트로 합치기·Ghost 에이전트 표시·Claude Code/Codex 가져오기를 골랐다. 코딩의 스페이스는 프로젝트로 옮기고, 넓은 화면은 패널 3개까지 나란히, 새 에이전트는 지시 한 줄로 시작한다([코딩 작업대](coding-workbench.md)). 릴리스 [v2.45.0](https://github.com/a7garden/ghost/releases/tag/v2.45.0)(`37aa7c4`), [v2.45.1](https://github.com/a7garden/ghost/releases/tag/v2.45.1)(`70e220e`, 새 에이전트 폴더 후보에 저장소 최상위), [v2.45.3](https://github.com/a7garden/ghost/releases/tag/v2.45.3)(`101a06a`, 마이그레이션이 docs 경로 프로젝트를 찾음, 새 에이전트 칩이 프로젝트마다 따로). 2.45.2는 빌드 중 멈춰 게시하지 않았다. 검사: 루트 타입 검사, Host 전체 테스트 1,585개 통과(실패 0), UI 단위 테스트 408개, 작업대·코딩 세션·코딩·오케스트레이션 e2e(데스크톱 프로젝트)와 iPhone 내장 세션 e2e 통과, 시각 기준 이미지 갱신(제목 막대의 사이드바 버튼). 설치: Host 자동 업데이트로 2.45.0 → 2.45.1 → 2.45.3, health `2.45.3`, Ghost 31·대화 674·맡긴 일 200 그대로. 마이그레이션은 유일한 스페이스 `twillroom`(에이전트 0)을 새 프로젝트로 만들었는데, 같은 저장소의 docs를 가리키는 프로젝트 「트윌룸」이 이미 있어 중복이었다. 그 프로젝트(에이전트·맡긴 일 없음)를 `scope.delete`로 지우고 포커스를 「트윌룸」으로 옮겼으며, 같은 경우를 2.45.3이 처리한다. 운영 웹 UI(127.0.0.1:62062)를 1440px·390px로 열어 프로젝트 목록과 새 에이전트 화면을 확인했다. 한계: 설치된 Mac 앱 창은 직접 조작하지 않았고, 운영에서 실제 코딩 세션은 시작하지 않았다.
- 모든 입력 화면에서 모달 폼 제거(2.46.0, 2026-11-26): 소유자가 목표와 같은 방식으로 나머지 모달 폼을 모두 바꾸라고 했다. 화면마다 과업 해부 → 기본안 반박 → 데이터 모양으로 형태를 정했다(맡긴 일 브리프, 자동 활동 「계기 → 할 일 → 한도」 레일, 반복 작업 시간표, 연결·메일·제공자는 행이 곧 입력, 금고 카드와 CSV 미리보기, 기기 행의 Ghost별 알림·이름 변경, 메일은 읽기 자리의 편지, 프로젝트 문서는 같은 종이). 목록은 `apps/ghost-ui/DESIGN.md` Visual language. 남은 대화상자는 삭제·연결 해제 등 되돌릴 수 없는 확인과 보기 전용(변경 보기·버전 기록·꾸미기 편집기)뿐이다. 릴리스 [v2.46.0](https://github.com/a7garden/ghost/releases/tag/v2.46.0)(커밋 `c4776a5`, 격리 worktree). 검사: UI 타입 검사, UI 단위 테스트 422개, 빌드, 전체 e2e 184개 통과. 실패 79개는 모두 시각 비교이고, 기준 커밋에서도 같은 테스트가 실패했다(기존 기준 이미지 표류, 이번 변경만의 실패 0). 바뀐 화면의 기준 이미지는 새로 만들었다. 설치는 자동 확인이 먼저 받아 `install`은 `conflict`, health `2.46.0`, `current`는 `releases/2.46.0-c4776a5`, 단일 리스너, Ghost 31·대화 674·맡긴 일 200·프로젝트 13 그대로. 운영 화면(Playwright, 읽기 전용)에서 맡긴 일·자동 활동·금고 입력이 대화상자 없이 제자리에서 열리고 명령 0건임을 확인했다. 한계: 네이티브 셸 창 미확인, 메인에게 말하기 경로의 실제 모델 응답은 운영에서 보내 보지 않았다.
- 메인에게 말하기를 운영에서 실제로 시험(2.46.1, 2026-11-26): 목표 화면의 「메인에게 말하기」로 한 문장을 보냈더니 메인이 목표 제안 카드 대신 대화로 답하고 도구 승인 요청(`goal_propose`)만 올렸다. 원인은 목표 도구가 생기기 전에 만들어진 운영 메인의 저장된 허용 목록에 `goal_list`·`goal_propose`가 없던 것(새 Ghost 기본값에는 이미 있음, 자율 활동 안내문은 메인에게 `goal_propose`를 쓰라고 하는 불일치). 소유자가 「지금 허용 + 코드 기본값」을 골라, 기본 Ghost에게만 두 도구를 한 번 부여하는 데이터 전용 이전(`ledger/goal-authority.ts`, `settings`의 `goals:main-tools-cutover:1` 표지로 보호, 이후 소유자가 빼면 다시 주지 않음)을 넣었다. 릴리스 [v2.46.1](https://github.com/a7garden/ghost/releases/tag/v2.46.1)(커밋 `bdd7eee`, 격리 worktree). 검사: Host 타입 검사, Host 전체 테스트 1,587개 통과(업그레이드 계약 테스트 `collab.test.ts`가 기본 Ghost의 새 도구를 기대하도록 갱신, 이전 전용 테스트 추가). 설치는 자동 확인이 먼저 받아 `install`은 `conflict`, health `2.46.1`, 메인 도구에 두 도구 확인, Ghost 31·대화 674·맡긴 일 200·프로젝트 13 그대로. 대기 중이던 승인 요청에 「허용」을 답하자 메인이 6초 안에 `goal_propose`로 제안을 올렸고 운영 목표 화면에 문장 카드로 나타났다. 시험으로 생긴 제안(「알아낸 결론은 기억으로 남겨 같은 조사를 반복하지 않는다」)은 소유자의 등록·거절을 기다리는 상태로 남겼다. 관찰: 메인이 「내 말에 있는 것만 채우라」는 지시를 넘어 이유에 기억에서 가져온 사례를, 지키는 선에 말하지 않은 문장을 덧붙였다(요청 문구 보강 후보). 릴리스 중 npm 레지스트리 시간 초과로 에이전트 브라우저 단계가 두 번 실패했고, 정본 체크아웃의 `dist/vendor/agent-browser` 캐시를 새 worktree에 복사하니 통과했다. 한계: 네이티브 셸 창 미확인.
- 메인에게 말하기 요청문 조이기·제안 카드 제목 중복 정리(2.46.3, 2026-11-27): 소유자가 시험으로 생긴 제안을 거절하게 하고, 메인이 말한 것만 채우도록 요청문을 고치고, 카드 제목 중복을 정리하라고 했다. 시험 제안(`fa42338d`)은 「거절」로 답했다. 요청문은 항목별로 구체화했다(방향은 말을 줄인 한 문장, 이유는 말한 것과 바로 읽히는 뜻만, 지키는 선·참고 신호는 직접 말했을 때만, 기억·지난 일·예시·일반론 금지, 되묻지 않기). 제안 카드 제목은 고정 질문 「이 방향을 목표로 등록할까요?」로 하고 방향은 문장 한 곳에만 보인다. 같은 릴리스에서 연결 상태 화면의 「Ghost 버전 x.y.z」가 릴리스마다 시각 기준을 깨던 것을 숫자 0.0.0 고정으로 막았다(기준 이미지 4장). 릴리스 [v2.46.3](https://github.com/a7garden/ghost/releases/tag/v2.46.3)(커밋 `f4004fb`, 격리 worktree). 다른 에이전트가 같은 시각에 2.46.2(폰 탭 막대·컴포저)를 게시해 내 2.46.2 커밋을 2.46.3으로 다시 올렸고, 합친 상태에서 UI 타입·단위 422개·빌드·전체 e2e 263개 통과(건너뜀 2는 의도). 설치는 자동 확인이 먼저 받아 `install`은 `conflict`, health `2.46.3`, Ghost 31·대화 674·맡긴 일 200·프로젝트 13 그대로. 운영 확인 한계: 새 요청문을 실제 메인에게 보냈지만 서버가 「소유자가 제안을 거절하면 3일간 새 제안 금지」(2026-11-29까지)로 막아 `goal_propose`가 거절됐고, 메인은 그 사유를 그대로 알렸다. 그래서 새 요청문의 실제 모델 응답과 새 카드 제목은 운영에서 보지 못했다(e2e·단위 검사만). 이 잠금은 소유자가 직접 시킨 제안에도 걸린다. 이번 시험 메시지가 메인 대화에 남았다.
- 직접 시킨 제안은 거절 잠금의 예외(2.46.4, 2026-11-27): 소유자가 제안을 거절하면 3일간 새 목표 제안을 막는 잠금이, 소유자가 직접 「제안해 줘」라고 해도 걸려 메인이 거절했다(2.46.3 운영 시험). 이제 거절 뒤에 소유자가 그 Ghost에게 새 메시지를 보냈다면 풀린다. 소유자 메시지 전송 때 시각을 `settings`의 `owner:lastMessageAt:<ghostId>`에 기록하고(`Core.sendMessage`), `Goals.propose`가 거절 시각 이후(같은 밀리초 포함)의 기록이 있으면 잠금을 건너뛴다. 다른 Ghost에게 보낸 메시지나 거절 전 메시지로는 풀리지 않고, 메인이 스스로 되풀이하는 경우는 그대로 막힌다. 릴리스 [v2.46.4](https://github.com/a7garden/ghost/releases/tag/v2.46.4)(커밋 `69ec1c1`, 격리 worktree). 검사: Host 타입 검사, Host 전체 테스트 1,588개 통과(예외 전용 테스트 추가: 거절 전 메시지·다른 Ghost 메시지는 안 풀리고 메인에게 보낸 새 메시지는 푼다). 설치는 자동 확인이 먼저 받아 `install`은 `conflict`, health `2.46.4`, Ghost 31·대화 674·맡긴 일 200·프로젝트 13 그대로. 운영 실제 확인: 목표 화면의 「메인에게 말하기」로 같은 문장을 보내자 7초 만에 제안이 올라왔다(잠금 우회 확인). 새 요청문대로 이유에는 소유자의 말만 들어갔고 지키는 선·참고 신호는 비었으며, 카드 제목은 「이 방향을 목표로 등록할까요?」로 한 번만 보였다. 이 제안(「알아낸 걸 다들 다시 묻지 않게 하고, 개인 정보는 절대 남기지 않는다」, `4087ae7f`)은 소유자의 말 그대로여서 거절하지 않고 등록·거절을 기다리는 상태로 두었다. 한계: 네이티브 셸 창 미확인.

### Ghost 확장과 프로젝트 대화 (Host 3.1.1, Mac 앱 0.2.6, 2026-12-01)

- [v3.1.1](https://github.com/a7garden/ghost/releases/tag/v3.1.1), `31040cb`. 메인은 기본 입구로 남고, 설치한 Ghost를 같은 앱에서 직접 열거나 메인이 위임한다. 프로젝트는 Ghost를 배정하지 않고 대화마다 상대를 정한다. 기존 대화와 자동 활동을 보존한다.
- Host `3.0.5-623aebe` → `3.1.1-31040cb`, `lastResult.outcome=installed`, 백업 `pre-3.1.1-31040cb-1796111334711`. 62062 단일 리스너, runtime ready, Ghost 31·대화 674·조회된 맡긴 일 200·프로젝트 13·기기 1의 ID 보존. 운영 Host UI 배포 확인.
- [릴리스 CI](https://github.com/a7garden/ghost/actions/runs/46599942548): Host 1,608개·UI 450개·네이티브 35개 통과. 격리 WebKit 5개 통과(대화 분리·복귀, 프로젝트 탭과 직접 맡기기, 모바일 폭). 배포된 Mac 번들 해시·업데이터 서명·Developer ID·공증 티켓·Gatekeeper 검증 통과.
- Mac 네이티브 셸은 콘솔이 잠겨 설치 버전 0.2.4에 머물렀다. 다중 고정은 설정 › 업데이트 「앱 업데이트」에서 0.2.6 설치 후 쓸 수 있다. 페어링한 iPhone의 실제 조작은 확인하지 않았다.

### 프로젝트 탭 창 분리와 복귀 (Host 3.0.5, Mac 앱 0.2.5, 2026-11-29)

- [v3.0.5](https://github.com/a7garden/ghost/releases/tag/v3.0.5), `623aebe`. 대화 탭을 별도 창으로 열고 원래 프로젝트 탭 줄에 원하는 순서로 다시 놓는다. Mac에서는 분리 창의 닫기 버튼으로도 돌려보낼 수 있다.
- UI 빌드, 배치 단위 테스트 13개, Playwright 6개, 네이티브 창 테스트 4개 통과. 격리 Mac 앱에서 분리 창이 열리고 닫은 탭이 원래 창으로 돌아오는 것을 확인했다. 창 간 드롭은 브라우저에서 검증했으며, Geist 좌표가 한 창으로 제한되어 Mac에서 창을 가로지르는 물리 드래그는 확인하지 못했다. [릴리스 CI](https://github.com/a7garden/ghost/actions/runs/46267975889) 및 배포 묶음 SHA-256·Developer ID 서명·공증 티켓·Gatekeeper 검증 통과.
- Host `3.0.4-68a14dc` → `3.0.5-623aebe`, `lastResult.outcome=installed`, 백업 `pre-3.0.5-623aebe-1795960402976`. 62062 단일 리스너, runtime ready, Ghost 31·대화 674·조회된 맡긴 일 200·프로젝트 13의 기존 ID 보존. Mac 0.2.5 배포 바이너리가 운영 Host를 발견했다. 운영 앱 업데이트용 Geist 가상 디스플레이가 활성화되지 않아 설치된 Mac 앱은 0.2.4이며, 설정 › 업데이트 「앱 업데이트」가 남았다.

### 프로젝트별 대화 탭과 분할 패널 (3.0.4, 2026-11-29)

- [v3.0.4](https://github.com/a7garden/ghost/releases/tag/v3.0.4), `68a14dc`. 프로젝트마다 대화 탭을 따로 두고, 한 탭 안에서 여러 프로젝트의 대화를 제목줄 없는 패널로 연다. 탭과 분할 배치는 앱을 다시 열면 복원된다.
- UI 빌드, 배치 단위 테스트 11개, Playwright 7개 통과. 중첩 분할, 경계 크기 조절과 반반 복귀, 탭 위에 멈춘 뒤 원하는 위치에 놓기, 빈 탭 줄에 놓아 새 탭으로 옮기기, 프로젝트 전환과 좁은 화면에서의 복원을 확인했다. 릴리스 검사와 묶음 서명 검증 통과.
- Host `3.0.3-0776b92` → `3.0.4-68a14dc`, `lastResult.outcome=installed`, 백업 `pre-3.0.4-68a14dc-1795957268052`. 62062 단일 리스너, runtime ready, Ghost 31·대화 674·조회된 맡긴 일 200·프로젝트 13의 기존 ID 보존. 설치된 Mac 앱에서 프로젝트 탭 줄과 패널 메뉴를 열고 오른쪽에 열 프로젝트를 고르는 화면까지 확인했다.

### 코딩 작업대 외 상세 영역 재구성 (3.0.3, 2026-11-29)

- [v3.0.3](https://github.com/a7garden/ghost/releases/tag/v3.0.3), `0776b92`. 대화·확인할 일·프로젝트 문서는 실제 콘텐츠 폭에 맞춰 상세를 나란히 두거나 한 화면으로 열며, 메일은 제목과 답장·전달을 상단에 유지한다. 맡긴 일은 실행 환경만 있을 때 별도 열을 만들지 않고, 오케스트레이션은 선택한 노드가 있을 때만 편집기를 연다.
- UI 빌드 및 최종 변경 범위 Playwright 41개 통과. 메일·오케스트레이션 조작도 별도로 통과했다. [릴리스 CI](https://github.com/a7garden/ghost/actions/runs/46238030068)와 내려받은 Mac 묶음의 SHA-256·Developer ID 서명·공증 티켓·Gatekeeper 검증 통과.
- Host 자동 업데이트 `3.0.2-ff35c43` → `3.0.3-0776b92`, `lastResult.outcome=installed`, 백업 `pre-3.0.3-0776b92-1795938331912`. 62062 단일 리스너, runtime ready, Ghost 31·대화 674·조회된 맡긴 일 200·프로젝트 13의 기존 ID 보존. 운영 웹 980px에서 결정 상세 전환과 노드 편집기 배치·초점 복귀를 확인했다. 설치된 Mac 앱에서도 새 Host 버전을 확인하고, 노드 상세를 닫았을 때 그래프가 오른쪽 빈 열 없이 펼쳐지는 것을 확인했다.

### 코딩 작업대 분할 패널 (3.0.2, 2026-11-29)

- [v3.0.2](https://github.com/a7garden/ghost/releases/tag/v3.0.2), `ff35c43`. 분할 패널은 선택 표시와 닫기·작업 도구를 각 제목과 브랜치에 맞춘다. 터미널은 연 패널 아래에만 남고, 변경 시트는 대상 에이전트와 브랜치를 보여 준다.
- UI 빌드·단위 431개, 격리 Host Playwright 15개 통과. 1440px와 390px에서 전후 화면을 비교했다. 오른쪽 터미널을 유지한 채 왼쪽에 지시를 썼고, 변경 시트를 닫은 뒤 그 버튼으로 초점이 돌아왔다. [릴리스 CI](https://github.com/a7garden/ghost/actions/runs/46234672594) 및 내려받은 Mac 묶음의 SHA-256·서명·공증 티켓·Gatekeeper 검증 통과.
- 자동 업데이트 `3.0.1-9470f6e` → `3.0.2-ff35c43`, `lastResult.outcome=installed`, 백업 `pre-3.0.2-ff35c43-1795935510175`. 62062 단일 리스너, runtime ready, Ghost 31·대화 674·조회된 맡긴 일 200·프로젝트 13의 기존 ID 보존. 운영 웹에서 작업대를 열어 버튼 배치를 확인했다. 네이티브 창은 Geist 가상 디스플레이가 활성화되지 않아 확인하지 못했다.

### 홈 패널 재구성 (3.0.1, 2026-11-29)

- [v3.0.1](https://github.com/a7garden/ghost/releases/tag/v3.0.1), `9470f6e`. 확인 요청과 입력창은 가운데, 읽지 않은 메시지와 맡긴 일은 오른쪽에서 읽는다. 좁은 화면에서는 활동이 입력창 아래에 온다. 사이드바 선택은 세로선 대신 배경과 글자 굵기로 표시한다.
- UI 빌드·단위 431개, 격리 Host Playwright 53개 통과(데스크톱 전용 2개 제외). [릴리스 CI](https://github.com/a7garden/ghost/actions/runs/46210683394)의 Host 1,602개·셸 28개 및 공증 통과. 내려받은 Mac 묶음의 SHA-256, Developer ID 서명, 공증 티켓과 Gatekeeper를 확인했다.
- 자동 업데이트 `3.0.0-9747ac7` → `3.0.1-9470f6e`, `lastResult.outcome=installed`, 백업 `pre-3.0.1-9470f6e-1795916495915`. 62062 단일 리스너, health `3.0.1`, runtime ready, Ghost 31·대화 674·조회된 맡긴 일 200·프로젝트 13의 기존 ID 보존. 운영 웹에서 홈 선택과 활동 패널 위치, 「대화」↔「맡기기」 버튼 전환을 확인했다. macOS 콘솔 잠금으로 설치 뒤 네이티브 창은 확인하지 못했고, iPhone은 브라우저에서만 확인했다.

### Ghost 3.0: 메인과 설치형 Ghost (3.0.0, 2026-11-28)

- [v3.0.0](https://github.com/a7garden/ghost/releases/tag/v3.0.0), `9747ac7`. 메인 고정, 패키지 설치(내장 7개와 `<상태 루트>/ghost-packages/*/GHOST.md`), 설치한 Ghost의 위임 위계, 원장 마이그레이션 14(`ghosts.source`). [제품 개념](concept.md).
- 검사: Host 타입 검사, Host 전체 테스트 1,602개 통과. UI 타입 검사·단위 431개 통과. 관련 Playwright(시각·감사·설정·작업대·iPhone·프로젝트) 통과, 사이드바 변경으로 바뀐 시각 기준 이미지 갱신. 격리 Host(`GHOST_ROOT=/tmp/ghost3-test/root`, 포트 62190)에서 개발 패키지 설치 → git 프로젝트 2개 이동 → 페르소나 수정 후 「패키지대로 되돌리기」 → 「제거」로 프로젝트가 메인으로 돌아오는 경로를 1440px·390px로 직접 확인했다.
- 첫 태그를 주석 태그로 올려 CI의 `git fetch --tags`가 실패했다. Release가 만들어지기 전이라 같은 커밋에 가벼운 태그로 다시 올렸고 [Actions](https://github.com/a7garden/ghost/actions/runs/46109657424)가 게시했다.
- 운영: 업데이트 확인으로 `2.50.4-ac38d58` → `3.0.0-9747ac7`, `lastResult.outcome=installed`, 백업 `pre-3.0.0-9747ac7-1795842344956`. 마이그레이션이 있어 저장 지문이 바뀌므로 자동 되돌리기는 되지 않는다. 되돌릴 때는 소유자 승인 뒤 이 백업으로 복원한다. runtime ready, Ghost 31·대화 674·맡긴 일 200·프로젝트 13 보존, 메인 `source=null`. `GET /api/ghost-packages`에서 개발 패키지가 운영 프로젝트 12개(청계 제외)를 받을 후보로 보이고 내장 패키지 스킬은 모두 있다. 운영 웹에서 「Ghost 추가」와 개발 설치 화면을 열어 확인했다(설치는 하지 않음). Mac 네이티브 창은 확인하지 않았다.

### 프로젝트·코딩 작업대 재설계 (2.50.0, 2026-11-27)

- [v2.50.0](https://github.com/a7garden/ghost/releases/tag/v2.50.0), `dfe87f0`. 프로젝트 목록에서 해당 질문·일로, 프로젝트 대화에서 같은 프로젝트의 코딩 작업대로 이동한다. 작업대의 확인 요청은 세션을 열 뿐 답변·재시도하지 않는다.
- 격리 Host에서 프로젝트·코딩 Playwright 시나리오 43개 통과(수정 후 재검사 포함). 390px 대화 상단은 145px에서 97px로 줄었고, 320px에서 코딩 탭과 작업 방식이 가로 스크롤 없이 보였다. 릴리스 검사 Host 1,594개·UI 431개·데스크톱 28개 통과.
- Host 자체 업데이트 `2.49.0-d574837` → `2.50.0-dfe87f0`, `lastResult.outcome=installed`, 백업 `pre-2.50.0-dfe87f0-1795786788293`. 운영 health `2.50.0`, runtime ready, Ghost 31·대화 674·맡긴 일 200·프로젝트 13 보존. 운영 웹에서 프로젝트 목록과 현재 코딩 프로젝트로의 이동, 작업대의 git 변경 진입점을 확인했다. 휴대전화는 브라우저 에뮬레이션으로 확인했다. Mac 네이티브 창은 콘솔 잠금으로 확인하지 못했다.

### 대화·설정 재설계 (2.49.0, 2026-11-27)

- [v2.49.0](https://github.com/a7garden/ghost/releases/tag/v2.49.0), `d574837`. 격리 Host의 1440×900 대화에서 확인 요청을 오른쪽으로 옮겨 기록 높이가 454px에서 672px로 늘었다. 390px에서는 대화 시작 제안을 누르면 전송 없이 초안이 들어갔다. 설정 검색은 열린 편집기를 유지하고 선택할 때만 이동했다.
- 관련 Playwright 84개 통과, 데스크톱 전용 시험 1개는 iPhone 구성에서 제외. 릴리스 검사 Host 1,594개·UI 431개·데스크톱 28개 통과. Host 자체 업데이트 `2.48.0-48086d4` → `2.49.0-d574837`, `lastResult.outcome=installed`, 백업 `pre-2.49.0-d574837-1795772745008`. 운영 health `2.49.0`, runtime ready, Ghost 31·대화 674·맡긴 일 200·프로젝트 13 보존. 운영 웹에서 모델 경로와 고급 설정 검색, 기본 대화 기록과 입력창을 확인했다. Mac 콘솔 잠금으로 네이티브 창은 확인하지 못했다. 휴대전화 검증은 브라우저 에뮬레이션이다.

### 홈·탐색·업무 목록 재설계 (2.48.0, 2026-11-27)

- [v2.48.0](https://github.com/a7garden/ghost/releases/tag/v2.48.0), `48086d4`. 홈은 대기 질문과 발신란을 구분하고, 사이드바는 담당 Ghost와 프로젝트를 하단 도구보다 먼저 보여 준다. 확인할 일은 목록과 판단 근거를 나란히, 맡긴 일은 제목과 결과를 같은 열에 맞춘다.
- 격리 Host에서 데스크톱 질문 전환·업무 상세, 390px 질문 열기·홈 복귀, 빈 대기열에서 받는 Ghost를 유지한 맡기기 전환을 확인했다. 시각 기준 갱신과 동작 검사 147개 통과, 2개는 플랫폼 조건으로 제외. 릴리스 검사 Host 1,594개·UI 431개·데스크톱 28개 통과.
- Host 자체 업데이트로 `2.47.1-b4d8d4e`에서 설치. 백업 `pre-2.48.0-48086d4-1795769904325`, `lastResult.outcome=installed`, `lastResult.to=2.48.0-48086d4`. 운영 health `2.48.0`, runtime ready. Ghost 31·대화 674·맡긴 일 200·프로젝트 13 보존. 운영 웹에서 탐색 위치와 맡긴 일 열기를 확인했다. Mac 콘솔 잠금으로 네이티브 창은 확인하지 못했고 휴대전화 검사는 브라우저 에뮬레이션이었다.

### Mac 셸·도구 자동 승인 모드 (운영 정책 변경) — 2026-11-20

- 소유자 지시: "쉘 명령어나 도구 쓰는 것은 내게 묻지 말고, 내 판단이 필요한 것만 물어라." 코드가 아니라 운영 정책 규칙 변경이며 릴리스는 없다. 변경 전 규칙은 `~/.local/share/ghost/backups/policy-rules-before-automode-20261120.json`, 변경 전 `메인` 환경 노트는 `main-adaptations-before-automode-20261120.txt`.
- 바꾼 규칙: `outside-mac`(Mac 쓰기, 되돌릴 수 없는 것 포함)·`host-command-irreversible`·`host-command`를 `allow`로. `rule-of-two`는 Mac 대상을 뺀 나머지 대상 종류(연결·워크스페이스·범위 경로·문서 금고·MCP·브라우저 출처·메일 계정·호스트)별 규칙 8개로 쪼개 유지했다. 이유: 메인의 대화는 웹·Mac 읽기로 늘 오염 상태라 `rule-of-two`가 Mac 셸 명령을 전부 막고 있었다.
- 그대로 묻는 것: 돈(`money`), 메일 발송, 연결 계정 쓰기·등록, 금고 입력, 브라우저의 구매·결제·발송·삭제, 목표 채택, 소유자 질문, 되돌릴 수 없는 결과 수락, 자동 활동 제안, 연결이 끊겨 결과를 알 수 없는 명령(`reconcile_effect`). 데스크톱의 되돌릴 수 없는 클릭·키 입력과 브라우저의 되돌릴 수 없는 클릭은 `deny` 그대로다.
- 알려진 위험: 웹·메일에서 읽은 지시가 프롬프트 주입으로 Mac 셸을 시켜 파일을 읽고 네트워크로 보내는 경로를 `rule-of-two`가 더는 막지 않는다. Ghost는 소유자와 같은 OS 사용자로 돌고 상태 폴더의 토큰 파일도 읽을 수 있다. 문서가 정한 "PC는 격리가 아니다"의 연장이며, 소유자 지시에 따른 선택이고 위험은 이 기록과 보고로 알렸다.
- 되돌리기: 위 백업 JSON의 규칙을 `rule.update`로 복원하고 `rule.delete`로 새로 만든 `rule-of-two` 분할 규칙 7개(`when.targetKind`가 workspace·scope_path·document_vault·mcp_server·browser_origin·mail_account·host인 것)를 지운 뒤 `rule-of-two`의 `when`에서 `targetKind`를 빼면 된다.
- 확인: 실제 Mac 실행 Work에서 `mkdir && touch && ls && rm -r` 한 줄이 카드 없이 실행되고 결과가 맞았다(변경 전에는 `rule-of-two` 때문에 카드가 생겼다). 변경 전 승인 대기 12건은 규칙 변경 뒤 대기 목록에서 사라졌고(처리 경로는 확인하지 않았다) 기다리던 일 2건이 다시 `running`이 되었다. 시험 Work는 모두 취소했다.
- 남은 것: 결과 확인(`accept_result`)은 코드가 "검증 없는 완료 주장은 정책이 수용하지 못한다"고 고정해 두어 규칙으로 못 바꾼다. 인수 조건에 점검 명령이 있으면 자동으로 통과하고, 없으면 소유자 카드가 남는다.

### 읽기 명령 승인 없이 실행, 2.12.3 운영 반영 — 2026-11-20

- 문제(소유자: "ls, grep 하나하나 승인 물어봐서 일이 안 된다"): 최근 5일 승인 요청 102건 대부분이 `ls`·`grep`·`du`·`df`·`ps`·`find`·`git log` 같은 읽기였다. Mac 실행 Work의 `bash`가 명령을 전부 되돌릴 수 없는 쓰기로 분류해서였다. 설계와 한계는 [구조](architecture.md)의 「Read-only lines in owner-PC Works」.
- 바꾼 것(`8fb4043`): 읽기 전용이 확실한 줄(`&&`·`;`로 이은 단순 명령, 앞의 `cd`, `echo`, 끝의 `| head|tail|wc -l`)은 기존 읽기 점검기로 승인 없이 실행한다. 점검기에 `uname`·`id`·`whoami`·`hostname`·`date`·`ps -Ao`를 더했다. 별표·`$`·리디렉션·`||`·`~` 등은 승인 경로 그대로.
- 검사: Host 1417 통과·46 생략, 타입 통과. 설치 뒤 실제 Work(Mac 실행)에서 `ls -la … | head -5`, `git -C … status --short | wc -l`, `cd … && git log --oneline -3 && uname -a`가 모두 결정 카드 없이 exit 0으로 실행됐다. 시험 Work는 취소했다.
- 배포: [v2.12.3](https://github.com/a7garden/ghost/releases/tag/v2.12.3). 설치 때 `waiting` 상태의 일 2건(승인 대기, 소유자 응답 대기)이 있었고 실행 중인 일은 없었다. 백업 `backups/pre-2.12.3-8fb4043-1795130809406/`, `current` → `releases/2.12.3-8fb4043`. 보존: Ghost 1·프로젝트 13·runtime ready.
- 남은 것: 직접 대화에서 쓰는 `host_command_propose`는 점검기가 거부하는 모양(`git cat-file`·`rev-parse --git-common-dir`·`git log -n N`·`/System/Volumes/Data` 등)이 아직 승인으로 넘어간다. 소유자 승인 대기 12건은 그대로 두었다.

### 페르소나 필드를 「책임과 원칙」으로 재정의, 2.12.2 운영 반영 — 2026-11-19

- 바꾼 것(`24238ca`): 필드와 저장은 그대로 두고 뜻과 안내문을 바꿨다(결정 근거와 기각한 안은 [패러다임](ghost-paradigm.md)의 「`persona` 필드의 뜻」). `ghost_create`·`ghost_update`·메인의 팀 키우기 지침·환경 적응 문구가 더는 역할 소개용 페르소나를 쓰라고 하지 않고, Ghost는 책임·권한·소유자의 질문 중 하나가 있을 때만 만들며 역할이 일하는 방식은 스킬에 둔다. 설정 화면은 「책임과 원칙」과 첫 줄 한 줄 소개 안내를 보인다. `ghost-guide` 스킬·용어집·구조 문서를 맞췄다. 캡처의 Host 버전 글자를 가려 릴리스마다 기준 이미지가 바뀌지 않게 했다.
- 운영 `메인`의 지침 교체: 지침이 지워진 Ghost(패널·심층·Mac 관리·리서치 등)를 가리키고 환경을 단정하던 것을 새 지침(1,099 → 727자)으로 바꿨다. Owner API `ghost.update`로 적용했고 원본은 `~/.local/share/ghost/backups/main-persona-before-20261119.txt`(0600)에 있다. 되돌리려면 그 내용을 같은 명령으로 다시 쓴다.
- 검사: Host 1410 통과·46 생략·타입 통과, UI 316, 전체 e2e에서 팀 화면 기준 이미지 4개만 의도된 문구 변화로 다시 만들었고(감사 화면 기준 이름과 설정 화면 기준 8개 포함) 나머지는 통과했다. 릴리스 검사(Host·UI·셸) 통과.
- 배포: [v2.12.2](https://github.com/a7garden/ghost/releases/tag/v2.12.2), 깨끗한 임시 worktree. 운영 PID 56895, 진행 중인 일 0·바쁜 대화 0 확인 후 Owner API로 설치. 새 PID 31887, health 2.12.2, `current` → `releases/2.12.2-24238ca`, 백업 `backups/pre-2.12.2-24238ca-1795095057386/`. Ghost 1(`메인`)·맡긴 일 200·프로젝트 9·연결 2 보존, runtime ready, `메인` 지침 727자 유지, 제공 UI 묶음에 「책임과 원칙」 확인.
- 한계: 새 지침이 위임·검증 행동을 실제로 낫게 하는지는 아직 측정하지 못했다(실제 일을 맡겨 봐야 안다). 설치된 Mac 앱 창과 iPhone에서 바뀐 문구를 직접 확인하지는 못했다.

### e2e 스위트 복구와 2.12.1 운영 반영 — 2026-11-19

- 원인과 분류: 전체 e2e는 시작도 못 했다. `project-mentions.spec.ts`가 11-12에 삭제된 `projectContext`를 불러왔고(숨은 brief 맥락 방식은 구조화된 `scopeReferences`로 대체됨), 시각 기준은 2026-11-10 이후 갱신되지 않았다. 실패를 낡은 시험, 의도된 UI 변화, 비결정성, 제품 버그로 나눴다. 제품 버그는 둘이다: 확인 요청 딥링크가 화면 밖에서 열리던 것(`Inbox.tsx`가 카드를 스크롤해 보이게 함), iPhone 대화에서 일정 버튼과 「최신 메시지」 버튼이 본문을 가리던 것(`mobile.css`). 폐기한 방식을 되살리지 않고 현재 동작을 검사하도록 시험을 고쳤다.
- 검사: 기준 이미지 254개를 실제·기대·차이 이미지를 보고 다시 만들었고(임계값 0.2 유지), 전체 스위트를 설정 없이 연속 2회 돌려 두 번 모두 208 통과·0 실패·2 건너뜀(Tauri 전용 시험)이었다. 메일 16·목표 4는 그대로 통과. UI 단위 316, 타입 통과. 릴리스 검사(Host·UI·셸) 통과.
- 배포: [v2.12.1](https://github.com/a7garden/ghost/releases/tag/v2.12.1), 깨끗한 임시 worktree. 운영 PID 67175, 진행 중인 일 0·바쁜 대화 0 확인 후 Owner API로 설치. 새 PID 56895, health 2.12.1, `current` → `releases/2.12.1-4f953c8`, 백업 `backups/pre-2.12.1-4f953c8-1795093436668/`. Ghost 1(`메인`)·맡긴 일 200·프로젝트 9·연결 2 보존, runtime ready, 제공 UI 묶음에 새 코드 확인. Mac 셸 0.2.4와 iPhone 빌드 11은 바뀌지 않았다(화면은 Host가 제공).
- 한계: 시각 기준은 렌더링 미세 차이로 바이트까지 같지는 않다(비교기 임계값 안). 설치된 Mac 앱 창과 실물 iPhone에서 두 화면 수정을 직접 확인하지는 못했다.

### 새 메일 알림·Geist 1.0.0·iPhone 타이틀바와 2.12.0 운영 반영 — 2026-11-18

- 바꾼 것(`21983f8`): (1) `MailWatcher`가 메일 계정마다 5분 간격으로 받은편지함의 새 안 읽은 메일을 읽기 전용으로 확인해(UID 상한 이후만, 봉투 3통까지) 기본 Ghost의 대화에 알림을 한 번만 낸다. 첫 관찰과 UIDVALIDITY 변경은 알림 없이 기준만 잡고, 커서는 알림과 같은 원장 트랜잭션에 `settings`로 저장한다. 모델을 깨우지 않는다. (2) Geist 고정 커밋을 1.0.0(`cfeabcc`)으로 올리고 `desktop_pointer`·`desktop_keys`는 `background: true`가 기본, `headed: true`는 호출이 요청할 때만이며 실패해도 자동 대체하지 않는다. (3) 2.11.0에서 e2e를 실패시킨 iPhone 가로 1px 넘침의 원인은 타이틀바 버튼의 터치 영역 확장(`::after`, 바깥 9px)이 8px 가장자리를 1px 넘는 것이었고 `.ghost-titlebar { overflow-x: clip }`으로 닫았다.
- 검사: Host 1402+새 시험(메일 감시 7·PC 도구 갱신)·타입, UI 316, 셸 `cargo test`는 릴리스 스크립트가 통과시켰다. 목표 e2e 4개와 메일 e2e 16개 통과. iPhone 프로젝트 전체 e2e에서 `audit`·`iphone` 시각 기준 50개와 몇 개 기능 시험이 실패한다. 기준 이미지는 2026-11-10 이후 갱신되지 않았고(Space→Scope, Ghost 아바타 등 이후 UI 변경) 이번 1px 수정 전에는 1px 가드가 먼저 실패해 가려져 있었다. 기준을 다시 만들지 않았다.
- 실제 시험하지 않은 것: 실제 IMAP 서버로 새 메일 알림(운영에 메일 계정이 없고 가짜 IMAP·가짜 시계 시험만), 실제 Mac에서 Geist 1.0.0 백그라운드 입력(앱이 비활성일 때 입력을 무시하는 앱이 있을 수 있다고 Geist 문서가 적었다), 설치된 Mac 앱 창.
- 배포: [v2.12.0](https://github.com/a7garden/ghost/releases/tag/v2.12.0), 깨끗한 임시 worktree. 운영 PID 16776, 진행 중인 일 0·바쁜 대화 0 확인 후 Owner API로 설치. 새 PID 67175, health 2.12.0, `current` → `releases/2.12.0-21983f8`, 백업 `backups/pre-2.12.0-21983f8-1794995562739/`. Ghost 1(`메인`)·맡긴 일 200·프로젝트 9·연결 2 보존, runtime ready, 제공 UI 묶음에 새 코드 확인. `GET /api/update`의 `lastResult`는 설치 직후 한동안 이전 설치를 가리켰다. 다음 날 확인하니 `installed`(`2.11.2-d871be8` → `2.12.0-21983f8`)로 갱신돼 있었다. 새 Host가 시작을 확인한 뒤(`confirmStartup`) 결과 파일을 읽어 기록하기 때문이며, 설치 직후 이 값이 낡아 보이는 것은 오류가 아니다. Mac 셸 0.2.4와 iPhone 빌드 11은 네이티브 변경이 없어 올리지 않았다. 릴리스의 `Ghost Control.app`과 Geist는 1.0.0 묶음으로 바뀌었다.
- 남은 일: 2.11.2 설치 재시작 때 이미 취소된 일의 효과 3건(`uname -a`, `ls -l …`, `ssh -o BatchMode…`)이 「결과를 알 수 없음」 확인 요청으로 남았다(읽기 전용 명령). 소유자가 닫지 않았다.

### 메일 전체 받은편지함과 2.11.2 운영 반영 — 2026-11-18

- 바꾼 것(`d871be8`): 메일 화면이 계정 둘 이상이면 **전체 계정**(모든 받은편지함을 날짜순으로 합침)으로 열리고 고른 계정은 기억한다. 행마다 계정이 붙어 계정 간 같은 uid가 섞이지 않고, 답장은 받은 계정에서만 나간다. 목록은 90초마다와 화면 복귀 때 새 메일을 조용히 읽어 맨 위에 더한다. 새 메일·전달은 보내는 계정을 고른다. Host 코드는 바꾸지 않았다(UI만).
- 검사: UI 타입, UI 단위 316(새 8), 메일 e2e 16(새 3: 전체 받은편지함, 답장·보내는 계정·기억, 자동 갱신)과 기존 계정 전환 경합 시험 13개를 새 빌드로 통과. 릴리스 검사: Host 1402, UI 316, 셸 `cargo test`. 실제 IMAP 서버로는 시험하지 않았다(운영에 메일 계정이 없고 Host 메일 코드는 그대로).
- 배포: [v2.11.2](https://github.com/a7garden/ghost/releases/tag/v2.11.2), 깨끗한 임시 worktree(첫 시도는 셸 의존성 미설치로 중단, 설치 후 재실행). 운영 PID 13277, 진행 중인 일 0·바쁜 대화 0 확인 후 Owner API로 설치. 새 PID 16776, health 2.11.2, `current` → `releases/2.11.2-d871be8`, 백업 `backups/pre-2.11.2-d871be8-1794993306106/`. Ghost 1(`메인`)·맡긴 일 200·프로젝트 9·연결 2 보존, runtime ready, 제공 UI 묶음에 새 화면 코드 확인. 설치 직후 `lastResult`는 이전 2.11.1 기록이었고 새 Host의 시작 확인 뒤 갱신된다(위 2.12.0 절). 설치된 Mac 앱 창에서 직접 화면을 열어 확인하지는 못했다.

### 운영 Ghost 정리 — 2026-11-18

- 소유자 결정(아직 실사용 전이라 지워도 됨): 기본 Ghost `메인`을 뺀 Ghost 26명을 Owner API(`ghost.update` 은퇴 → `ghost.delete`)로 모두 삭제했다. 기본 Ghost는 코드가 삭제를 막는다(`the default Ghost cannot be deleted`). 삭제는 묘비(`deletedAt`)를 남기므로 과거 맡긴 일 작성자와 읽기 전용 기억이 유지된다. 프로젝트 9개는 담당이 없어 그대로다.
- 삭제 전 백업: `~/.local/share/ghost/backups/pre-ghost-purge-1794988819/`의 `ledger.db`·`pi.db`·`memory.db`(SQLite 온라인 백업, `integrity_check` ok). 복원은 이 사본으로 하되 별도 승인이 필요하다.
- 삭제를 막는 항목을 먼저 정리했다. 대기 중이던 맡긴 일 2건(「mini Gitea 404 저장소 10개…」, 「백업 제외 규칙 수정」)을 취소하고, 대기 승인 요청 19건을 거절하고(나머지 4건은 취소 때 함께 정리), 결과 불명 확인 6건은 '처리되지 않음'으로 닫았다(선택지가 승인·거절뿐이고 실제 처리 여부는 확인하지 않았다). 자동 활동 2개와 일정 2개를 삭제했다.
- 결과: 활성 Ghost `메인` 하나, 묘비 30개, `/api/state`의 맡긴 일 200건, 대기 결정 0건. health 2.11.1.
- 2.11.1은 11-17 09:27경 설치됐다(`GET /api/update`의 `lastResult`: `installed`, `2.11.0-7800802` → `2.11.1-beea660`). 아래 2.11.1 절의 `waiting` 기록은 그 시점 이전의 상태다.
- 이 작업의 한계: 정리 중 `/api/state` 조회와 명령이 느렸고(`/api/state` 15초) 처음 호출이 30초 제한에 걸려 Host가 잠시 응답하지 않았다. 프로세스는 유지되었고 이후 정상 응답했다. 원인은 조사하지 않았다.

### Mac 읽기 명령의 승인 요청 수정과 2.11.1 — 2026-11-17

- 원인: 2.11.0의 정책 기준(`classifyEffect`)이 Host 점검기가 직접 읽기를 거절한 Mac 명령(비공개 경로, 프로젝트 밖 재귀 검색)을 모두 「되돌릴 수 없는 외부 쓰기」로 분류했다. 그래서 `ls`·`du`·`grep`·`find`가 `host-command-irreversible`·`outside-mac`·`rule-of-two`에 걸려 소유자 전용이 되었고, 이전처럼 메인 Ghost가 먼저 검토하거나 자동 대기(30분)로 진행하지 못했다. 운영에서 Mac 관리 Ghost의 대기 중 승인 42건 중 다수가 이 명령들이었다.
- 수정(`beea660`): `provenHostCommandFacts`가 점검기가 받아들이는 읽기 전용 argv 형태를 Host가 직접 확인해 되돌릴 수 있는 쓰기(밖으로 나가는 것은 `git ls-remote`뿐)로 분류한다. 모델이 적은 위험 설명은 판정에 쓰지 않으며, 삭제 등 확인되지 않은 명령은 그대로 소유자 몫이다. 검사: Host 1402 통과, 새 테스트로 `ls /etc`는 `host-command` 검토, `rm`은 소유자 확인.
- 배포: [v2.11.1](https://github.com/a7garden/ghost/releases/tag/v2.11.1), `main` GitHub·Gitea 푸시. 설치는 Owner API로 요청했으나 맡긴 일 「백업 제외 규칙 수정」(대기)과 바쁜 대화 1개 때문에 `waiting`이다. 끊지 않고 유휴가 되면 설치된다. 이미 쌓인 승인 요청은 저장된 판정(소유자 전용)을 유지하므로 업데이트 뒤에도 소유자가 직접 처리해야 한다.

### 프로젝트(Scope) 기반과 2.11.0 운영 반영 — 2026-11-17

- 바꾼 것(`7800802`): 2.10.2 이후 Host 변경 전부(프로젝트 `Space`→`Scope` 전환과 설정 기록·되돌리기, 정책 규칙, 계기·계측, Mac 작업 공간 실행 환경, MCP 클라이언트, 실행 신뢰성)와 UI. 목표는 팀 전체 또는 프로젝트별이고, 목표 화면은 프로젝트별로 묶으며 프로젝트 화면에 「목표」 탭이 생겼다. 홈·맡긴 일 줄에 프로젝트 이름을 보인다. 표 미리보기 단축키 안내 `Enter Scope`를 `Enter Space`로, 문서 도구 이름을 「프로젝트 문서」로 바로잡았다. 문서(우선순위·UI 용어·구조·설계)를 이 모델에 맞췄다.
- 검사: Host 1401 통과·46 생략, UI 308 통과·타입·빌드, 릴리스 스크립트의 타입·테스트·`cargo test`·서명·매니페스트·묶음 검증 통과. 격리 Host에서 프로젝트 「목표」 탭 생성·목표 화면 묶음을 데스크톱으로, 프로젝트 탭 줄바꿈을 390px로 확인했다. 목표 e2e 8개 중 iPhone 「목표 흐름」 하나가 실패한다: 문서 가로 스크롤 너비가 화면보다 1px 넓다. 측정상 화면 밖으로 나간 요소는 없고 넓은 쪽은 타이틀바 오른쪽 칸이었지만 원인은 확정하지 못했고, 이전 릴리스에서 같은 검사가 통과했는지는 확인하지 않았다. 프로젝트 화면을 쓰는 나머지 e2e(`visual`·`project-mentions`·`audit`)는 아직 `/spaces` 경로와 `spaceIds`를 쓰므로 새 구조에 맞게 고치기 전까지 돌리지 않는다.
- 배포: [v2.11.0](https://github.com/a7garden/ghost/releases/tag/v2.11.0), 소스 `7800802`, `main` GitHub·Gitea 일반 푸시, 깨끗한 임시 worktree에서 `bun scripts/release.ts --publish`. 운영 PID 73919·진행 중인 일 0·busy 0을 확인하고 Owner API로 설치했다. `lastResult: installed`(`2.10.2-278900d` → `2.11.0-7800802`), 백업 `backups/pre-2.11.0-7800802-1794841827112/`, health 2.11.0·runtime ready, 새 PID 7217. Ghost 31·맡긴 일 200·결정 102·기기 1·프로젝트 9가 보존됐고 운영이 제공하는 UI 묶음에 새 화면 문구가 들어 있다. 셸 0.2.4·iPhone 빌드 11은 그대로라 앱 업데이트는 없다. 설치된 Mac 앱 창에서 직접 화면을 열어 확인하지는 못했다.

### 맡긴 일 화면 정보 정리와 2.10.2 운영 반영 — 2026-11-12

- 바꾼 것(`278900d`): 맡긴 일 상세·목록·스레드 패널에서 필요한 정보만 남겼다. 수정 횟수, 상태 줄의 결과 자료, 판정의 근거·수정 범위, 컨테이너 실행 환경, 위임 칸의 상위 일과 현재 일, 실행 기록의 도구 이름과 「완료」 글자, 목록 줄의 진행 막대를 뺐다. 끝난 일은 진행 막대·기한 대신 「N분 전 끝남」을 보인다.
- 틀린 정보 수정: 메인이 처리한 결과의 판정자를 「사용자 확인」 대신 「메인 Ghost」로 보이고 메인의 확인 내용을 사유로 보인다(판정 기록은 그대로 `owner`이며 UI가 결과 확인 결정의 `resolvedBy`로 구분한다). Host가 쓰는 영어 멈춤 이유는 한국어로 보이고, 판정으로 끝난 일은 이유 한 줄과 결과 칸의 사유로 나눴다. 기다리는 상태는 「응답 대기」로 읽는다.
- 검사: UI 295 통과·타입·빌드, 운영 원장 사본을 쓴 격리 Host(임시 루트, 비밀·`config.json` 없음)에서 실패·완료·하위 일이 있는 일과 목록을 데스크톱·390px로 확인한 뒤 사본을 지웠다. 릴리스 스크립트의 전체 검사·서명·매니페스트·묶음 검증 통과.
- 배포: [v2.10.2](https://github.com/a7garden/ghost/releases/tag/v2.10.2), 소스 `278900d`, `main` GitHub·Gitea 일반 푸시. 운영 PID 53781·busy 0을 확인하고 Owner API로 설치했다. `lastResult: installed`(`2.10.1-1d59a32` → `2.10.2-278900d`), 백업 `backups/pre-2.10.2-278900d-1794486738313/`, health 2.10.2·runtime ready, 새 PID 73919. Ghost 31·대화 410·맡긴 일 200·기기 1·Space 9 ID 보존. 운영이 제공하는 UI에서 메인이 수락한 일의 「메인 Ghost」 판정자, 끝난 일의 진행 막대 없음, 실행 기록의 도구 이름 없음을 확인했다. 셸 0.2.4·iPhone 빌드 11은 그대로다.

### 맡긴 일 하나에 같은 알림이 여러 번 오던 문제와 2.10.1 운영 반영 — 2026-11-12

- 원인: 운영 원장에서 기기·APNs 토큰은 하나였고 알림 행도 각각 달랐다. 다른 Ghost의 결과가 올라올 때마다 `결과 확인: <제목>` 결정 알림이 열리고, 메인이 몇 초 뒤 처리하면 같은 제목의 `decision-main` 알림이 또 생겼다. 수정 요청 회차마다 둘씩 반복되고 마지막에 `work_done`/`work_failed`가 붙어 맡긴 일 하나에 3~7개(예: `c85c8f22`·`c648a874` 7개)가 푸시됐다.
- 수정(`1d59a32`): 메인이 처리할 수 있는 결정은 열 때 알리지 않는다. 메인이 소유자에게 넘기거나(`leave`) 5분 안에 처리하지 않으면 그때 한 번 알린다(30초 점검). 메인이 처리한 결정은 이유를 담은 알림 하나만 남기고, 권한 허용 알림이 있으면 그것으로 대신한다. 결과 확인은 메인이 수락하든 수정 요청하든 별도 알림이 없고, 맡긴 일의 완료·실패 알림 하나로 알린다. 소유자만 정할 수 있는 결정은 지금처럼 바로 알린다.
- 검사: Host 1,094 통과·46 생략, 계약·Host 타입, 새 알림 검사 4개(결과 수정 요청 뒤 수락에 `work_done` 하나, 메인 처리 1건, 넘김·5분 대기, 소유자 전용 즉시 알림). 릴리스 스크립트의 전체 검사·서명·매니페스트·묶음 검증 통과.
- 배포: [v2.10.1](https://github.com/a7garden/ghost/releases/tag/v2.10.1), 소스 `1d59a32`, `main` GitHub·Gitea 일반 푸시. 운영 PID 18079의 단일 62062 리스너·busy 0을 확인하고 Owner API로 설치했다. `lastResult: installed`(`2.10.0-c79e585` → `2.10.1-1d59a32`), 백업 `backups/pre-2.10.1-1d59a32-1794485140872/`, health 2.10.1·runtime ready, 새 PID 53781이 `releases/2.10.1-1d59a32/Ghost Host.app`으로 운영 루트를 연다. Ghost 31·대화 410·맡긴 일 200·기기 1·Space 9의 ID를 보존했다. 셸 0.2.4·iPhone 빌드 11은 그대로다.
- 남은 확인: 실제 iPhone에서 다음 맡긴 일의 알림 수는 소유자 관찰로 확인한다.

### 오늘 변경 통합·디자인 반영과 2.10.0 운영 반영 — 2026-11-12

- 통합: `main`에 없던 오늘 변경을 검토 후 합쳤다. em dash 금지 지침(`d6965b1`), 결과 수락 메인 settle·백업 busy 상한·테스트 한도(`main-settles-accept-result`), 태그 기반 릴리스 워크플로(`20e1ef6`), Mac 관리 Ghost가 만든 현재 시각 주입 패치(`wt/ghost-clock/clock.patch`, 미적용 상태였음 → transcript에서 스탬프를 떼는 방식으로 고쳐 적용)와 소유자 승인된 11-11 홈 화면 지시 1~5(정본 checkout의 미커밋 변경)다.
- 검토로 고친 것: 워크플로 guard가 저장소 없이 `gh`를 불러 언제나 「없음」으로 판단하고 드래프트를 지워 Mac 게시를 깨뜨릴 수 있었고, 태그로 시작한 CI는 release.ts의 「태그가 없어야 함」 가드에서 항상 실패했다(guard는 Release가 있으면 무조건 건너뛰고, CI는 `GHOST_RELEASE_TAG_PUSHED=1`로 태그가 이 커밋을 가리키는지만 본다). 결과 수락에 추천 승인이 붙어 「추천대로 처리」로 일괄 수락될 수 있었다(UI에서 제외). 메인의 수정 요청 사유가 담당 Ghost에 전달되지 않았다(verdict에 note 포함). 완료 기준 없는 결과도 메인이 처리할 수 있었다(기준 필요).
- 디자인(디자이너 Ghost의 소유자 승인 명세 4편을 bespoke-ui로 다듬어 구현): 결정 카드 1편(결과 확인은 메인 요약 본문 + 「전문 보기」, 종류 표시가 카드의 유일한 색, 급한 카드 우선), 2편(접힌 행 「마감 N분」·스와이프/`L`로 나중에, 대화 선택지·폼을 데이터 모양별 형태로, 보낸 메시지 즉시 표시·오프라인 큐·「다시 보내기 · 버리기」, 모바일 상단바·도크 본문색), 재연결 UX(4초 무표시 → 재연결 중… → 20초 뒤 연결 끊김, 복귀 시 화면 유지, 기기별 스냅숏 캐시, iOS 셸 프로브·첫 실제 프레임 뒤 로딩 해제), 작업 대화(판단 → 근거 → 행동 상태 바, 모바일 sticky, 가로 스크롤 제거, 소유자 턴 좌측 선). 푸시 Ghost 초상화(2편 §4.2)는 새 iOS 확장 타깃이 필요해 소유자 결정으로 다음 릴리스로 미뤘다.
- 검사: Host 1,090 통과·46 생략, UI 293, Host·계약·UI 타입, 릴리스 스크립트의 셸 Rust 검사·전체 빌드·Developer ID·업데이터 서명·IPA `aps-environment=development`·묶음 왕복 검증. 격리 Host(시드 데이터)에서 390px·1280px, 라이트·다크로 홈·확인할 일·결과 카드·작업 페이지(sticky 바, 긴 URL·도구 이름 줄바꿈, 시트 가로 넘침 0)·호스트 강제 종료 시 2초 무표시/7초 재연결 중…/23초 연결 끊김·오프라인 두 메시지 대기 후 재기동 시 순서대로 전송을 확인했다.
- 독립 검토: 작업자는 Claude(Codex 할당이 Claude로 대체됨)와 GLM이었다. Claude 작성분은 cross-reviewer(실제 GLM-5.3로 대체 실행, 지적만 생성하는 비상 검토)로, GLM 작성분은 Claude Opus deep-reviewer로, Codex/MiniMax 작성 브랜치는 Claude Sonnet과 GLM 검토로 봤다. 지적(선택지 화살표 키 즉시 전송, 같은 값 재선택 시 새 requestId, iOS 단일 숫자 필드 제출 불가, 네트워크 실패 행 영구 대기, 같은 문구 재전송 실패 은폐, 연결 배너가 sticky 작업 바 버튼을 가림 등)은 메인이 코드로 확인한 뒤 모두 고쳤다.
- 배포: [v2.10.0](https://github.com/a7garden/ghost/releases/tag/v2.10.0), 소스 `c79e585`, `main` GitHub·Gitea 일반 푸시. 운영 PID 68811의 단일 62062 리스너·`releases/2.9.0-9fa6afe`·busy 0을 확인하고 Owner API로 설치했다. `lastResult: installed`(`2.9.0-9fa6afe` → `2.10.0-c79e585`), 백업 `backups/pre-2.10.0-c79e585-1794466903543/`, health 2.10.0·runtime ready, 새 PID 18079가 `releases/2.10.0-c79e585/Ghost Host.app`으로 운영 루트를 연다. Ghost 31·대화 401·맡긴 일 200·기기 1·Space 9의 ID 누락 없음. 제공 UI 자산에 새 규칙이 실린 것을 확인했다. 셸 0.2.4는 그대로, iPhone은 빌드 11.
- 남은 확인: 설치된 Ghost.app 창은 다른 Space에 있어(`visible: false`) 앞으로 끌어오지 않았고 새 화면을 앱 안에서 직접 보지 못했다. iPhone 빌드 11 설치(iPhone 앱 「앱 업데이트」)와 실기기 복귀·VoiceOver 확인은 소유자 몫이다. 정본 checkout(`em-dash-ban-20261112` 브랜치)의 11-11 홈 변경 미커밋 사본은 같은 내용이 `main`에 들어갔지만 소유자 작업 트리라 그대로 두었다. 운영 로그의 `Indexed memory history is immutable`(약 5천 건)은 이번 변경 전부터 있던 기억 색인 충돌로, 이번 범위 밖이다.

### 웹 접속(ghost.a7garden.com)과 2.9.0 운영 반영 — 2026-11-12

- 소유자 결정: 공개 주소지만 소유자만 쓴다. 로그인은 Cloudflare Access 이메일 인증코드, 허용 주소는 `a7garden@icloud.com` 하나.
- Cloudflare(계정 `7b0997ef…`, 소유자 대시보드 세션으로 설정): IdP `One-time PIN` 추가, 재사용 정책 `Ghost owner`(email include), Access 앱 `Ghost`(`ghost.a7garden.com`, AUD `795d0d71…`, 세션 168h, 자동 IdP 이동, HttpOnly·SameSite=Lax 쿠키). 원격 관리 터널 `ghost`(`765d8841-e01e-43e0-8556-7ff60734a4a2`)의 ingress는 `ghost.a7garden.com` → `http://127.0.0.1:62062`, 나머지 404. DNS `ghost` CNAME(프록시)은 Access 앱을 만든 뒤에 추가했다. Mac Studio에 Homebrew `cloudflared` 2026.10.7을 설치하고 LaunchAgent `com.a7.ghost-cloudflare`로 띄운다.
- Host: `cloudflareAccess`가 가리키는 Host 헤더의 요청은 UI·`/api/health`를 포함해 모두 Access JWT(RS256·AUD·발급자·만료·허용 이메일) 검증을 통과해야 하고, 통과하면 소유자다. 그 origin에는 소유자 토큰을 주입하지 않는다. UI는 Access 세션 만료 리디렉션을 받으면 페이지를 다시 읽어 로그인으로 간다.
- 검사: Host `api`·`cloudflare-access` 44 통과, Host 타입, UI 232 통과·빌드. 독립 Codex 검토(교차 벤더) 지적 없음.
- 배포: [v2.9.0](https://github.com/a7garden/ghost/releases/tag/v2.9.0), 소스 `9fa6afe`. 2.8.1은 모르는 설정 키를 거절하므로 먼저 키 없이 설치했다(실행 중 맡긴 일 때문에 09:32–10:39 `waiting`, 끊지 않음). 2.9.0 runtime ready·Ghost ID 보존을 확인한 뒤 `config.json`에 `cloudflareAccess`를 넣고(이전 값 `~/.local/share/ghost/backups/ghost-config-before-web-access-20261112.json`) busy 0에서 `launchctl kickstart -k`로 재기동했다(PID 68597 → 68811).
- 운영 확인: 인증 없는 `/`·`/api/state`·`/api/health`는 Access 로그인으로 302. 엣지를 거치지 않고 같은 Host 헤더로 직접 보낸 요청은 JWT 없음·위조 모두 401. tailnet origin health 200. 소유자 코드로 실제 로그인한 검사 브라우저에서 홈 화면, `/api/state` principal `owner`·Ghost 31·runtime ready, 터널을 거친 이벤트 스트림 200, `__GHOST_TOKEN__` 미주입을 확인했다.
- 되돌리기: 2.8.1로 돌릴 때는 먼저 `config.json`에서 `cloudflareAccess`를 지운다(백업 파일로 교체). 웹만 끄려면 `launchctl bootout gui/$UID/com.a7.ghost-cloudflare`, 공개 자체를 없애려면 Cloudflare에서 DNS `ghost`와 터널을 지운다.

### macOS 권한 중복 요청 수정과 2.8.1 운영 반영 — 2026-11-12

- 원인: Host가 번들 없는 실행 파일 `releases/<버전>/ghost`여서 TCC가 경로(`identifier_type=Path`)로 기억했다. 업데이트마다 새 앱으로 취급돼 같은 권한을 다시 묻고, 시스템 설정 「앱 관리」에 릴리스마다 `ghost` 줄이 늘었다(7줄). 「앱 관리」 요청은 Host가 띄운 Chrome의 GoogleUpdater였고, 「문서」·사진·전체 디스크 요청은 Ghost 셸 명령이었다. `ls -d ~/Documents/Workspace/Projects/*`는 응답 없는 동의 창 앞에서 2시간 멈췄고, `find / …`도 같은 요청을 일으켰다. 등록된 문서 공간은 모두 `~/Workspace/Projects` 아래라 원인이 아니었다.
- 수정: Host를 `Ghost Host.app`(`dev.projectoxi.ghost.host`, Developer ID)으로 감싸고, `releases/<name>/ghost`는 번들 실행 파일을 exec하는 셸 shim으로 바꿨다. 같은 서명 번들을 서로 다른 경로 두 곳에서 launchd로 띄운 실험에서 TCC 주체는 둘 다 번들 ID였고, 맨 실행 파일은 경로였다. 실행 중인 Host는 자기 번들을 Launch Services에 등록한다. Chrome은 `exec-responsible`(책임 프로세스 disclaim)로 시작해 자기 자신이 책임 프로세스가 된다. 컴파일한 시험 번들에서 example.com을 연 Chrome의 responsible pid가 Chrome 자신이었다. 무인 셸 명령은 보호 폴더 경로를 쓰거나 `/`·`/Users`·홈·`~/Library`를 재귀로 훑으면 실행 전에 거부한다.
- 검증: Host 1,073 통과·46 생략, UI 230, 셸 Rust 28, 계약·Host·UI 타입, 전체 빌드·Developer ID·업데이터 서명·매니페스트·묶음 왕복 검증(두 번들 서명 포함). 운영 중인 2.7.2와 같은 업데이터 코드(`main` 3b1ce04)가 새 묶음의 tar 검사·파일 검증·shim 경유 `ghost version`을 통과했다. 독립 Codex 검토의 가드 누락 3건(`rg --files /`, `env -i find /`, `cp -r ~`)을 고쳤다.
- 배포: [v2.8.1](https://github.com/a7garden/ghost/releases/tag/v2.8.1), 소스 `6ce871a`. 셸 0.2.4와 iPhone 빌드는 그대로다. 대기 중이던 2.8.0 설치 요청을 취소하고 이를 포함하는 2.8.1로 바꿔 요청했다. 실행 중인 맡긴 일 때문에 08:15부터 08:33까지 `waiting`이었고 끊지 않았다. `lastResult: installed`(`2.7.2-f615c74` → `2.8.1-6ce871a`), 백업 `~/.local/share/ghost/backups/pre-2.8.1-6ce871a-1794439981537/`, health 2.8.1·runtime ready. PID 97271의 단일 62062 리스너가 `releases/2.8.1-6ce871a/Ghost Host.app/Contents/MacOS/ghost`로 운영 원장을 연다. 번들 서명·Launch Services 등록·`browser/chrome-launch`를 확인했다. Ghost·대화·Space·기기·연결 ID 누락은 없다. 상태 창에서 빠진 맡긴 일 8개는 원장에 있음을 확인했다.
- 소유자 몫: 이후 macOS는 `Ghost Host`에 대해 권한마다 한 번만 묻고, 그 답은 업데이트 뒤에도 유지된다. 시스템 설정의 기존 `ghost` 줄은 지난 릴리스 경로를 가리키므로 `−`로 지워도 된다.

### 노란 표시 기준 수정과 2.7.2 운영 반영 — 2026-11-11

- `ghostPresence`에서 최근 24시간의 실패 이력을 현재 `attention`으로 바꾸던 분기를 지웠다. 노란 띠·초상 테두리는 지금 답할 결정이나 실제 차단 상태에만 남기며, 종료된 실패와 하위 작업은 기존 맡긴 일·알림 이력에 보존한다. 승인 답변 뒤 표시가 해제되고 실제 차단 표시는 유지되는 사이드바 회귀 검사 10개가 통과했다.
- [v2.7.2](https://github.com/a7garden/ghost/releases/tag/v2.7.2), 소스 `f615c74`. 2.7.1의 worktree 산출물 기준 경로·브라우저 오류 분류 수정도 포함한다. Host 1,048 통과·8 생략, UI 230, 셸 Rust 28, 계약·Host·UI 타입과 전체 빌드·Developer ID·업데이터 서명·매니페스트·묶음 검증을 통과했다. 셸 0.2.4와 iPhone 빌드는 그대로이며 공증은 기존 방식대로 생략했다. 산출물은 정본 `dist/release/2.7.2/`에 보존했다.
- 기존 2.7.1 대기는 실제 모델 작업 때문이었고 busy 표시는 정상 해제됐다. 대화·작업을 끊지 않고 이전 설치 요청만 취소한 뒤 유휴 상태에서 2.7.2를 요청했다. `lastResult: installed`(`2.7.0-f2871d2` → `2.7.2-f615c74`), 백업 `~/.local/share/ghost/backups/pre-2.7.2-f615c74-1794406836274/`, health 2.7.2·runtime ready를 확인했다. PID 45296의 단일 62062 리스너·운영 DB 루트·실행 파일 경로·서명과 기존 Ghost·대화·맡긴 일·Space·기기·연결 ID 보존을 확인했다.
- Host 제공 UI와 설치된 Mac 앱의 실제 접근성 트리에서 리서치·문서 작가·밸런스·사용량·Mac 관리가 불필요한 확인 표시 없이 보이는 것을 확인했다. 실제 확인 요청이 있는 메인만 노란 표시를 유지했다. 브라우저 오류는 없었으며, 앱 창을 강제로 앞으로 가져오거나 포인터·키보드를 사용하지 않았다.

### 도구 실패 원인 조사 — 2026-11-11

- 운영 Pi 기록의 최근 24시간(마지막 도구 결과 13:24:45 UTC 기준)은 호출 6,847건·실패 612건이었다. 설치 2.7.0 이후 구간은 134건·실패 11건이다. 실패 집계는 권한 거절·마감 초과·공급자 오류·모델 인수 오류도 포함하며, 전부 Host 결함이라는 뜻은 아니다.
- worktree 실행 환경의 cwd와 `write`/`edit` 결과 판별·`publish_artifact`의 기준 디렉터리가 달랐다. 호출 환경의 권한 검사된 실제 경로를 세 곳에서 함께 사용하도록 고쳤다. 실제 Git worktree에서 원본 저장소와 다른 바이트를 쓰고, 산출물 재열기와 거절된 편집의 `denied` 기록을 확인한 도구 검사 33개가 통과했다.
- 브라우저 CLI가 종료 코드 1로 보낸 선택자 오류도 Host가 일반 불명확 오류로 바꿨다. 원문은 비밀을 포함할 수 있어 저장·전달하지 않고, 없는 선택자·지난 요소 참조만 고정된 오류 분류로 보존한다. 나머지는 종료 코드를 남기며, 비밀 입력·소유자 입력 배치와 효과 복구 정책은 그대로다. 관련 검사 3개·11개 단언과 설치된 실제 CLI를 연결한 격리 선택자 실패 확인을 통과했다. 예전 일반 오류에서 버린 원인은 복구할 수 없다.
- `activity_read`의 HTTP 406은 GitHub `beojoo/twillroom-v1` PR #3 diff의 20,000줄 상한이었다. 같은 읽기 요청 1회로 공급자 응답을 확인했다. 누락된 diff를 성공처럼 다루거나 자동 재시도하지 않는다.
- 확인할 일이 없는 Ghost의 노란 띠는 `ghostPresence`가 최근 24시간의 실패한 맡긴 일(하위 작업 포함)을 실제 결정 대기와 같은 `attention`으로 분류해서 생겼다. 설치 UI와 운영 상태를 대조했으며, 이번 조사에서 UI 표시 기준은 바꾸지 않았다. 네이티브 Ghost 창은 현재 Space에서 접근되지 않아 Host 제공 UI에서 확인했다.
- [v2.7.1](https://github.com/a7garden/ghost/releases/tag/v2.7.1)(`a8a6122`)을 `main`에 통합하고 Gitea·GitHub에 일반 푸시했다. Host 1,048 통과·8 생략, UI 229, 셸 Rust 28, 계약·Host·UI 타입과 전체 릴리스 빌드·Developer ID 서명·업데이터 서명·해시·묶음 검증을 통과했다. 두 변경의 강한 독립 검토는 최종 응답 메타데이터가 Codex Sol인 검토에서 P0–P2가 없었다. 셸 0.2.4·iPhone 빌드는 유지하며 공증은 기존 릴리스 방식대로 생략했다. 검증한 배포 산출물은 정본 `dist/release/2.7.1/`에 보존했다.
- 운영 PID 78864의 실행 파일·단일 62062 리스너·운영 DB 루트를 재확인한 뒤 Host 자체 업데이트를 요청했다. 서명 검증된 `releases/2.7.1-a8a6122/` 스테이징과 해당 바이너리의 버전·서명을 확인했으나, 마지막 Owner API 관측은 `waiting`이었다. 기획의 direct/work·디자이너 work·기억 관리 work가 busy라 중단하지 않았다. 현재 버전·`lastResult`는 여전히 2.7.0 설치 결과이며, 2.7.1 적용·재시작 뒤 준비 상태·상태 보존·설치 앱 확인은 미완료다.

### iPhone 푸시 알림 — 2026-11-12 운영 수신

- 소유자의 멤버십 갱신 결제 뒤 푸시 권한을 포함하는 iPhone 빌드 10·Host 2.8.0을 준비했다. 릴리스는 프로젝트의 `Ghost.entitlements`를 그대로 사용하고, 내보낸 IPA의 서명·내장 프로필 양쪽에서 `aps-environment=development`를 확인한다. 권한을 빼서 서명하는 우회는 제거했다.
- 검증: Swift 패키지 29개 검사, iOS Release 시뮬레이터 빌드, 알림 탭 이동·셸 이벤트 UI 검사 6개, 릴리스 스크립트 Bun 구문 빌드를 통과했다. 서명·발송 상태 전이·페이로드 크기 제한은 작성자와 다른 공급자인 실제 Anthropic의 독립 검토에서 지적이 없었다. GLM으로 대체된 별도 검토는 강한 독립 수용으로 세지 않았다.
- Host 알림 검사 57개·423개 단언과 타입 검사를 통과했다. 새 APNs 등록 시점 이전의 누적 알림(관측 시 805개)은 푸시로 보내지 않고 받은 알림에는 남긴다. 앱 재실행·토큰 교체는 등록 시점을 유지하고, 토큰 삭제·기기 해제는 지운다. 느린 발송의 중복 tick, 발송 중 철회·토큰 교체, 이전 토큰의 지연된 410 응답을 격리된 전송 경계로 확인했다.
- [Apple의 4096바이트 제한](https://developer.apple.com/library/archive/documentation/NetworkingInternet/Conceptual/RemoteNotificationsPG/CreatingtheNotificationPayload.html)에 맞춰 JSON 이스케이프·UTF-8 바이트를 계산해 긴 알림 미리보기만 줄인다. 한글·이모지·제어 문자·정확한 경계에서 검사했으며, 제목·알림 ID·받은 알림 원문·읽지 않음 상태는 보존한다.
- 2026-11-11에는 Apple이 결제 반영 전이라 팀을 무료 `Personal Team`으로 취급해 푸시 프로필과 APNs 키를 거부했다. 2026-11-12 같은 개인 유료 팀 W5SAS95CBV로 푸시 서명 archive가 통과했다(조직 계정 불필요).
- APNs 키 `P6RNHSQ7PW`(Sandbox, 팀 범위)를 만들어 Host `secrets/apns/`(0600)와 `~/Documents/IMPORTANT/apple-apns/`(0600)에 두고 다운로드 사본은 지웠다. 운영 `config.json.apns`를 설정했다(이전 설정 백업 `backups/pre-apns-config-1794436314.json`). 가짜 기기 토큰으로 보낸 Sandbox 요청이 `BadDeviceToken`을 돌려줘 키 인증을 확인했다. Production 키는 TestFlight·App Store 배포 때 따로 필요하다.
- [v2.8.0](https://github.com/a7garden/ghost/releases/tag/v2.8.0)을 게시했다(Host 1,029 통과·46 생략, UI 230, Rust 28, 내보낸 IPA의 `aps-environment=development` 확인). 운영에는 이를 포함한 2.8.1이 설치됐다. 기기 `iPhone`은 `pushEnabled: true`, 활성화 시점 `device.push.since`가 기록됐다. 이후 결정·메시지 알림이 생성 3초 안에 발송 표시됐고, 미발송 대기는 0개다. 소유자가 iPhone에서 알림 수신을 확인했다. 알림 탭 이동과 앱을 닫은 상태의 승인·완료 알림을 따로 나눈 실기기 확인은 아직 기록하지 않았다.

### GitHub `main` 병합과 2.7.0 설치 — 2026-11-11

- 로컬 `main`(`ce1d4a5`)과 GitHub `main`(`30c0637`)의 갈라짐을 병합 커밋 `f2871d2`로 합쳐 Gitea·GitHub `main`에 일반 푸시했다. 충돌 9개 파일 가운데 브라우저는 로컬의 소유자 입력 관찰을 기준으로 승인 대기 세션 유지·지난 ref 거부·승인 전 확인 실패의 거절 처리·아이디 비가림을 옮겼다. `protectOwnerInput`은 쓰지 않고, 알려진 필드에 소유자가 입력하면 URL이 바뀔 때까지 그 탭 캡처를 막는다(실제 Chrome 회귀 검사). 휴대폰 하단 탭은 셋을 유지하고 메일은 명령 검색으로 연다.
- 검사: Host 1046 통과·8 생략(실제 Chrome·Obscura 포함), UI 229, 계약·Host·UI 타입. 브라우저 병합은 Codex 독립 검토에서 P0–P2가 없었고 P3(분류기가 놓친 코드 칸)를 위 탭 잠금으로 반영했다.
- 소유자 지시(「고치고 운영에 올려」)로 배포 보류 중이던 2.5.0 내장 기억·2.6.0 협업과 셸 변경을 포함한 `main`을 그대로 올렸다. 첫 설치는 실행 검증에서 `config.json: unknown key memory`로 멈췄다. 운영 원장 사본으로 버전 7→9 이관과 Ghost·대화·맡긴 일·효과·결정·기기·Space ID 보존, `integrity_check` ok를 먼저 확인했다.
- 운영 `config.json`을 `backups/pre-2.7.0-config-1794401726.json`(0600)에 두고 `memory` 키만 지운 뒤 [v2.7.0](https://github.com/a7garden/ghost/releases/tag/v2.7.0)을 Owner API로 설치했다. `lastResult: installed`(`2.5.1-d8a1c8e` → `2.7.0-f2871d2`), Host 백업 `backups/pre-2.7.0-f2871d2-1794401747291/`, health 2.7.0·runtime ready, 단일 62062 리스너(PID 78864)·`codesign --verify --strict` 통과. Ghost 29·대화 307·Space 9·기기 1·연결 2의 ID와 맡긴 일 목록을 보존했다. 저장 형식이 바뀌었으므로 자동 롤백 대상은 아니다.
- 기억 이관: 설치 뒤 Oxibrain을 `admin export`로 내보내 원장의 완료된 `memory_retain` 효과 124개와 episode ID로 모두 대조했다(앞선 스냅숏 58개는 원문 동일). 작성 Ghost별 18개 파일 `/team/<ghostId>/oxibrain.md`로 Owner API에 쓰고, 메인 Ghost에서 18개 모두 보이며 124개 원문이 빠짐없음을 확인했다. `~/.oxi/brain`·기억 관리 Ghost는 지우지 않았다.
- 제공 UI(데스크톱·390px)에서 확인할 일 한 줄 목록과 「나중에」, 휴대폰 하단 탭 셋·위쪽 설정 버튼을 확인했다. 설치 앱은 이미 0.2.4이며, 띄웠지만 창이 현재 Space에서 잡히지 않아 네이티브 창 확인은 하지 못했다.
- iPhone: `v2.7.0`의 `Ghost.ipa`(0.1.0 (9), SHA-256 `8490b2fc…`)를 페어링된 등록 iPhone 14에 `xcrun devicectl device install app`으로 설치했다(같은 빌드 위 재설치, 앱 데이터 유지). 실행 직후 Host의 기기 `iPhone` `lastSeenAt`이 갱신되어 2.7.0에 연결됨을 확인했다.

### 브라우저·금고·메일·문자 — 2026-11-11 (설치 대기)

- [v2.5.1](https://github.com/a7garden/ghost/releases/tag/v2.5.1), 소스 `d8a1c8e`(`release/browser-vault-20261111`). 운영 2.4.6의 목표·연결·OAuth·Toss를 보존한 별도 릴리스다. 셸 0.2.2·iPhone 0.1.0 (9)는 바꾸지 않았다. Developer ID·업데이터 서명·매니페스트·묶음 검증을 통과했으며 공증은 하지 않았다.
- 릴리스 검사: 계약·Host·UI 타입, Host 948 통과·11 생략, UI 220 통과, 셸 Rust 21 통과. 통합 `main`은 Host 1025 통과·11 생략과 UI 220 통과 뒤 마지막 브라우저 델타의 타입·실제 전송 복구 검사 9개·117개 단언을 다시 통과했다. 독립 검토의 SMTP STARTTLS·HTML 메일·네이티브 필드·비공개 관찰 손실 지적을 수정했고, 마지막 창 종료 델타의 실제 Anthropic 응답 6/6을 확인한 읽기 전용 검토에서 P0–P2가 없었다.
- Host가 검증·스테이징한 `releases/2.5.1-d8a1c8e/`의 실제 `obscura`와 패치된 `agent-browser`를 별도 임시 상태로 실행한 `browser.test.ts`는 34 통과·421개 단언이었다. 운영 `current`나 상태 루트로 두 번째 Host를 띄우지 않았다.
- 구현 통합점 `5dd3491`은 로컬 `main`과 mini Gitea `main`에 반영했다. GitHub `main`은 병행 변경 `30c0637`로 일반 푸시가 거부되어 자동 병합·강제 푸시하지 않았다. 검증한 통합본은 GitHub `browser-vault-integrated-20261111`, 배포본은 `release/browser-vault-20261111`에 보존했다.
- 운영 PID 18566의 실행 경로·62062 리스너·운영 DB 루트를 확인하고 Owner API로 설치를 요청했다. 설치 전 busy 대화가 6개였으며, 다운로드·묶음 검증 후 180초 관찰 구간은 `waiting`으로 끝났다. 그때 운영은 **2.4.6**, `lastResult`도 기존 2.4.6 설치 결과였다. 대화·작업을 끊거나 수동 재시작하지 않았다.
- 다음 Host 시작용으로 운영 `config.json`의 기존 `browser` 설정을 보존하며 `obscura.executable`을 `~/.local/share/ghost/current/obscura`의 절대 경로, `loginOrigins`를 빈 배열로 추가했다. 설치 전 보존 비교 기준은 Ghost 29·대화 282·목록에 노출된 맡긴 일 200·기기 1·Space 9·연결 2·목표 0이며, ID 목록은 로컬 `/tmp/ghost-mailtest/production-before.json`(0600)에만 두었다.
- 설치 완료·health/runtime ready·ID 보존·새 제공 UI 자산은 아직 수용하지 않았다. Host가 유휴가 되어 자체 적용한 뒤 Owner API로 확인해야 한다. Mac 콘솔은 `DESKTOP_LOCKED`로 네이티브 화면 확인이 막혀 있고 잠금을 우회하지 않았다. 실제 제공자 메일 로그인·실제 CAPTCHA·물리 iPhone·권한 승인 후 실제 인증문자는 별도 소유자 입력/권한이 필요하다.

### 토스증권 조회·금고 API 키 — 2026-11-11

- [v2.4.6](https://github.com/a7garden/ghost/releases/tag/v2.4.6), 소스 `189b707`(브랜치 `toss-assets-246`). 운영 2.4.5(`15a0428`) 위에 금고 `api` 종류와 `toss_read`만 더했다. `main`에는 같은 네 커밋을 옮겼다. 설계는 [에이전트 능력](agent-capabilities.md#decisions)의 Service API keys·Toss Securities.
- 소유자 결정: API 자격증명은 Host `secrets/`가 아니라 금고를 확장해 Ghost별 부여·보안 양식·암호화 이력·백업을 그대로 쓴다. `api` 값은 페이지에 채우지 않고 Host 통합만 읽는다. 토스 키는 주문도 가능하므로 클라이언트가 읽기 GET 경로 허용 목록만 보낸다.
- 검토: UI(GLM 작성)는 Opus 검토, Host(Claude 작성)는 GLM 검토 뒤 소유자가 승인한 예비 한도로 Codex(`openai-codex/gpt-6.1-sol`, 실제 응답 메타데이터) 검토. Codex의 P1(삭제 후 같은 id로 다시 만든 항목이 이전 토큰을 재사용)·P2(오래된 자격으로 재발급)는 토큰을 클라이언트 ID와 비밀 다이제스트에 묶고 사용 직전마다 금고를 다시 읽도록 고쳤다. GLM P3 두 건, Opus P3 한 건도 반영했다. 세션의 `retry.usageReservePct`는 소유자 승인으로 이 세션에서만 0으로 낮췄다.
- 검증: 릴리스 Host 825 통과·10 생략, UI 189, Rust, 계약·Host·UI 타입·빌드·Developer ID·업데이터 서명·매니페스트·묶음 검증. `main` 통합본 Host 910 통과·10 생략, UI 189. 실제 토스 서버에 무효 자격을 보내 `invalid_client` 401이 「키 거절」 안내로 바뀌는 것을 확인했다. 공증은 기존 방식대로 생략했다.
- 운영 자체 업데이트 완료: `lastResult: installed`, `2.4.5-15a0428` → `2.4.6-189b707`, 백업 `~/.local/share/ghost/backups/pre-2.4.6-189b707-1794350718346/`. health 2.4.6·runtime ready, PID 18566의 단일 62062 리스너·운영 루트·설치 실행 파일 `codesign --verify --strict` 확인. Ghost 28·대화 213·맡긴 일 156·기기 1·Space 9의 기존 ID와 금고 항목 209개를 보존했다.
- 운영 UI(Host 제공 화면)에서 설정 › Ghost의 **자산 0/1 · 토스증권 조회**(잠금 표시)와 금고 › 새 항목의 **API 키**(주소·클라이언트 ID·비밀 키)를 열어 확인했고 저장하지 않았다. 콘솔 오류 없음. Mac 앱 창의 네이티브 확인은 하지 않았다.
- 전용 Ghost **자산**(`01a1c7a6-d0b4-70ee-a1b6-7c0ec77205ae`, 기본 모델, 도구 `toss_read`·`vault_list`·`vault_request`·`web_search`·`web_read`, PC 실행 없음)을 만들었다. 설치 모델이 「계좌 목록 조회」 요청에 `toss_read`를 호출해 키 없음 거절을 받고 `vault_request`로 `https://openapi.tossinvest.com`용 `api` 보안 양식을 소유자에게 올린 것을 확인했다. 실제 계좌 응답은 소유자의 키 발급·허용 IP(현재 공인 IP `175.118.51.5`) 등록·보안 양식 입력 뒤에 확인한다.
- 저장 형식 지문은 바뀌지 않았다(`api`는 금고 메타데이터의 새 종류). 2.4.5로 돌아가면 예전 Host는 `api` 항목을 알지 못해 그 항목의 사용만 실패한다.

### 서비스 선택형 연결·Ghost 연결 지원 — 2026-11-11

- [v2.4.5](https://github.com/a7garden/ghost/releases/tag/v2.4.5), 소스 `15a0428`(브랜치 `release/service-connections-20261111-v244`). 운영 2.4.4(`ab57e70`)의 목표 기능을 보존하고 연결 변경만 옮겼다. `main`의 기억·협업·네이티브 미수용 후보는 포함하지 않는다. 후속 릴리스도 현재 운영 기능을 보존해야 한다.
- 서비스 목록·계정 아이콘 그리드·메일 자동 서버 설정·직접 API 연결·메인 Ghost에게 연결 맡기기를 제공한다. OAuth 앱이 없는 Google·Outlook·X·Notion·Slack은 최초 앱 등록과 소유자 로그인/동의가 필요하다. 운영의 다섯 서비스는 아직 앱 미등록이며 실제 제공자 OAuth 로그인 수용으로 세지 않는다.
- 발급 키는 Host가 발급처의 단일 입력 필드에서 캡처해 브라우저 출력에서 가린 뒤 소유자 승인으로 저장·인증 확인한다. 금고 참조도 지원한다. API 권한은 Ghost별로 부여하고 외부 쓰기는 확인한다(Slack GET RPC 포함). 자동 활동은 계정을 새로 등록하지 못한다.
- mini Gitea의 `garden` 계정을 직접 연결했다. 토큰은 `read:repository,read:issue,read:user`만 허용하며 Host 비밀 저장소 밖에 남기지 않았다. 설치된 Host의 실제 인증 검사와 운영 UI의 「인증 확인됨」을 확인했다. 메인의 연결 목록·등록·API 요청 도구 3개를 소유자 API로 허용했고 기존 브라우저·금고 권한은 유지했다.
- 검증: 릴리스 Host 813 통과·10 생략, UI 185, Rust 21, 계약·Host·UI 타입·빌드·Developer ID·업데이터 서명·매니페스트·묶음 검증. 연결 e2e 5개, 실제 Chrome의 캡처 원점·필드 선택·텍스트 가림·스크린샷 차단·재캡처 검증이 통과했다. 메일/Notion 인증과 도움 요청의 모델 실행은 e2e에서 실물 수용하지 않았다. 공증은 기존 배포 방식대로 생략했다.
- 실제 응답 메타데이터가 `anthropic/claude-opus-5-5`인 독립 검토 두 건에서 OAuth/원본 계정과 모델 도구/UI 경계를 검토했다. 토큰 갱신의 소스 서명 키 보존, Google 시크릿, 즉시 인증 폐기, Slack 읽기 분류, 캡처 후 가림과 handoff 보존, 권한만 수정할 때 인증 유지, 인증 검사 큐 교착/경쟁을 교정했다. 도구 목록을 복제한 UI 검사는 삭제했다.
- 운영 자체 업데이트 완료: `lastResult: installed`, `2.4.4-ab57e70` → `2.4.5-15a0428`, 백업 `~/.local/share/ghost/backups/pre-2.4.5-15a0428-1794349760056/`. health 2.4.5·runtime ready, PID 6603의 단일 62062 리스너·운영 루트·설치 실행 파일 서명을 확인했다. Ghost 28·대화 213·맡긴 일 156·기기 1·Space 9·연결 2의 기존 ID를 모두 보존했다.
- 운영에서 제공하는 연결 화면의 목록·아이콘·실제 Gitea 인증을 확인했다. 격리 브라우저에서는 데스크톱과 390px 메일/Google 추가 화면을 확인했다. Mac 앱 0.2.2는 실행 중이지만 현재 Space에 접근 가능한 창이 없어 새로고침·네이티브 상호작용은 확인하지 못했고 강제로 앞으로 가져오지 않았다. 실물 iPhone 검수와 구분한다. 시험 Host와 브라우저는 종료했다.
- 저장 형식 지문에 `connections-2`를 더했다. 예전 Host가 새 API/도구 메타데이터를 읽지 못하므로 2.4.4로 자동 롤백하지 않는다. 데이터·자격 복원은 별도 소유자 승인 대상이다.

### 팀 목표·이정표 — 2026-11-11

- [v2.4.4](https://github.com/a7garden/ghost/releases/tag/v2.4.4), 소스 `ab57e70`(브랜치 `release/goals-20261111`). 운영 2.4.3(`80bf347`) 위에 `main`의 목표 기능 `91b51f8`·`c407db1`만 옮긴 교정본이다. 배포 보류 중인 2.5.0 기억·2.6.0 협업 후보는 포함하지 않는다. 설계는 [팀 목표](architecture.md#team-goals). 저장은 `settings`의 `goals` 키 하나라 원장 저장 형식 지문은 그대로다.
- 함께 고친 기존 결함: 커밋 이벤트보다 after-commit 작업이 먼저 실행돼, 그 작업이 쓴 이벤트가 먼저 나가면 seq 순서 SSE가 앞선 변경을 버렸다(새 목표가 화면에 바로 안 뜨던 원인). 커밋 이벤트를 먼저 내보낸다. 수정 전 실패·수정 후 통과 회귀 검사를 넣었다.
- 검사: 릴리스 실행 Host 767 통과·9 생략, UI 182, Rust 21, 계약·Host·UI 타입, Developer ID·매니페스트·묶음 검증. 목표 e2e 8개(데스크톱·iPhone). 격리 Host·실제 브라우저에서 목표 추가·종료 확인, 이벤트로 즉시 반영, 3개 상한을 확인했다. Host 변경은 Codex(`gpt-6.1-sol`) 독립 검토의 P2 4건(Work·연결 원자성, 재실행 시 일시정지 목표 연결, 지키는 선 잘림, 준비된 깨우기 중 새 목표 신호 유실)을 고쳤다. UI 검토는 실제 GLM이 맡아 지적 1건(접근성 이름)만 반영했고 강한 타 공급자 검토로 세지 않는다(UI는 R1).
- 운영 Host 자체 업데이트: `lastResult: installed`, `2.4.3-80bf347` → `2.4.4-ab57e70`, 백업 `backups/pre-2.4.4-ab57e70-*`. health 2.4.4·runtime ready, Ghost 28·대화 213·맡긴 일 156·기기 1·Space 9의 기존 ID 보존, 제공 UI 번들에 목표 화면 포함, `#/goals` 빈 상태를 확인했다. 설치된 Mac 앱은 실행 중이지만 창이 현재 Space에서 보이지 않아 네이티브 창 확인은 하지 못했다.
- 병행 릴리스 브랜치 `release/browser-vault-20261111`(2.5.1)은 운영 2.4.6의 목표·이정표, 서비스 연결·OAuth, Toss·API 키 금고를 보존한다. 원장 7과 기존 기억·네이티브 기준을 유지하며, `main`의 미수용 기억·협업 마이그레이션과 네이티브 업그레이드는 포함하지 않는다. 이 통합 후보의 검증·배포와 운영 릴리스의 수용은 별개다.

### PC 조작 내장·키보드 안전 경계 — 2026-11-11

- [v2.4.3](https://github.com/a7garden/ghost/releases/tag/v2.4.3), 소스 `80bf347`. 배포된 `5b14f11`에서 만든 교정본이며 미수용 2.5.0 기억·네이티브 후보는 포함하지 않는다. `main` 통합 `3d129e3`은 후보의 2.5.0 버전을 보존했고 GitHub·Gitea 일반 푸시를 마쳤다.
- 실제 응답 메타데이터로 확인한 Codex의 부모 작성 헬퍼 검토와 Opus의 Codex 작성 도구·전송부 검토에서 나온 지적을 반영했다. 두 키보드 경로 모두 modifier 별칭·순서·중복과 무관하게 종료·로그아웃·잠금·강제 종료·휴지통 비우기를 거부한다. Geist에 필드 포커스 정보가 없어 보호 필드가 하나라도 관측되면 물리 키 입력을 막으며, 마지막 접근성 대상의 보호 여부도 확인한다. PC 22개·124개 단언, 계약·Host·UI 타입, 릴리스 Host 755 통과·9 생략, UI 176, Rust 21, 빌드·Developer ID·매니페스트·묶음 검증을 통과했다. 공증은 기존 방식대로 생략했다.
- 운영 Host 자체 업데이트 완료: `lastResult: installed`, `2.4.1-5b14f11` → `2.4.3-80bf347`. health 2.4.3·runtime ready, Ghost 27·대화 212·맡긴 일 156·기기 1·Space 9의 기존 ID 보존을 Owner API로 확인했다. 설치된 서명 헬퍼의 손쉬운 사용·화면 기록은 모두 승인 상태다. 메인 Ghost의 **PC 조작 16개**와 **PC 직접 실행**을 켰고, 교정 중 잠시 끈 두 키보드 도구도 복구했다.
- 격리 실제 창의 한글·체크·캡처·좌표 입력과 운영 제공 설정 UI의 16/16은 앞선 검증에서 확인했다. 설치 모델의 창 채우기와 네이티브 셸 상호작용은 macOS 잠금으로 확인하지 못했으며 잠금을 우회하거나 창을 강제로 앞으로 가져오지 않았다. MiniMax의 Token Plan 2056 제한은 별도 제공자 차단으로 기록한다.
- 운영의 실제 Codex 모델이 무효 `screen_id`와 `meta+q`로 `desktop_keys`를 한 번 호출했고, 새 시스템 단축키 거절문과 `isError: true`를 반환했다. 실제 키 입력·캡처 없이 설치본의 교정 경로를 확인했다. 검증용 Ghost는 은퇴·삭제 표시했고 기록은 기존 계약대로 보존했다. 전역·다른 Ghost 모델 설정은 바꾸지 않았다.


### 유기적 팀 협업 후보 — 2026-11-11, 배포 보류

- Host 후보 2.6.0, 최종 빌드 소스 `5fb21be`, Mac 셸 0.2.4. 책임·수용은 기존 Work 트리를 유지하고, 같은 루트의 다른 Ghost끼리 `ask_peer`·`answer_question`으로 필요한 정보만 교환한다. `ask_parent`는 유지하고 `answer_child`는 제거했다. 원장 migration 9는 기존 질문의 수신자 열과 인덱스만 바꾸며 행·제출 표식을 보존한다. 논문 근거와 적용 한계는 [협업 설계](architecture.md#collaboration-structure-and-research)에 기록했다.
- 현재 메인은 전체 팀의 진행 상황을 보고 안전한 일반 Work에 `work_steer`로 조언한다. 별도 팀 신호 모델 호출 대신 기존 Autonomy의 다음 관측을 앞당긴다. 이 새 경로는 활성화·근무·하루 12회·동시 2개 한도를 공유한다. 기존 요청자에게 돌아가는 결과 보고는 바꾸지 않았으며, 전역 토큰 예산을 새로 보장하는 구조는 아니다. 승인된 Activity·권한·마감·수용 조건·미해결 외부 효과를 메인의 조언으로 우회하지 못한다.
- 격리 Host 2.6.0·원장 9·포트 62317에서 실제 Pi SDK 모델 5개 Ghost를 실행했다. 실제 assistant 기록은 `zai-coding/glm-5.3-flash`였다. 비메인 요청자 → 비메인 책임자 → 두 팀원 위임, 팀원 간 질의·응답·재개, 두 자식의 검토 통과, 최종 파일 재열기와 실제 응답 값 일치 후 루트 수용을 확인했다. 중간 질문의 메인 중계는 0회였고 요청자 결과와 메인의 한도 내 schedule 관측을 확인했다. 준비 완료 질문 하나는 부모의 무응답으로 취소·대체 진행됐으므로 완벽한 지시 준수나 성능 향상의 증거로 세지 않는다. 시험 Host·스크립트·상태 루트·정적 API 자격 사본은 제거했다.
- 범위 검토에서 Git 변경 내역을 읽는 동안 들어온 결과가 프롬프트 준비와 제출 사이에 사라지는 P2 경합을 확인했다. 이미 due인 계획도 새 증거에 revision을 올리도록 고쳤다. 실제 commits 대기 지점의 회귀와 기존 제출 중 경합 검사를 포함해 관련 검사 29개·Host 타입 검사를 통과했다.
- `bun scripts/release.ts` 최종 실행: Host 840 통과·9 생략, UI 176 통과, Rust 28 통과, 계약·Host·UI 타입과 Host/UI/Mac/iPhone 빌드, Developer ID·업데이트 서명·매니페스트·묶음 검증 통과. 공증은 기존 배포 방식대로 생략했다. 게시하지 않은 서명 후보는 정본 `dist/release/2.6.0/`에 보존한다.
- 필수 R2 수용은 미완료다. 두 지정 검토의 실제 assistant 메타데이터가 모두 `zai/glm-5.3`이었으므로 강한 타 공급자 독립 검토로 세지 않았다. 검토 하나의 Codex 실행 자기 보고는 실제 기록과 달라 배제·도구 보고했다. 병합된 내장 기억·펫·타이틀바의 기존 검토 차단도 남아 있다. 예비 한도를 우회하지 않았으며 `--publish`·설치는 하지 않았다.
- 마지막 읽기 전용 Owner API 관측은 운영 2.4.3이었다. 운영 설정의 구형 `memory` 키도 남아 있어 새 Host의 설정 계약으로 바꾸기 전에는 설치할 수 없다. 기억 후보에 기록한 백업·최신 메모 대조·이관 절차 역시 미실행이다. 이번 협업 작업에서 운영 대화·작업·설정·설치 앱을 변경하지 않았다.

### Host 내장 기억 후보 — 2026-11-10, 배포 보류

- 구현 소스 `7585ed5`, Host 후보 2.5.0. 저장·검색·대화 색인·유휴 정리를 Bun/TypeScript Host 안으로 옮겼다. Ghost별 개인/팀 namespace, 소유자 전용 프로필, 원문 인용 검증, CAS·이전 버전, 한국어 FTS, 편집 충돌 시 초안 보존을 포함한다. 기억은 내부 DB 레코드이며 PDC 문서 변환은 없다. Oxibrain CLI와 기억 관리 Ghost가 새 구현의 실행 경로에 없다.
- Host 799 통과·9 생략, UI 176 통과, Rust 28 통과, 계약·Host·UI 타입 검사 통과. 실제 격리 UI에서 충돌 비교·명시적 덮어쓰기·이력, 한글 중첩 경로의 생성/재저장, 미저장 초안 보호와 390px 화면을 확인했다. 실제 SDK 모델의 격리 실행은 낡은 90분 메모를 소유자 정정 근거의 150분으로 고쳤고, 새 맡긴 일이 `memory_search`로 150분을 찾아 완료했다. 프로덕션 OAuth refresh 토큰을 복사하거나 회전시키지 않았다. MiniMax·Z.AI의 별도 시도는 실제 429로 실패했으며 성공으로 세지 않는다.
- 이관 준비 시점의 Oxibrain 메모 58개는 완료된 기존 효과와 episode ID·입력 digest를 대조했다. 임시 새 저장소에서 58/58 원문 해시·바이트를 보존했고, 수동 정답을 정한 실자료 질의 10개의 top-3와 무관 질의 3개를 확인했다. 일반 성능 벤치마크나 다른 검색기의 우월성 증거는 아니다. 운영 원장 복사본은 버전 7→8 뒤 Ghost 26·대화 211·맡긴 일 156·효과 1,998·결정 160·자동 활동 9개의 모든 ID를 보존하고 구형 기억 권한을 제거했다. 운영 이관은 아직 하지 않았으며 설치 시 최신 완료 효과를 다시 대조해야 한다.
- 필수 R2 수용은 미완료다. 실제 응답 메타데이터에서 저장소 검토는 GLM 긴급 대체, 정리기 검토는 작성자와 같은 Codex였다. Claude 작성 통합부의 Codex 검토만 타 공급자 조건을 충족했다. 강한 타 공급자 검토 재배정도 GLM으로 대체되었다. 예비 한도를 우회하거나 이를 독립 수용으로 간주하지 않는다. 병합된 펫·타이틀바 네이티브 변경의 기존 수용 차단도 함께 남아 있다.
- `v2.5.0` 게시 시도는 이 차단을 확인한 뒤 게시 전에 중지했다. 운영은 Owner API `lastResult: installed`와 실제 프로세스·리스너·DB 경로로 확인한 2.4.1이다. 운영 설정의 Oxibrain 항목, 기존 기억 관리 Ghost, 원본 `~/.oxi/brain`은 건드리지 않았다. 앱 창은 다른 Space에서 접근 불가였으며 강제로 앞으로 가져오지 않았다. 수용 뒤 자체 업데이트 → 최신 메모 이관 → 구형 Ghost 은퇴/삭제 → 설치 UI 확인 순서로 마무리한다.
- 로컬 `bun scripts/release.ts`는 소스 `7585ed5`의 전체 검사·Host/UI/Mac/iPhone 빌드·Developer ID·업데이트 서명·매니페스트·묶음 검증을 완료했다. 공증은 기존 배포 방식대로 생략했다. 게시하지 않은 서명 후보를 정본 `dist/release/2.5.0/`에 보존했다. 이관 스냅숏은 `~/.local/share/ghost/backups/host-memory-2.5.0/oxibrain-notes.json`(디렉터리 0700, 파일 0600)에 보관했고, 시험 Host·브라우저·OAuth 사본·임시 스크립트·원장 복사본은 정리했다.

### 펫의 펼침 일 목록 — 2026-11-10

- 잘리던 긴 말풍선 대신 건수만 남기고, 호버·클릭 시 확인할 일과 모든 진행 중인 맡긴 일을 펼친다. 긴 제목은 줄바꿈하고 많은 항목은 ScrollRail로 읽는다. 각 행은 실제 결정·맡긴 일 화면을 연다. 빈 상태에서는 표시를 숨긴다. 구현 `92bd43a`, Retina 배율 수정 `ade0a8e`, `main` 통합 `7f9c88c`; 병행 타이틀바 끌기 수정도 보존했다.
- 전용 브라우저 검사 4개(작은 펫·긴 제목·18개 일·스크롤·항목 이동, 키보드·Escape·유휴, 결정 우선순위, 끌기 전 호버 타이머) 통과. 밝은/어두운 실제 화면을 검사했다. 네이티브 16개 검사 통과. 격리 앱 실행에서 저장 위치가 2450,1300 → 4900,2600으로 두 배가 되던 문제를 대상 모니터 배율의 Logical setter로 고쳤고, 재실행 후 2450,1300 보존을 확인했다. 네이티브 펫의 실제 호버 화면은 관측하지 못했다. 시험 앱·Host·모의 제공자·브라우저는 종료했다.
- `624ef3c`의 로컬 후보 `dist/release/2.4.2/`는 Host 753 통과·9 생략, UI 176 통과, Rust 28 통과, 타입·빌드·Developer ID 서명·매니페스트·묶음 검증을 통과했다. 공증은 기존 방식대로 생략했다. 이 후보는 병행 타이틀바 수정 이전의 셸 0.2.3이므로, 같은 버전의 다른 릴리스를 대체하거나 운영에 직접 설치하지 않는다.
- 배포 수용은 보류했다. 네이티브 작성자는 실제 Codex였고 지정 검토는 GLM, 강한 검토의 대체 실행은 같은 Codex여서 필요한 강한 타 공급자 독립 검토를 충족하지 못했다. 별도 새 컨텍스트의 `default` 검토는 잔여 지적이 없었으나 실제 제공자 메타데이터가 노출되지 않아 독립성 증거로 세지 않았다. UI의 Codex 검토에서 찾은 끌기·호버 경합은 수정하고 회귀 검사를 통과했다.
- 마지막 Owner API 관측: 운영 health 2.3.0, 기존 2.4.1 업데이트가 `waiting`, `lastResult`는 2.3.0 설치 기록이다. 기존 요청을 취소하거나 진행 중 대화를 끊지 않았다. 이 작업에서는 Release를 게시하거나 운영 Host·설치 앱을 교체하지 않았다.

### 확인·제안 UI 재구성 — 2026-11-10

- 질문·근거·응답을 분리하고 중첩 상자·장식용 카드 겹침·추천 배지를 없앴다. 선택지는 행 전체로 답하고 직접 입력은 필요할 때 펼친다. 여러 요청은 제목이 보이는 대기열을 사용한다. 채팅의 긴 근거만 별도로 스크롤하며 자동 처리 조건은 응답 옆에 남긴다. 아주 짧은 창은 전체 요청도 스크롤할 수 있고 금고 입력은 전송 행을 고정한다. 채팅의 `present_ui` 선택 양식도 한 목록으로 묶되 명시적 전송·재시도 식별자·입력 보존을 유지했다.
- 병행 `main`의 문서 읽기/원문 미리보기와 PC 조작 변경을 보존해 통합했다. UI 단위 176, Host 753 통과·9 생략, Rust 21, 타입·빌드 통과. 기능 8개 경로와 관련 시각 36개 조합을 확인하고 기준 이미지를 갱신했다. 통합 뒤 긴 근거·금고 전송·위험 요청 3개 및 문서 시각 4개를 재확인했다. `cross-reviewer`와 `deep-reviewer`의 확정 P0–P2 지적은 없었다. 1280×900·390×844·1024×640, 밝은/어두운 화면을 확인했다. 실제 iPhone 검수는 하지 않았다.
- [v2.4.1](https://github.com/a7garden/ghost/releases/tag/v2.4.1), 소스 `5b14f11`, `main` 통합·GitHub 일반 푸시 완료. Developer ID 서명·매니페스트·묶음 검증을 통과했다. Mac 셸 0.2.2와 iPhone 0.1.0 (9)는 유지했고 공증은 기존 방식대로 생략했다. 준비 checkout에 복사된 미추적 `wt/`는 삭제하지 않고 작업 트리 보존 경로로 옮겼다.
- 운영 반영은 **유휴 대기 중**이다. 대기하던 2.4.0을 취소하고 그 변경을 포함한 검증본 2.4.1로 교체 요청했다. Host가 `releases/2.4.1-5b14f11`을 받았고 실행 파일과 `Ghost Control.app`의 `codesign --verify --strict`가 통과했다. 60초 넘게 대화 1건이 실행 중이라 `phase: waiting`에 두었으며 중단하지 않았다. 관측 시 health·runtime은 여전히 2.3.0/ready, Ghost 26·대화 211·맡긴 일 156의 기존 id 누락은 없었다. `lastResult`는 이전 2.3.0 설치 기록이며 2.4.1 설치 완료가 아니다. 유휴 설치 뒤 `lastResult: installed`, 새 버전·상태 보존·설치 앱의 변경 UI 확인이 남는다.


### 타이틀바 창 이동 수정 — 2026-11-10, 배포 보류

- 소스 `89779c6`(통합·버전 `6733285`, Host 2.4.2·Mac 셸 0.2.4): 타이틀바의 비조작 자식 요소도 끌기 영역을 상속한다. 버튼·링크·입력·명시적 opt-out은 제외한다. macOS가 거절하던 합성 AppKit 누름 이벤트를 없애고, 기존 아바타의 포인터 추적을 메인 창·오버레이에서도 재사용한다. 아바타 위치 저장과 비-macOS 경로는 유지한다.
- UI 타입·빌드, Tauri Playwright 2개, Rust fmt·빌드 통과. 별도 상태 루트·포트 62173의 실제 수정 셸에서 타이틀 글자를 끌어 창 좌표가 `(-1600, 690)` → `(-1592, 695)`로 바뀌었고, 검색 아이콘은 창을 옮기지 않고 명령 창을 열었다. Geist가 창 이동 자체를 `STALE_WINDOW`로 판정해 제스처를 중단하므로 전체 이동 거리 검증에는 제한이 있다(도구 문제 보고). 시험 셸·Host는 종료했다.
- `main` 통합과 GitHub·Gitea 일반 푸시 완료. 독립 검토 두 번 모두 새 P0/P1/P2를 찾지 않았지만, 실제 응답 메타데이터는 `reviewer`가 GLM, `deep-reviewer`가 작성자와 같은 Codex였다. Claude 주간 사용 90%·예비 10% 유지 때문에 필수 다른 공급자의 강한 검토를 확보하지 못했다. R2 수용을 완료로 간주하지 않으며 GitHub 게시·운영 설치를 보류한다. 당시 운영은 Host 2.3.0·Mac 0.2.2이며, 메인의 busy 대화로 기존 2.4.1 업데이트도 `waiting`이다. 대화를 끊거나 예비 한도를 우회하지 않았다.
- `bun scripts/release.ts` 로컬 릴리스 검사 완료: Host 753 통과·9 생략, UI 176 통과, Rust 28 통과, 계약·Host·UI 타입 검사와 빌드·Developer ID·업데이트 서명·묶음 검증 통과. 공증은 저장소의 기존 배포 방식과 같이 생략했다. 서명 묶음은 정본 `dist/release/2.4.2/`에 보존한다. `--publish` 실행은 필수 검토가 대체된 사실을 확인한 뒤 게시 전에 중단했으며, 실제 Release나 설치 완료를 주장하지 않는다.
### 브라우저·금고·메일 격리 검증 — 2026-11-11

- 운영과 다른 상태 루트·포트를 사용했다. Obscura의 1280×720 JPEG 스트림, 인증 없는 요청의 401, 정적 페이지에 재접속한 클라이언트의 프레임 수신을 확인했다. 한글 폰트를 제공해 로그인 화면의 한글도 실제 이미지에서 확인했다.
- 실제 Chrome에서 `browser_fill_card` → 소유자 승인 → 번호·월·연도·CVC·소유자명 채우기를 확인했다. 승인 전에는 모든 입력란이 비었고 구매 버튼은 누르지 않았다. 카드 번호는 승인·효과 원장과 SQLite 평문에 없었다. 허용한 Ghost의 실제 `vault_list` → `browser_fill`로 이름·전화·이메일·주소·상세주소·우편번호 여섯 값을 정확히 채우고, 허용하지 않은 Ghost의 비공개와 다시 열기 뒤 보존도 확인했다.
- 카드 유효기간 `12` 마스킹이 요소 ID `e12`까지 바꾸는 연동 결함을 수정했다. 원문 전체의 비밀 매칭과 렌더러가 기록한 UTF-16 구조 범위를 분리해 실제 참조·중첩 위치는 보존하고, 페이지가 위조한 참조 모양은 예외로 취급하지 않는다. 잘못된 선택자의 예외 객체를 요소로 사용하던 native 경로도 입력 전에 거부한다. 카드 승인 뒤 같은 문서의 폼 교체·여섯 연락처 입력, 분리/초점 전환 거부, iframe·열린/닫힌 중첩 shadow·contenteditable 입력을 실제 Chrome에서 확인했다. 고정 소스와 실제 dashboard의 빌드, attribution Rust 회귀 2개도 통과했다.
- 실제 TLS IMAP/SMTP 시험 서버에서 한글 본문·첨부·읽음/안읽음·보관·휴지통·보낸편지함 사본을 확인했다. 앱에서 답장의 제목을 고치고 숨은참조를 넣어 한 번 전송했으며, 받은 메일과 보낸편지함에서 그 제목을 확인했다. 전송 뒤 목록 새로고침과 별도 **메일 새로고침**을 제공한다. 시험 CA는 시험 프로세스에만 전달했고 전역 신뢰 설정은 바꾸지 않았다.
- 실제 메일 도구 경로에서도 읽기는 Seen을 바꾸지 않았고, 전체 본문·숨은참조가 담긴 승인 전에는 SMTP 전송이 없었다. 승인 뒤 실제 도착과 완료 효과를 확인했고, 승인 전 메일 도구를 철회하면 전송이 거부됐다. 모델은 호출하지 않은 격리 Core에서 도구·승인·원장·실제 서버를 연결한 검증이다.
- SMTP 587 STARTTLS의 실제 암호화 소켓에서 업그레이드 뒤 AUTH와 DATA 1회 전송을 확인했다. TLS 미지원·거절·협상 실패·신뢰하지 않은 인증서·호스트명 불일치는 AUTH/DATA와 승인 뒤 쓰기 콜백을 실행하지 않았다(프로토콜 회귀 8개 통과). Nodemailer의 초기 연결 옵션이 아니라 업그레이드 후 `secure` 상태를 확인한다.
- HTML 메일은 meta refresh·base·link를 제거한 뒤 신뢰한 CSP와 빈 sandbox를 적용한다. 실제 Chrome과 WebKit 27.2에서 원격 이미지·iframe·stylesheet·preload·preconnect·CSS import가 든 메일을 열어 자동 HTTP 요청과 탐색이 없고, 본문·작성한 스타일·일반 텍스트 기본 표시가 유지되는 것을 확인했다. 전송 응답 유실 때 같은 요청만 조회하는 흐름과 검증 거절 뒤 초안 보존도 통과했다.
- 실제 Chrome에서 393×852·`maxTouchPoints=5`·`pointer: coarse`인 전화 UI의 터치 초안 입력·글자 보내기·Enter로 시험 로그인 폼을 완료했다. 필드 선택은 의미 기반 Owner 키 API를 썼다. 정확한 HTTPS origin·사용자명·`hasPassword`만 있는 금고 메타데이터를 확인했고, 1280×900 데스크톱 패널도 새 크기와 일치하는 디코드 프레임을 기다린 뒤 화면을 검사했다. 지연된 메타데이터 캡처 뒤 새 프레임 요청과 입력 거절 뒤 재접속은 입력을 재생하지 않는다.
- Chrome 자체 CSS viewport JPEG는 530×480 → 356×700 → 980×520 크기를 독립 디코더로 확인했다. 1920×1200의 1 MiB 초과 JPEG도 전달됐고 정적 화면 4초에 2프레임으로 캡처 피드백 반복이 없었다.
- 실제 Google·iCloud 계정 연결, 실제 CAPTCHA 통과, 실물 iPhone 키보드·네이티브 셸 입력을 검증한 것은 아니다.
- Messages는 macOS가 실제 DB 접근을 거부해 실제 문자 수신을 검증하지 못했다. 코드 추출은 NSArchiver 한글/영문 fixture·라이브 WAL·일반 SMS 제외 검사로 확인했다. 전체 디스크 접근과 iPhone 문자 전달은 소유자 설정이 필요하다.
### 팀 생성·환경 적응·도구 실패 수정 — 2026-11-10

- 운영 Pi 기록을 읽기 전용으로 분석한 시점의 오늘 도구 호출은 9,629건, 오류는 3,026건이었다. 승인 대기 효과가 같은 대화의 모든 쓰기를 막은 오류가 1,420건(22개 대화), 산출물 경로 추측이 648건, `host_read` 12KB 제한이 141건이었다. 오늘 생성된 맡긴 일은 완료 38·실패 42·취소 17개였고 실패 중 31개가 마감 초과였다. 하나의 Mac 읽기 작업은 `tail -n +61` 승인 때문에 샌드박스 쓰기를 965번 거절당했다. 별도로 일반 Markdown 문서의 본문이 빈 문자열로 반환되는 실제 버그를 확인했다.
- 메인은 `ghost_create`로 역할에 맞는 Ghost를 만들고 팀원의 설정을 고친다. 각 Ghost는 `self_adapt`로 페르소나와 분리된 환경 메모를 유지하고, 부족한 도구·PC 실행은 `capability_request`로 요청한다. 메모는 설정의 **환경 적응**에서 편집·되돌리기 가능하다. Mac 권한은 시간이 지나도 자동 허용되지 않으며, 거절 문장을 허용으로 읽거나 답변 재전송이 소유자의 후속 철회를 되돌리지 않도록 회귀 검사를 넣었다.
- 승인만 기다리는 제안은 다른 효과를 막지 않고, 완료할 때 사용하지 않은 제안은 철회한다. 읽기 명령의 정상 argv, 프로젝트 `data/` 같은 일반 경로, 큰 파일의 줄 페이지를 지원한다. 비밀·개인 경로·상태 루트·재귀 grep의 비밀 파일 제외는 유지한다. `tail -c` 바이트 조각 읽기는 비밀 탐지를 피해갈 수 있어 자동 실행하지 않는다. 문서 참조의 이름·경로 차이를 해석하고, 산출물·웹 오류에 실제 다음 경로를 제시한다.
- 격리 상태 루트·포트 62287의 실제 GLM Flash: 메인이 `배포 확인` Ghost를 만들고 검사·메모 수정, 팀원의 권한 요청→메인 거절→재요청→소유자 허용→같은 대화의 `self_adapt` 성공을 확인했다. 실제 명령 실행은 하지 않았다. 같은 Host의 웹 UI에서 메모 저장→재로드 후 보존→되돌리기를 확인했다. 시험 Host·브라우저·자격 사본은 제거했다.
- 독립 검토의 실제 응답 메타데이터: 메인·권한·환경 적응(Claude 작성)은 Codex, Host 가드·승인(Core, Codex 작성)은 Claude Sonnet이 조사하고 GLM이 최종 지적을 전달했으며 메인이 각 지적을 확인했다. 문서·오류 경로(GLM 작성)는 지정 역할 대신 실제로 실행된 Codex가 검토했다. 거절 해석·철회 뒤 재부여·다른 대화의 요청 대기 누락, 미해결 효과 대사 뒤 대기 고착, grep 구분자, 문서 ID 충돌·범위 밖 경로·다른 큰 파일의 영향 등 확정 지적을 고쳤다. 관련 Host 검사 194 통과·3 생략, UI 타입·빌드와 관련 단위 검사 17 통과, 팀 화면 8개 시각 검사와 관련 기준 이미지 12개 갱신을 확인했다.
- 릴리스 검사: Host 733 통과·9 생략, UI 182 통과, Rust 21 통과, 타입·빌드·Developer ID 서명 및 매니페스트 검증 통과. 첫 패키징은 새 worktree의 Tauri CLI 부재로 멈춰 의존성을 설치했다. 재실행 때 드러난 기존 검사 비결정성(메인 Ghost의 무작위 첫 wake가 다른 Ghost의 제출 hook을 호출, 실제 launcher 자식 프로세스 4회에 5초 한도)을 격리·수정한 뒤 전체 검사를 통과했다. 네이티브 셸은 기존 0.2.2이며 공증은 기존 릴리스와 같이 생략했다.
- 배포: [v2.3.0](https://github.com/a7garden/ghost/releases/tag/v2.3.0), 소스 `db54109`, `main` 통합·GitHub/Gitea 일반 푸시 완료. 유휴와 PID 86925·62062 리스너·운영 DB 루트를 확인한 뒤 Owner API 자체 업데이트로 2.2.1 → 2.3.0을 설치했다(81초, 백업 `backups/pre-2.3.0-db54109-1794318201083/`). `lastResult: installed`, 새 PID 3573, health 2.3.0·runtime ready, 설치 실행 파일의 `codesign --verify --strict` 통과. 설치 직전 Ghost 26·대화 207·맡긴 일 154와 모든 대기 결정 id를 보존했다. 결정 snapshot은 최근 100개 완료 항목과 대기를 합친 유한 목록이라, 해소된 요청 때문에 오래된 완료 항목 3개가 snapshot 밖으로 이동했다.
- 설치된 Mac 앱을 비활성 실행했으나 관측한 창은 접근 직전 사라져 네이티브 입력 검증은 못 했다(강제 전면 이동 없음). 운영 Host가 제공하는 실제 설정 화면의 **역할 지시 → 환경 적응 → 스킬** 배치를 열어 확인했고 콘솔 오류가 없었다. 운영 설정을 검증용으로 저장하지 않았다. 되돌리기는 유휴에서 이전 `releases/2.2.1-4d63665`를 사용한다. 저장 형식은 동일하며 새 환경 메모 설정은 이전 Host가 무시한다.

### ScrollRail 통일 — 2026-11-10

- `v2.2.1`(`4d63665`)을 GitHub Release로 게시하고 Owner API 자체 업데이트로 2.2.0 → 2.2.1을 설치했다. `lastResult: installed`, health 2.2.1, runtime ready. Ghost 25·대화 206·맡긴 일 154의 기존 id를 모두 보존했다. 저장 형식과 Mac/iPhone 셸 버전은 바뀌지 않았다. Developer ID 서명 검증 통과, 공증은 기존과 같이 생략했다.
- 마우스·트랙패드의 기본 스크롤바를 숨기고 기존 ScrollRail을 나머지 스크롤 영역에도 적용했다. 포인터·직접 스크롤에 위치 막대가 나타나고 자동 따라가기에는 깨우지 않는다. 가로/세로 끌기·휠, 검색 목록을 끌 때 닫히지 않음, 대화 레일 위 휠이 최신 메시지로 튕기지 않음을 확인했다. 터치는 시스템 표시를 유지한다.
- 검사: Host 707 통과·9 생략, UI 179 통과, Rust 21 통과, 타입·빌드 통과. 전용 Playwright 2 통과, 다른 공급자 리뷰의 휠 의도 전달 누락 1건 수정. 전체 데스크톱 Playwright는 34 통과·76 실패: 확인한 실패에는 오래된 UI 스냅숏과 중복 `status` 선택자가 포함된다. 관련 없는 기준 이미지를 일괄 갱신하지 않았다.
- 설치된 앱을 종료·재실행해 새 UI를 받게 했다. 새 창은 잠시 보였으나 실제 스크롤 검사 시 창이 없어 네이티브 입력 검증은 완료하지 못했다(강제 전면 이동 없음). 운영 Host가 제공하는 UI에서는 실제 휠 뒤 scrollTop 260, native gutter 0, ScrollRail active를 확인하고 화면을 검사했다.
- 되돌리기: 유휴 상태에서 `current`를 `releases/2.2.0-873134c`로 바꿔 launchd를 재시작한다. 데이터·자격 복원은 필요 없다.

### iPhone 앱 OTA 업데이트 — 2026-11-10

- Release에 팀 개발 프로필(`iOS Team Provisioning Profile: io.a7garden.ghost`, 등록 기기 3대, 2027-11-04 만료)로 서명한 `Ghost.ipa`를 넣는다. Host가 15분 토큰으로 공개 origin에서 설치 페이지·OTA 매니페스트·sha256을 검증한 IPA를 준다. 빌드 9부터 iPhone 앱 안의 「앱 업데이트」로 설치하고, 그 전 셸(현재 iPhone의 빌드 8)은 Mac 설정 › 업데이트 › iPhone 앱의 QR 코드를 카메라로 찍어 Safari에서 「설치」한다.
- 운영 Host는 Owner API로 2.1.2 → 2.2.0을 자체 업데이트했다(20초, 백업 `backups/pre-2.2.0-873134c-*`). 공개 origin `https://macstudio.tail1d0d8d.ts.net:8443`에서 링크 발급, `application/xml` 매니페스트, 매니페스트 sha256과 일치하는 IPA(328,355 bytes), CSP가 붙은 설치 페이지, 잘못된 토큰 404를 확인했다. Mac 앱에서 `0.1.0 (9)`와 QR 코드가 뜬다. iPhone에서의 실제 설치 확인(시스템 설치 창 탭)은 소유자가 해야 한다.
- 알림: 앱은 서명 프로필의 `aps-environment`로 APNs 환경(sandbox/production)을 정한다. Xcode가 팀 W5SAS95CBV를 `Personal Team`(무료)으로 보고 Push 기능 추가를 거부하므로, OTA 빌드에는 push 권한이 없다. 멤버십을 확인하거나 갱신하고, APNs 키(`.p8`)를 만든 뒤 `config.json`에 `apns`를 넣어야 알림이 동작한다. 무료 팀으로 남으면 새로 발급하는 개발 프로필은 7일 뒤 만료된다.

### GitHub Release 자체 업데이트 도입 — 2026-11-10

- Host가 GitHub Release를 확인해 소유자가 「설치」를 누르면 스스로 교체한다. 앱은 Host의 루프백 경로로 셸 업데이트를 받는다. 셸의 managed 모드는 없앴다. 구조는 [architecture](architecture.md#releases-and-updates), 절차는 위 "개발 변경의 자동 운영 반영"을 따른다.
- 서명: Host와 앱은 키체인의 Developer ID Application(W5SAS95CBV)으로 서명한다. 업데이트 매니페스트와 앱 묶음은 `~/.tauri/ghost.key`로 서명한다. 비밀번호 없는 키이며 공개 키는 `tauri.conf.json`과 Host 빌드에 박혀 있다. 이 키를 잃으면 설치된 Host·앱이 더는 업데이트를 받지 못하므로 별도 백업이 필요하다.
- `v2.1.0` 전환은 손으로 했다(이전 Host에는 업데이트 기능이 없었다). 백업은 `backups/pre-2.1.0-9669474-1794313953000/`(`ghost-backup/2` complete, secrets·config·artifacts·console·이전 plist·이전 `Ghost.app`) 뒤 `current`를 원자 교체하고 `ghost service install`. 이때 `launchctl bootout`이 이전 Host의 종료를 기다리지 않아 bootstrap이 EIO로 실패했고, 서비스가 약 15초 내려가 있었다. 손으로 bootstrap해 복구했고, 2.1.1에서 언로드를 기다리고 bootstrap을 재시도하도록 고쳤다.
- 자체 업데이트 검증: 격리 루트·포트에서 launcher 루프로 2.1.0 → 2.1.1을 받았다(받기·검증 11초, 재기동 3초, 60초 뒤 `installed`). 운영은 Owner API로 2.1.0 → 2.1.1을, 설치된 앱의 설정 › 업데이트 「설치」로 2.1.1 → 2.1.2를 받았다. 각각 백업 `backups/pre-2.1.1-03763ab-*`, `backups/pre-2.1.2-9fd86d8-*`가 남았다. 다운타임은 약 2초였고 Ghost 25·대화 206·맡긴 일 154를 보존했다.
- 앱 0.2.0은 손으로 설치했다. 0.2.1·0.2.2는 앱 안의 「설치」로 받았다. 0.2.1은 재시작 뒤 Dock에서 다시 열기 전까지 창이 보이지 않았고, 0.2.2부터 LaunchServices로 다시 열어 창이 바로 뜬다.
- 업데이트 토큰은 소유자의 `gh` 토큰(`repo`·`admin:org` 등 넓은 범위)을 넣었다. `a7garden/ghost` 내용 읽기만 허용한 fine-grained 토큰으로 바꾸려면 설정 › 업데이트 › GitHub 토큰에서 바꾼다.
- 되돌릴 때는 `current`를 이전 릴리스로 바꾸고 `launchctl kickstart -k gui/$(id -u)/com.a7.ghost`. 2.1.x·2.2.0은 저장 형식 지문(`ledger-7/pi-durable-1.1.0/vault-1`)이 같다. 업데이트 기능 이전으로 돌아가려면 `releases/20261110-bun-a0b941e`와 백업한 plist(infra `ghost-run.sh`)를 복원한다.

### 기본 Ghost 호버 반응·움직임 줄이기 운영 반영 — 2026-11-10

- 마우스를 올리면 살짝 눌리고(세로 0.94–0.96) 눈을 0.72로 가늘게 뜨며 커서를 본다. 올려 둔 동안 2.6–5.2초마다 작게 흔들리고, 떠나면 튕긴 뒤 정면으로 돌아온다. 터치의 enter/leave는 무시한다. 둘러보기 간격을 늘리고 고개 돌릴 때의 출렁임을 줄였다. 0.25px 아래의 남은 움직임은 끝내서, 30px 24명 목록에서 동시에 움직이는 수가 평균 8.5에서 3.05로, 움직이는 프레임 비율이 36%에서 13%로 줄었다(`main` `f041ef0`, 릴리스 브랜치 `a0b941e`).
- `releases/20261110-bun-a0b941e`: `ghost`·`agent-browser`는 `a7fd413`과 바이트가 같고 UI 95개 파일 해시가 일치한다. UI 테스트 146개·빌드, 실제 마우스 호버·동작 줄이기(전부 정지)·터치 무시를 브라우저에서 확인했다.
- 백업 `backups/pre-20261110-bun-a0b941e-1794311271200/`(`ghost-backup/2`, complete, 금고 포함) 후 유휴에서 전환했다. PID 95868 → 4154, `provider minimax is ready`, 기존 Ghost·대화·맡긴 일·결정 식별자 보존, health·공개 origin 200, 제공 번들 해시 일치, Mac 앱 external 재실행(PID 4250). 운영 UI의 60px 초상이 호버 때 눈을 0.72로 가늘게 떴다. 데스크톱 아바타 창의 호버는 Ghost 창에 가려 확인하지 못했다.
- 되돌릴 때는 `current`를 `releases/20261110-bun-a7fd413`으로 원자 교체하고 Host를 정상 재기동한다. 대기 중인 후보는 `f041ef0`도 포함해 다시 빌드한다.

### 말랑한 기본 Ghost 운영 반영 — 2026-11-10

- 몸에 감쇠가 약한 납작함 스프링을 더했다. 누르면 웅크렸다가 늘어나며 뛰고, 착지 뒤 몇 번 출렁인다. 고개를 돌리면 윗부분이 뒤따라 흔들리고, 56px 이상은 숨을 쉰다(`main` `b7707c2`, 릴리스 브랜치 `release/ghost-life-20261110`의 `a7fd413`).
- `releases/20261110-bun-a7fd413`: `ghost`·`agent-browser`는 `3f5459a`(= `eeeeb02`)와 바이트가 같고 UI 95개 파일 해시가 일치한다. UI 테스트 146개·빌드, 별도 루트·포트에서 health와 누를 때 세로 배율 0.85–1.11을 확인했다.
- 유휴에서 백업 `backups/pre-20261110-bun-a7fd413-1794310574754/`(`ghost-backup/2`, complete, 금고 포함) 후 전환했다. PID 93704 → 95868, `provider minimax is ready`, Ghost 25·대화 199·맡긴 일 149·결정 139 보존, health·공개 origin 200, 제공 번들 해시 일치, Mac 앱 external 재실행(PID 96029). 운영 UI의 60px 초상이 숨쉬기(0.98–1.01)로 움직였다.
- 되돌릴 때는 `current`를 `releases/20261110-bun-3f5459a`로 원자 교체하고 Host를 정상 재기동한다. 저장 형식 변경은 없다. 대기 중인 후보는 `b7707c2`도 포함해 다시 빌드한다.

### 기본 Ghost 생동감 운영 반영 — 2026-11-10

- 기본 Ghost가 눈을 깜빡이고, 고개를 돌려 둘러보며 몸을 기울인다. 56px 이상은 가까운 포인터를 쳐다보고, 누르면 깡충 뛴다. 28px 미만, 애니메이션 끄기, 동작 줄이기에서는 정지한다(`main` `69a9641`).
- 운영판 `eeeeb02`에 이 커밋만 얹은 `3f5459a`(브랜치 `release/ghost-life-20261110`)로 `releases/20261110-bun-3f5459a`를 만들었다. `ghost`·`agent-browser`는 `eeeeb02`와 바이트가 같고, UI 95개 파일 해시가 빌드 원본과 일치한다(`release.json`). UI 테스트 146개·빌드, 별도 루트·포트(62219)의 설치 사본에서 health와 움직이는 초상을 확인했다.
- 대화 2건이 끝나 유휴가 된 뒤 백업 `backups/pre-20261110-bun-3f5459a-1794310261967/`(`ghost-backup/2`, complete, 원장·Pi·금고 DB와 key, artifacts·secrets·config·console 설정)을 만들고 전환했다. PID 57727 → 93704, 단일 리스너, `provider minimax is ready`, Ghost 25·대화 199·맡긴 일 149·결정 139 식별자 보존, health·공개 origin 200, 제공 번들 해시 일치. Mac 앱은 external 모드로 다시 실행했다(PID 93828). 운영 UI의 Ghost 설정에서 30px 이상 초상 24개가 모두 움직였다. 데스크톱 아바타는 Ghost 창 아래에 가려 있어 화면으로 보지 못했다.
- 되돌릴 때는 유휴를 확인하고 `current`를 `releases/20261110-bun-eeeeb02`로 원자 교체한 뒤 Host를 정상 재기동한다. 저장 형식 변경은 없다. 대기 중인 Obscura(`90bc06b`)·모바일 대화 탭(`15d245e`) 후보에는 이 UI가 없으므로, 전환 전에 `69a9641`을 포함해 다시 빌드한다.

### Obscura 릴리스 후보 — 2026-11-10

- `releases/20261110-bun-90bc06b`에 Host, UI, `agent-browser` 0.41.2, 공식 Obscura 0.2.6 arm64 및 라이선스를 준비했다. `release.json`의 191개 파일 해시와 설치 사본을 별도 상태 루트·포트에서 확인했다.
- 격리 CDP, 가짜 볼트 입력, 앱 내 인계와 한글 입력, 네트워크 및 파일 접근 제한을 확인했다. 브라우저 UI 검사 8개와 기존 Chrome 헤드리스 검사 3개를 통과했다. Host 전체 검사에서 남은 두 API 효과 경합 실패는 기존 `0166573`에서도 재현됐다.
- 운영에 실행 중인 맡긴 일과 대화가 있어 전환을 대기한다. 이후 `current`는 `20261110-bun-3f5459a`(기본 Ghost 생동감)로 바뀌었으므로 이 후보는 `69a9641`을 포함해 다시 빌드해야 한다. 유휴 시점에 위 운영 절차로 백업하고 `browser.obscura`를 설정한 뒤 전환한다. 초기 `loginOrigins`는 비워 둔다.

### 모바일 대화 탭 릴리스 대기 — 2026-11-10

- 모바일 하단의 **대화**에서 메인과 각 Ghost를 찾아 바로 대화로 이동한다. 홈에서 메인에게 바로 메시지를 쓰는 흐름은 유지한다.
- 현재 운영판 `c572f91`에 이번 UI만 얹은 `releases/20261110-bun-15d245e`를 준비했다(소스 브랜치 `release/mobile-conversations-20261110`). Host와 고정 브라우저 바이너리는 운영판과 바이트가 같고, UI 95개 파일의 해시를 검증했다. UI 테스트 146개, 관련 iPhone 브라우저 테스트 21개, 설치 후보의 별도 루트·포트에서 대화 열기와 뒤로 가기가 통과했다.
- Owner API에서 맡긴 일 1건과 대화 1건이 계속 실행 중으로 표시됐다. 운영 링크는 `20261110-bun-c572f91`에 두었다. 전환은 유휴 확인과 백업 후 진행한다. 실제 iPhone은 연결되지 않아 기기 검수는 남았다.

### Ghost 스스로 일하기 운영 반영 — 2026-11-10

- 소유자 지적: 정해 둔 시각에 프롬프트를 돌리는 반복 작업·예약 활동은 크론과 다르지 않다. 메인이 일정을 잡아 주거나 각 Ghost가 스스로 판단해 움직여야 상시 구동·자율이다.
- 코드(`c572f91`): 모든 Ghost가 직접 대화에서 `plan_next`로 다음에 언제 무엇을 볼지와 지켜볼 프로젝트를 정한다. Host는 그 시각이나 지켜보는 프로젝트의 새 커밋에 `[Autonomous wake]`로 깨우고, Ghost가 조사·제안·스스로 시작한 일(`work_create initiative`, Ghost가 검토)·소유자에게 말하기·`[quiet]` 중에서 고른다. 메인은 매번 팀원 계획을 보고 일을 맡기거나 계획을 잡아 주며(`plan_next ghost_id`), 팀원의 스스로 일하기를 켜고 끈다. Ghost 설정에 스위치와 다음 계획이 보인다. 계획은 `settings`의 `autonomy:<ghostId>` 행이라 원장 마이그레이션이 없다. 깨움은 보내기 전에 기록하고 같은 id로 재시도한다. 하루 12회·동시 2개 한도. 먼저 말 걸기 알림은 실행이 끝난 뒤의 마지막 답으로 보내 도구 앞 설명이 알림으로 가지 않는다.
- 검사: Host 616 통과·7 생략(경쟁·재시작·충돌 복구·반복 위치 포함 자율 9개), UI 146 통과·빌드, 브라우저 시각 160 통과(팀 설정 기준 이미지 4장 갱신, 다음 계획 시각은 `<time>` 마스크). 백업 사본 루트에서 실제 MiniMax로 메인·리서치 자율 깨움을 확인했다: 메인은 팀 결과를 묶어 말을 걸고 스스로 다음 시각을 잡았고, 리서치는 멈춘 조사를 취소하고 좁힌 일을 스스로 다시 맡긴 뒤 트윌룸을 지켜보도록 계획하고 `[quiet]`로 끝냈다. Claude 작성분을 Codex 계열 교차 검토로 4회 확인해 P1(보류 중 갱신 덮어쓰기, 동시 한도, 재시작 슬롯)과 P2(깨움 식별자, 반복 위치, 거절 시 계획 보존, 날짜 계산, 긴 실행의 알림 조회)를 고쳤다.
- 운영 데이터: 고정 시각 반복 작업 5개와 예약 자동 활동 7개(아침 브리핑, AI 도구 변화, 심층 조사, 경쟁 동향, 공개면 점검, Talking Stage 기획, 기억 정리)를 삭제했다. PR 변화로 움직이는 트윌룸·트윌룸 스튜디오 PR 검토만 남겼다. 메인 페르소나의 "아침 브리핑" 문장을 스스로 깨어날 때마다 팀을 보고 움직이는 문장으로 바꿨다. 고성능 모델을 쓰는 `심층`은 스스로 일하기를 껐다(맡길 때만 움직임). 나머지 22개 활성 Ghost의 첫 계획은 배포 직후 2시간 안에 흩어 잡혔다.
- 설치: `releases/20261110-bun-c572f91`, Host SHA-256 `c05aadd0…`, UI 95개 파일, `agent-browser` 복사. 백업 `backups/pre-20261110-bun-c572f91-1794264229262/`(complete). PID 46001 → 16242, Ghost 25·대화 67·맡긴 일 59·결정 30 보존, health 200, Mac 앱 재실행. 배포 뒤 첫 실제 깨움에서 레퍼런스는 Talking Stage 레퍼런스 분석을 스스로 맡기고 다음 시각을 잡았고, Mac 관리는 읽기 확인을 바로 돌려 백업 공백을 보고했다(두 건 모두 마지막 답이 소식 알림으로 감). iPhone14에는 같은 셸을 빌드 7(`0.1.0 (7)`, 개인 팀 W5SAS95CBV, push 권한 없음)로 다시 설치해 실행했다. 되돌릴 때는 `current`를 `releases/20261110-bun-2024f08`로 바꾸고 Mac 앱·iPhone을 다시 열어 새 스냅숏부터 받게 한다(이전 UI는 `autonomy` 이벤트를 모른다). 이전 릴리스는 `autonomy:*` 설정 행을 무시하고, 삭제한 반복 작업·활동은 위 백업이나 소유자 API로 다시 만든다.

### Ghost 팀 상시 작업 설정·운영 반영 — 2026-11-10

- 소유자 요청: Ghost들이 스스로 일하고 먼저 말을 걸며 승인 요청을 줄인다. 상시 구동은 5시간마다 회복되는 MiniMax·GLM flash를, 무거운 과업만 고성능 모델을 쓴다. 웹·프로젝트·PC 접근이 일의 걸림돌이 되지 않게 하고, 사용자가 복잡하게 설정할 필요가 없게 한다.
- 원인: 반복 작업·자동 활동·연결이 0개라 Mac 관리(watch)만 움직였다. 승인 19건 중 14건이 로그 `cat`·`tail`, `ls`·`find`, `git status/remote` 같은 읽기 확인이었다. 5개 Ghost는 웹 도구가 없었고, 여러 페르소나가 "웹에 접근할 수 없다"고 소개했다.
- 운영 데이터(소유자 API, 이전 값은 `~/.local/share/ghost/backups/ghost-config-before-standing-work-20261109.json`): 모든 Ghost를 `MiniMax-M3.1-Flash`(메인·리서치·경쟁 분석·보안 점검·패널·Mac 관리는 thinking high)와 대체 `glm-5.3-flash` → `gpt-6-luna`로 바꿨다. 기본 모델도 `MiniMax-M3.1-Flash`. 무거운 과업 전용 `심층`(gpt-6.1-sol → gpt-6-luna → MiniMax flash)을 새로 만들고 메인 페르소나에 위임 기준을 넣었다. 모든 Ghost에 호스트 도구를 뺀 선택 도구 50개 전부를 주었다(호스트 도구는 Mac 관리·보안 점검만). 페르소나의 "저장소를 못 본다/웹 없음" 문장을 Space·웹 기준으로 고쳤다.
- 프로젝트 Space 9개(Ghost, 트윌룸, 트윌룸 스튜디오, Talking Stage, 인프라, 에이전트 오케스트라, Garden UI, Oximemo, Ascent; 노드 프로젝트는 `docs/`만). 연결: GitHub `a7garden`(gh 토큰). mini Gitea는 공개 주소가 Cloudflare Access 뒤에 있고 tailnet IP는 Ghost 네트워크 가드가 막아 연결하지 않았다. agent-reach는 X·YouTube·GitHub·web이 동작하고 Reddit은 추가했지만 현재 상류 오류다. iCloud 메일은 개인 메일을 외부 모델에 넘기는 일이라 연결하지 않았다.
- 자동 활동 9개(모두 컨테이너, 외부 동작 deny): 아침 브리핑과 제안(메인, 매일 08:30, 3시간, 항상 보고·위임 2건), AI 도구 변화 브리핑(07:30), 프로젝트 심층 조사(리서치, 13:00, 요일별 프로젝트), 주간 경쟁 동향(월 10:00), 주간 공개면 점검(수 11:00, 수동 점검만), Talking Stage 주간 기획(목 14:00), 주간 기억 정리 제안(일 09:00), 트윌룸·트윌룸 스튜디오 PR 검토(15분 폴링, 댓글 없음). 먼저 말 걸기 반복 작업 5개: 메인 매일 09:00, 기획 화 19:00, 디자이너 수 16:00, SNS 금 17:00, 경쟁 분석 목 18:00. 첫 수동 실행에서 AI 소식·심층 조사·경쟁 동향이 1차 출처가 달린 결과를 냈다.
- 코드(`b1ffd94`, `bd975e5`, `0263253`, `2024f08`): 읽기 전용 호스트 확인은 승인 없이 바로 실행(상태 루트·비밀·개인정보 경로 거부, GitHub 한정 `ls-remote`, 줄 단위 출력, 범위 밖은 승인으로 돌아감). 모든 대화에 자율 판단·질문 묶기·다음 할 일 제안 지침, 실시간 웹·프로젝트 문서 지침. 예약된 깨움에 대한 Ghost의 첫 답은 `message` 알림(먼저 말 걸기). 메인이 다른 Ghost에게 호스트 도구·PC 직접 실행을 허용할 수 있고 그때마다 소유자 알림이 같은 트랜잭션에 남는다. 프로젝트별 Ghost 권한 설정을 없앴다(원장 열은 `'[]'`, 마이그레이션 없음). 대화·홈·맡기기에서 `#프로젝트`로 언급하고 프로젝트 화면에서 바로 대화·맡기기를 시작한다. Work에서도 Space를 읽는다. iPhone UI 점검(대화형 블록, 터치 컨트롤, 중복 제목, HTML 미리보기 높이·전체 화면, 대화 알림 종류).
- 검사: 계약·Host 타입 검사, Host 606 통과·7 생략, UI 145 통과·빌드, 브라우저 시각 156 통과(감사 기준 이미지 포함). 독립 검토: 읽기 전용 확인·HTML(Codex 작성)은 Claude가 P1 2건(상태 루트·바이트 단위 출력으로 비밀 노출)과 P2를 찾아 고쳤다. 메인 허용·먼저 말 걸기·지침(Claude 작성)은 Codex가 검토했고 원자성·문서를 고쳤다. 프로젝트(Codex 작성)는 Claude 검토에서 P3 3건만 나와 고쳤다. 검토 중 소유자 토큰 일부가 검토 모델 출력에 나타나 첫 배포에서 토큰을 교체했다(Mac 앱은 재실행해 새 토큰을 읽는다).
- 첫 배포 `20261110-bun-0263253`은 시작 직후 이벤트 루프가 멈췄다. launchd에서 재현: 새 바이너리는 macOS 개인정보 보호 결정이 없어서, 읽기 전용 확인이 `~/Library/Mail`·`Safari` 등을 `realpath` 하면 전체 디스크 접근 동의를 기다리며 막혔다. `20261109-bun-bd931d0`로 되돌린 뒤, 보호 경로를 실제로 건드리기 전에 이름만으로 거부하게 고친 `2024f08`을 launchd 재현에서 확인하고 다시 배포했다. 실패한 릴리스 디렉터리는 사용하지 않는다.
- 설치: `releases/20261110-bun-2024f08`, Host SHA-256 `e9881f5f…`, UI 94개 파일 일치, `agent-browser` 복사. 백업 `backups/pre-20261110-bun-2024f08-1794241250707/`(`ghost-backup/2`, complete). PID 32865 → 46001, Ghost 25·대화 67·맡긴 일 59·결정 28 식별자 보존, health·공개 origin 200, 제공 UI에 새 번들. Mac 앱은 external 모드로 재실행했다(PID 46305). 오래 멈춰 있던 twillroom 읽기 확인 승인 1건은 새 정책에 맞춰 승인해 정리했다.
- 되돌릴 때는 `current`를 `releases/20261109-bun-bd931d0`으로 바꿔 LaunchAgent를 재시작하고 Mac 앱을 다시 연다. 스키마 변경은 없다. 이전 릴리스에서는 Space 접근이 다시 Ghost별 권한(지금은 빈 목록)으로 읽혀 Space를 보지 못한다. 운영 데이터(모델·도구·활동·반복 작업·Space)는 소유자 API로 되돌린다.

### iPhone 웹 UI 셸·기기 소유자 동등 권한 운영 반영 — 2026-11-09

- 소유자 결정: iPhone은 하위 호환이 아니라 또 하나의 접속 방식이다. iPhone 앱은 Host가 제공하는 웹 UI를 WKWebView로 여는 셸이 되고, 페어링·Keychain 토큰·알림 권한·APNs·알림 탭 이동·첫 로드/연결 불가 화면만 네이티브로 남긴다. 페어링한 기기는 기기 관리(페어링 시작, 기기 이름 변경, 다른 기기 해제)를 뺀 소유자 동등 권한을 가진다. 기기는 스스로 해제할 수 있다. 기기 관리 예외는 격리 경계가 아니다(기기가 PC 실행을 허용할 수 있으므로). 웹 UI에 모바일 레이어(하단 독, 키보드 위 입력창, 하단 시트, 터치 메뉴, 설정 목록/상세, 이 기기 알림 설정)를 더했다. 원장 스키마는 바꾸지 않았다(기기별 알림 설정은 `settings` 키 `device.alerts:<id>`).
- 소스: `main`을 `autonomy-integrated-20261109`와 병합한 뒤(`dfccbd8`, `f1227fa`) `bd931d0`. 검사: 계약·Host 타입 검사, Host 582 통과·7 생략, UI 137 통과·빌드, 브라우저 시각·기능 82 통과(데스크톱 기준 이미지 불변, 모바일·iPhone 기준 갱신), iOS core 20 통과, 시뮬레이터 UI 테스트(페어링 화면, 연결 불가, 격리 Host에 페어링한 셸의 홈·확인할 일·맡긴 일·설정·이 기기 및 대화 입력창-키보드) 통과. 독립 검토: Host·계약(GLM 작성)은 Claude Opus, 웹 UI(Codex 작성)는 Claude, iPhone 셸(Claude 작성)은 Codex가 검토했고 P0·P1 없음. 지적된 P2·P3(셸 준비 상태·APNs 재등록·IPv6 origin·이전 연결의 401, 데스크톱 메뉴·검색·Tauri 좁은 창·시트 포커스 등)는 수정했다.
- 설치: `releases/20261109-bun-bd931d0`, Host SHA-256 `150692e8…`, UI 93개 파일 원본/사본 일치, `agent-browser` SHA-256 `19680f06…`(이전 릴리스에서 복사, `release.json`에 전체 해시). 백업 `backups/pre-20261109-bun-bd931d0-1794228611238/`(`ghost-backup/2`, complete). 13시간 전부터 대화가 멈춘 채 `running`으로 남은 맡긴 일 `71a1acf3…`(twillroom 푸시 상태 확인)은 진행 중인 실행이 없어(대화 busy false, live running false) 유휴로 판단했다. 설치 사본을 별도 루트·포트에서 실행해 health·UI를 확인한 뒤 `current`를 원자 교체하고 정상 재기동했다(PID 26240 → 31736). 단일 리스너·새 실행 경로·준비 상태, Ghost 24·대화 41·맡긴 일 40·결정 18 식별자 보존, 공개 origin health와 토큰 비주입, 제공 UI 번들 일치를 확인했다.
- 처음 설치 사본에는 `agent-browser`가 빠져 `current/agent-browser`가 약 3분간 없었다. 같은 해시의 고정 바이너리를 새 릴리스에 복사해 복구했다(브라우저는 호출 시점에 실행 파일을 연다). 다음 릴리스도 `ghost`·`ui/`와 함께 `agent-browser`를 넣어야 한다.
- Mac 앱은 external 모드로 다시 열었지만 화면이 잠겨 있어(활성 디스플레이 없음) 실제 창 확인은 하지 못했다. iPhone14에는 빌드 6을 설치했다(개인 팀, 알림 권한 없이 서명). 운영 Host에는 아직 페어링한 기기가 없다.
- 되돌릴 때는 `current`를 `releases/20261109-bun-2bf4792`로 바꿔 LaunchAgent를 정상 재시작한다. 스키마·자격 형식은 그대로라 DB·secrets 복원은 필요 없다. 이전 릴리스는 이 기간에 연결한 기기를 기기 명령만 보낼 수 있는 기기로 읽는다.

### 자동 활동·PC 직접 실행 운영 반영 — 2026-11-09

- 소스 `2bf4792`는 자동 활동 구현과 운영 `cd1527b`의 브라우저·금고·협업 및 전체 Ghost 기기 접근 정책을 합친 검증본이다. [구조와 권한 경계](architecture.md#standing-activities-not-an-always-thinking-agent), [설정 방법](#자동-활동과-pc-실행)을 따른다. Ghost별 상시 VM이나 LLM 하트비트 대신 Host 감지 → 한도가 있는 맡긴 일을 사용한다.
- 검사: 계약·Host 타입 검사, Host 578 통과·5 생략(4,118 assertions), 실제 Chrome 검사 4 통과, UI 128 통과·타입/빌드, 브라우저 시각·기능 61 통과. 실제 Pi와 PC 파일·셸로 실패 → 같은 맡긴 일/대화 재개 → 새 OS 바이트 읽기·쓰기·실행·산출물 수용을 검증했다. 의심했던 환경 캐시 문제는 재현되지 않았고 런타임 우회 수정은 하지 않았다.
- 독립 검토: Codex 작성 통합 Core·실행 환경·UI는 Claude, Claude 작성 계약·API·문서는 Codex가 검토했다. 실제 응답 메타데이터로 vendor 차이를 확인했다. 통합 검토의 확정 지적은 없다. 그 전 실제 실행에서 찾은 승인 뒤 대기 고착과 자동 활동 결과의 직접 대화 권한 확장 등은 구현·회귀·실제 실행으로 수정했다.
- 격리된 실제 모델: PC 권한 전 거절·허용 뒤 정확한 cwd의 파일/셸·산출물 수용, Apple container의 Host 파일 비가시성과 원본 보존, 로컬 Gitea 및 엄격한 TLS IMAP/SMTP 원본 읽기 → 유휴 승인 대기(전송 0회) → 승인 후 정확히 1회 댓글/회신 → 완료를 확인했다. 중복 감지·변경된 head/UID·중지·수동 답글 대상 고정도 확인했다. 실제 메일 계정이나 외부 수신자에게 보내지 않았다.
- 공식 Manus 문서 조사 뒤 240초 상대 다음 점검을 저장하고, 유휴 확인 후 Host를 정상 종료·재시작했다. 동일한 실행·시각·비교 기준이 남았고 자기 점검이 정확히 한 번 완료됐다(전체 2회); 변경 없음 결과는 알림 없이 종료했다. 실제 브라우저의 제목/본문 관측이 검토자의 `evidence_read`에 전달되는 것도 확인했다. 시험 원장·Pi·모델 캐시에서 제공자 자격 값의 일치가 0건이었다.
- 설치: `releases/20261109-bun-2bf4792`, Host SHA-256 `1bfe723f…`, UI 93개 파일 원본/사본 일치, `agent-browser` SHA-256 `19680f06…` 보존(`release.json`에 전체 해시). 백업 `backups/pre-autonomy-20261109-1794158897180/`: `db/backup.json`은 `ghost-backup/2`, complete, 원장 스키마 6·두 DB 및 금고 DB/키의 무결성·해시 확인. 부속 상태 34개 파일과 console 설정의 바이트·권한도 확인했다.
- 설치 사본을 자격·Mac watch·기억 연동을 끈 운영 백업 사본에서 실행했다. 스키마 6→7, Ghost 24·대화 40·맡긴 일 39와 질문·수정 이력 보존, 금고 API 200·제공 UI 바이트 일치를 확인했다. 모델 자격을 의도적으로 복사하지 않아 이 복원 검사의 모델 준비 상태는 false였고, 실제 모델 실행은 별도 새 루트에서 검증했다.
- 유휴에서 `current`를 원자적 rename으로 교체·대상 확인 후 기존 Host에 `SIGTERM`을 보냈다(PID 57107→26240). 새 `host.json` 파일 이벤트로 재기동을 관측했다. 단일 62062 리스너·새 실행 경로·운영 DB 루트·스키마 7·모델 준비 상태·health/공개 origin/금고 API 200, 기존 Ghost·대화·맡긴 일·결정·기기 식별자와 모델·도구·자격·소유자 토큰·console 설정 보존을 확인했다. PC 권한·연결 계정·활동 규칙은 자동 부여/생성하지 않았다.
- 설치된 Mac 앱은 external 모드에서 정상 종료·비활성 재실행했다(PID 54752→28423). 셸 번들은 교체하지 않았다. 새 창은 `accessible:false`, `is_focused:false`여서 네이티브 클릭은 확인하지 않았고 앞으로 강제 이동하지 않았다. 운영 Host가 제공하는 실제 UI에서 자동 활동 생성 양식(PC 미허용 상태), 연결 계정 탭을 열고 저장 없이 닫았다.
- Git: 전용 브랜치는 일반 푸시했다. canonical `main`의 기존 미커밋 기기 알림 작업과 겹쳐 `git merge --ff-only`가 거절됐으므로 그 변경은 stage/commit/stash/reset하지 않았다. `main`은 미통합이며 검증 소스는 `autonomy-integrated-20261109`에 보존한다.
- 되돌리기: 이전 `cd1527b`와 스키마 6 백업을 보존했다. 스키마 6 Host는 7을 거절하므로 링크만 되돌리지 않는다. 데이터·자격 복원은 별도 소유자 승인이 필요하다.


### 브라우저·금고·협업 개선 운영 반영 — 2026-11-09

- 설계: [agent-capabilities](agent-capabilities.md). Host 브라우저(agent-browser + Chrome, Host 출구 프록시, 결제·전송은 승인), Ghost 금고(Shade 모델 포팅, 보안 입력 양식, 값은 모델·원장에 남지 않음), 자식→부모 질문(`ask_parent`/`answer_child`), 판정 근거·수정 범위, 자식 검사, 교훈 전달, 효과 도구가 있는 라운드의 순차 실행. 원장 마이그레이션 6(`work_questions`, `works.revise_history`·`question_nudges`).
- 검사: Host 468개 중 462 통과·6 생략(실제 Chrome 4개는 `GHOST_BROWSER_SMOKE=1`로 따로 통과: 공개 페이지·프록시 거절·Ghost별 로그인 복원, WebRTC UDP 0패킷, 스크린샷 잠금, 인계 후 마지막 페이지 복원), 타입 검사, UI 114개·빌드, 시각/기능 53개. 독립 검토: 협업·금고·브라우저(Codex 작성)는 Claude, UI(GLM 작성)는 Claude Opus, 통합 코드(Claude 작성)는 Codex가 검토했다. P1 4건(WebRTC UDP 우회, 업로드·다운로드 경로 경쟁, 보안 양식 `kind` 누락, 저장 실패 대화상자 고착)과 P2·P3를 고치고 회귀 검사를 더했다.
- 실제 모델(운영 사본 위 격리 루트): 브라우저로 example.com→IANA 이동, 보안 양식 요청→금고 경로 답변(일반 답변은 409)→the-internet 로그인 성공(`[redacted]` 표시), 카드 채우기 승인 대기→승인 후 입력, 인계 창 열림→답변 후 이어가기, 자식의 `ask_parent`→부모 `answer_child`→검사·검토 통과. 원장·Pi·금고 DB에서 시험 비밀번호·카드 번호가 발견되지 않았다(사이트 본문에 원래 적힌 데모 비밀번호만 Pi 기록에 있음).
- 설치: `releases/20261109-bun-eff8fba`로 먼저 전환한 뒤, `/tmp` 정리로 소켓 디렉터리가 사라져도 다시 만드는 수정을 더한 `releases/20261109-bun-cd1527b`로 다시 전환했다. Host 원본·사본 해시 일치, `agent-browser`는 upstream 공개 SHA-256(`19680f06…`)과 같다. 설치 사본을 운영 백업 사본 위 임시 루트·포트에서 실행해 스키마 6, health, 금고 API, UI, 실제 모델의 네이버 열기를 확인했다.
- 백업: `backups/pre-capabilities-20261109-eff8fba-1794151213000/`(스키마 5, artifacts·secrets·config·모델 캐시·console) 와 `backups/pre-cd1527b-20261109-1794151565000/`(스키마 6, 금고 DB·키 포함). 두 번 모두 유휴(바쁜 대화·진행 중 맡긴 일 0)를 확인하고 전환했다.
- 사고: 첫 전환에서 링크 교체 명령(`mv -h`)이 실패한 채 재기동 신호가 나가, 이전 실행 파일이 새 config의 `browser` 키를 거부하고 원장을 열기 전에 종료했다. 곧바로 `os.replace`로 링크를 바꿨고 launchd가 새 Host를 띄웠다. 데이터 변경은 없었다. 이후 전환은 `os.replace`만 쓴다.
- 운영 확인: 단일 리스너, 새 실행 경로, 스키마 6, 준비 상태, Ghost 24·대화 40·맡긴 일 39 식별자 보존, 금고 API 200, 제공 UI 번들 일치, 설정 › 금고 탭을 운영 웹 UI에서 열었다. 활성 Ghost 22명에게 브라우저·금고 도구를 부여했다(소유자 지시: 넓은 권한). 운영 대화에 검증 메시지는 보내지 않았다.
- Mac 앱은 external 모드로 정상 종료 후 다시 열었다. 화면이 꺼져 있어(CoreGraphics 활성 디스플레이 없음) 네이티브 창의 화면 확인은 하지 못했고, 같은 Host가 제공하는 웹 UI로 대신 확인했다.
- 되돌리기: 스키마 6은 이전 실행 파일이 거부한다. 이전 릴리스로 돌아가려면 `config.json`에서 `browser` 키를 빼고 `pre-capabilities-…` 백업(스키마 5)을 복원해야 하며, 이는 소유자 승인이 필요하다. 같은 스키마 안의 되돌리기는 `current`를 `releases/20261109-bun-eff8fba`로 바꾸면 된다.

### 기기 범위 제거·한 단계 페어링 운영 반영 — 2026-11-08

- 소유자 결정: 연결된 iPhone은 고른 Ghost로 제한하지 않는다. 기기 Ghost/대화 권한을 계약·Host·웹 UI·iPhone에서 없앴다. 기기는 소유자 전용 모음(반복 작업·Space·제공자·다른 기기·샌드박스)을 제외한 모든 Ghost·대화·맡긴 일·결정·알림을 보고, 기기용 명령만 보낸다. 철회가 통제 수단이다. `device.pairing_start`는 필드가 없고, 기기 이름은 휴대전화가 claim에 보낸 이름이다. 원장 스키마는 바꾸지 않았다(`devices.grants`·`pairings.grants` 열은 `'[]'`로 남겨 이전 릴리스가 원장을 열 수 있다).
- 검사: Host 397개 중 395 통과·2 생략, 타입 검사, UI 82개·빌드, 계약 타입 검사, iOS core 44개·시뮬레이터 UI 13개. 격리 Host(임시 루트·62199)와 시뮬레이터에서 딥링크 페어링→기기 자체 이름 등록→페어링 뒤 만든 Ghost까지 목록 표시→대화 열기를 확인했다. 독립 검토: Host·계약·웹(Codex 작성)은 Claude, iPhone(Claude 작성)은 Codex가 검토했고 P0–P2 지적은 없었다. 지적된 문서 한 줄과 기존 재시도 이름 문제는 고쳤다.
- 소스 `1fde344`를 `releases/20261108-bun-1fde344`에 설치했다. Host 원본·사본, UI 93개 파일 해시 일치, 설치 사본을 별도 루트·포트에서 실행해 health·UI 제공을 확인했다. 백업 `~/.local/share/ghost/backups/pre-20261108-bun-1fde344-1794149284782/`(`ghost-backup/2`, `complete: true`, artifacts·secrets·config·모델 캐시·console 설정 포함). 유휴 확인 뒤 `current`를 원자 교체하고 정상 재기동했다(PID 23039 → 31957). 단일 리스너·새 실행 경로·운영 DB·준비 상태와 Ghost 24·대화 40·맡긴 일 39·결정 9의 식별자 보존을 확인했다. 공개 origin health 200, 제공 UI 번들이 설치 사본과 같다.
- 설치된 `Ghost.app`을 정상 종료 후 external 모드로 다시 열어 설정 › 기기에서 새 화면(`기기 연결`, 권한 편집 없음)을 확인했다. 운영 페어링 코드는 만들지 않았다. iPhone14에는 빌드 5를 설치했다(개인 팀, 알림 권한 없이 서명). 운영 Host에는 아직 연결된 기기가 없다.
- 되돌릴 때는 `current`를 `releases/20261108-bun-570c27d`로 바꿔 LaunchAgent를 정상 재시작한다. 스키마·자격 형식은 그대로라 DB·secrets 복원은 필요 없다. 이전 릴리스에서는 이 기간에 연결한 기기의 권한이 `[]`로 읽혀 아무 Ghost도 보이지 않는다.

### 실행 안전성 보강 운영 반영 — 2026-11-08

- 상태 루트의 SQLite 소유권 잠금, 동기 API 변경·성공 기록의 원자적 커밋, 비동기 요청 신원·효과 기록, 두 DB를 함께 동결하는 백업을 검증했다. 원장 마이그레이션 5는 `requests.state`만 추가한다. 스키마 4 실행 파일로 직접 되돌릴 수 없으며 데이터·자격 복원은 별도 승인이 필요하다.
- 검사: Host·계약 타입 검사, Host 테스트 395개 통과·1개 생략(`GHOST_TEST_CONTAINER=1`, 1,927 assertions), 독립 실행 파일 빌드. 실제 CLI에서 동일 루트의 두 번째 Host 거절, 실행 중 백업·별도 루트 복원 후 Ghost 식별자 보존을 확인했다.
- 새 컴파일 Host와 격리된 실제 `glm-5.3`·Apple container 업무로 실행 중 `SIGKILL`→효과 대사→완료(append 1회), 취소→재시작 후 취소 유지·컨테이너 해제, 실패→동일 맡긴 일 재개→완료를 확인했다(전체 48.66초). 임시 상태·자격·컨테이너를 제거했다. 이 검사는 설치판의 장기 실업무나 실물 iPhone 수용을 대신하지 않는다.
- 독립 검토: 명령·원장은 Codex 작성→Claude 검토, 잠금·백업·종료 경로는 GLM 초안·Codex 복구→Claude Opus 검토. 명령 검토의 승인 대기 때문에 소유자 자격 삭제·문서 저장·샌드박스 제어가 막히던 P2를 별도 API 효과 범위로 고치고 재현·회귀 검사를 통과했다. 잠금·백업 검토의 P0/P1/P2 지적은 없다.
- 구현 `7ce91f4`를 병행 UI·네이티브 변경과 합친 `570c27d`를 `releases/20261108-bun-570c27d`에 설치했다. Host 원본·설치 사본 해시가 일치하고, UI 93개 파일은 이전 운영 `338dd06`과 바이트가 같다. 네이티브 셸은 교체하지 않았다. 설치 사본도 별도 상태 루트에서 실행해 health·UI·번들 바이트를 확인했다.
- 전환 전 백업 `~/.local/share/ghost/backups/pre-durability-20261108-bun-570c27d-1794139196552/`: `db/backup.json`은 `ghost-backup/2`, `complete: true`, 두 DB 무결성·해시 확인, 원장 스키마 4. artifacts·secrets·config·모델 캐시·console 설정을 보관했다. 상태 루트에 `skills/`는 없고, 설정된 외부 스킬 루트는 변경하지 않았다.
- 유휴·이전 실행 경로·리스너·DB 루트·링크·config·자격을 재확인한 뒤 원자적으로 전환하고 정상 재기동했다(PID 16460 → 23039). 새 경로의 단일 리스너·운영 DB·health 200·제공자 준비 상태와 스키마 5를 확인했다. Ghost 24·대화 40·맡긴 일 39의 모든 식별자, 소유자 토큰, config·console 설정 및 자격 파일 3개의 바이트를 보존했다.
- 설치된 `~/Applications/Ghost.app`을 정상 종료하고 external 모드로 다시 실행했다(PID 27071). 실제 설치 경로와 메인 대화의 AX 화면 준비를 확인했다. 운영 제공 UI의 `main-Bgsl9EkZ.js`도 보존한 설치 바이트와 일치한다. 검증용 운영 메시지나 모델 설정은 저장하지 않았다.
- 이전 `338dd06` 릴리스와 스키마 4 백업은 보존했다. 이제 이전 실행 파일로 링크만 되돌리면 스키마 검증에서 거절된다. 이전 상태로 복원하려면 별도 소유자 승인이 필요하다.

### 펫에 붙는 대화창 운영 반영 — 2026-11-08

- 소스 `338dd06`(main; 운영 `fb34f1f`의 설정·모델 카탈로그·파일 읽기 시트 등을 유지)을 `releases/20261108-bun-338dd06`에 설치했다. 펫 클릭 지연·두 번 클릭 구분을 없애고, 400×440 대화면을 펫의 실제 SVG 그림·상태 말풍선 위에 붙인다. 투명 창의 여백은 앵커에서 빼고, 몸통 중심으로 꼬리를 맞춘다. 구석에서는 같은 모니터 작업 영역 안쪽으로 이동하며, 위 공간이 모자라면 높이를 줄인 뒤 최소 높이도 안 되면 아래로 펼친다. 표시 영역은 companion 전용 IPC로 전달하고 메모리에만 보관한다.
- 검사: Host 353개 통과·2개 생략 및 타입 검사, UI 84개·타입 검사·빌드, Rust 24개·fmt·clippy `-D warnings`, Tauri 번들 빌드. 격리 Host·브라우저에서 Enter 전송, Shift+Enter 줄바꿈, 실패 시 초안 보존, Ghost 전환 시 이전 대화·초안 제거, 사라진 대상의 기본 대화 복구를 확인했다. 독립 검토의 대상 정규화·macOS 이전 화면 배율 참조 두 지적을 수정했고, 추가 그림 앵커·권한 경계 검토에는 지적이 없었다.
- 격리 네이티브 앱의 실제 펫 버튼 경로로 왼쪽·오른쪽 아래 구석의 창 위치와 꼬리 정렬을 화면에서 확인했다. 검사 중 소유자의 Safari 전환으로 정상 포커스 상실 닫기가 빨리 발생해, 화면 검수에는 닫기 직전 디버거 중단점도 사용했다. 닫기 규칙은 바꾸지 않았다. 혼합 배율·음수 모니터 좌표·부족한 위 공간·크기 변경 시 앵커 무효화는 네이티브 테스트로 검증했다.
- Host 원본/설치 사본 및 UI 93개 파일 해시가 일치한다. 설치 사본 Host·UI를 자격 없는 별도 상태 루트·모의 제공자에서 실행해 실제 메시지 왕복을 확인했고, 서명한 셸의 external 프로브도 같은 Host 연결을 확인했다. 새 앱은 기존 로컬 방식인 ad-hoc 서명이며 `codesign --verify --strict`와 아이콘 원본 일치를 확인했다.
- 백업 `~/.local/share/ghost/backups/pre-pet-20261108-338dd06-1794138526515/`: `db/backup.json`은 `ghost-backup/2`, `complete: true`, 두 DB 무결성 확인. 상태 부속 파일·console 설정과 이전 앱(`Ghost.app`, 교체 직전 원본 `Ghost.original.app`)을 보관했다. 유휴·이전 링크 재확인 뒤 `current`를 원자적으로 교체하고 Host를 정상 재기동했다(PID 4892 → 16460). 단일 리스너·새 실행 경로·운영 DB·준비 상태, Ghost 24·대화 40·맡긴 일 39의 모든 식별자와 config·secrets 바이트 보존을 확인했다.
- 설치된 `~/Applications/Ghost.app`을 external 모드로 실행하고 실제 `⌘⇧G` 입력으로 운영 대화를 열어, 머리 바로 위의 짧은 간격·오른쪽 구석의 안쪽 정렬·새 대화 UI를 화면 캡처로 확인했다. 운영 메시지나 모델 설정은 저장하지 않았다. 기존 대화 본문은 이 작은 창에서 계속 텍스트로 표시한다.
- 되돌릴 때는 앱을 정상 종료하고 `current`를 `releases/20261108-bun-fb34f1f`로 바꿔 LaunchAgent를 정상 재시작한 뒤, 백업의 `Ghost.app`을 설치 경로로 복원한다. 저장 형식·자격 형식 변경은 없으므로 DB나 secrets 복원은 필요 없다.

### 설정 레이아웃·모델 폴백 경로 운영 반영 — 2026-11-08

- 소스 `fb34f1f`(main; 설정 `4161737`, 검색 복구 `79b46d0`, 모델 우선 배치 `caa5fec`와 병행 모델 카탈로그·대화 결정·제목 표시줄 여백 통합)을 `releases/20261108-bun-fb34f1f`에 설치했다. 설정 메뉴 폭·공통 섹션 표면을 통일하고 검색 가능한 작은 roster, 연결된 기본/대체 모델 경로, 모델 검색·중복 선택 방지·순서/삭제 조작을 제공한다. 긴 역할 지시는 모델 뒤에, 상태·메인 지정·삭제는 운영 섹션에 두며 스킬·도구 선택은 유지했다. 셸·저장 형식 변경은 없다.
- 검사: Host 타입 검사·테스트 353개(+2 생략)·컴파일, UI 타입 검사·빌드·테스트 84개, Playwright 35개 통과. 격리 Host에서 모델 추가·교체·순서·상속의 재접속 후 보존, 실패 시 기존 값 유지·자동 재전송 없음, 키보드 탐색과 도구·스킬 저장을 확인했다. 밝게/어둡게·1280/390px 화면을 점검했다. 독립 Codex 검토의 검색 임계값(8→7명) 복구 지적은 수정 전 실패·수정 후 통과 브라우저 회귀로 보존했다.
- 백업 `~/.local/share/ghost/backups/pre-settings-20261108-bun-fb34f1f/`: `ghost-backup/2`, `complete: true`, 생성 시각 `1794137541083`, DB 해시·두 DB `integrity_check` ok, artifacts·skills·secrets·config 권한 유지 복사. Host 원본/사본과 UI 93개 파일 해시 일치. 자격·Mac watch 설정을 복사하지 않은 임시 루트에서 백업 DB로 설치 바이너리·새 UI·기존 식별자 보존을 확인했다.
- 유휴 재확인 후 `current`를 원자적으로 교체하고 Host를 정상 재기동했다(PID 1416 → 4892). 단일 리스너·실행 경로·운영 DB·준비 상태, Ghost 24·대화 40·맡긴 일 39의 식별자와 config·secrets 바이트 보존을 확인했다. 설치 앱(external)을 정상 재실행해 실제 모델 경로와 선택기의 `GPT-6` 검색·이미 사용 중인 모델 표시를 확인하고 저장하지 않고 닫았다. 운영 모델 설정은 그대로다. 임시 Host·브라우저는 종료했다.
- 되돌릴 때는 `current`를 `releases/20261108-bun-7b5e80a`로 교체하고 LaunchAgent를 정상 재시작한다. 데이터·인증 복원은 필요 없다.

### 동적 모델 카탈로그 운영 반영 — 2026-11-08

- 구현 `23d83e1`을 병행 중인 파일 읽기 시트·사이드바와 통합한 `3a21717`을 `releases/20261108-bun-3a21717`에 설치했다. Host와 UI 93개 파일의 설치 사본 해시가 빌드 원본과 일치했다. 분리 루트의 설치 실행 파일에서 health·카탈로그·실제 제공 UI 바이트를 확인했다. 원장 마이그레이션은 없다.
- 표준 제공자는 models.dev의 접점별 활성 모델을 자동 노출한다. Codex는 계정의 모델 API를 별도로 조회한다. 마지막 성공 메타데이터를 캐시하고 6시간 뒤 갱신하며, 저장된 모델 지정·대체 모델·인증은 바꾸지 않는다. 새 MiniMax의 필수 adaptive thinking도 `reasoning_options` 선언으로 처리한다.
- 검사: Host 353개 통과·2개 생략, 계약·Host 타입 검사·실행 파일 빌드, 통합 UI 87개·타입 검사·빌드, 시각 회귀 32개 통과. 서로 다른 제공자의 코드 검토에서 접점 판별·캐시 쓰기 복구·구독 전용 모델 필터·오류 스트림 정리 4건을 수정했다. 분리된 실제 모델 실행에서 GLM Flash·MiniMax M3.1 Flash(`끔` 선택)·M3(`높음` 선택)가 모두 HTTP 200과 계산 결과 `56`을 반환했다.
- 백업 `~/.local/share/ghost/backups/pre-model-catalog-20261108-release/`: `ghost-backup/2`, `complete: true`, 두 DB 무결성 확인, artifacts·secrets·config 사본. 유휴 확인 후 `4cba876`에서 원자적으로 전환하고 Host를 정상 재기동했다(PID 90046 → 97048). 단일 리스너·준비 상태, Ghost 24·대화 40·맡긴 일 39, 저장된 제공자 목록·기본 모델·config 및 인증 파일의 바이트 보존을 확인했다.
- 설치 앱을 external 모드로 새로 읽어 GLM 3종과 MiniMax 3종(기존 Preview 포함)을 확인했다. 네이티브 AX 입력은 거부되어 직접 입력 검증은 같은 운영 UI의 격리 브라우저로 수행했다: 수동 ID 추가→삭제→취소, 기본 모델 선택기에 새 모델 표시, 콘솔 오류 없음. 검증용 ID는 저장하지 않았고 브라우저와 임시 Host를 종료했다.
- 후속 병행 릴리스 `7b5e80a`·`fb34f1f`에도 이 구현이 포함됨을 Git 조상 관계와 운영 API에서 확인했다. 이 기능만 되돌릴 때 기준은 `4cba876`이지만 이후 UI 변경도 빠지므로, 현재 릴리스의 되돌리기 절차를 먼저 따른다. 생성된 `models.json`·`codex-models.json`은 권위 있는 사용자 데이터가 아닌 메타데이터 캐시다.
### 제목 표시줄 아래 패널 위 여백 운영 반영 — 2026-11-08

- 소스 `7b5e80a`(main; 메인 시트의 위 여백 8px — 그 전에는 `margin: 0 8px 8px 0`로 패널 윗변이 제목 표시줄에 바로 붙어 가려진 것처럼 보였다)를 `releases/20261108-bun-7b5e80a`에 설치했다. Host는 당시 운영 `3a21717` 것과 같은 바이트를 복사했다. UI 93개 파일 해시 일치, 백업 DB 사본 위 임시 루트·포트에서 health·새 번들(`main-CD6BUIiB.js`) 확인.
- 검사: UI 테스트 87개·타입 검사·빌드, 시각 회귀(전체 통과; 병행 작업의 Playwright 실행과 임시 루트 충돌로 몇 차례 재실행 후 최종 35개 통과). 설치 앱 창을 영역 캡처로 확인: 패널 윗변이 제목 표시줄 아래 20px쯤에 온전히 보이고 오른쪽 둥근 모서리가 그대로 그려진다.
- 백업 `~/.local/share/ghost/backups/pre-title-gap-20261108-bun-7b5e80a/`: `ghost-backup/2`, `complete: true`, 두 DB `integrity_check` ok. 유휴 확인 후 원자적으로 전환하고 정상 재기동했다(PID 97048 → 1416). 단일 리스너·준비 상태, Ghost 24·대화 40·맡긴 일 39, config 보존 확인.
- 병행 작업 안내: `releases/20261108-bun-bbded27`(521e661) 스테이징이 이 릴리스 아래 커밋 기반이다. 다음 배포는 main 선두(`7b5e80a` 이상)에서 다시 빌드해야 이 여백이 유지된다. 되돌릴 때는 `current`를 `releases/20261108-bun-3a21717`로 교체한다. 저장 형식 변화는 없다.

### 고정 roster·Ghost 풀 사이드바 운영 반영 — 2026-11-08

- 소스 `4cba876`(main; 사이드바 roster를 `고정`(메인 + 고정한 Ghost)과 `Ghost` 풀로 분리, 풀은 스크롤에 붙는 그룹 헤더에서 접고, 접힌 풀은 확인 필요·열린 대화 Ghost만 노출, 8줄 이상 펼치면 필터)을 `releases/20261108-bun-4cba876`에 설치했다. Host는 운영 `36fe9a4` 것과 같은 바이트를 복사했다(이후 Host·계약 변경 없음). UI 93개 파일 해시 일치, 백업 DB 사본 위 임시 루트·포트에서 health·새 번들(`main-D4UOwVyj.js`) 확인.
- 검사: UI 테스트 87개(roster 분리·헤더 접기·접힌 풀의 예외 노출·핀 순서 갱신)·타입 검사·빌드, 시각 회귀 32개(사이드바가 있는 화면 기준 갱신 후 통과). 격리 Host·브라우저에서 고정 그룹·접힌 풀 헤더 `(1)` 표시를 확인했다.
- 백업 `~/.local/share/ghost/backups/pre-pinned-roster-20261108-bun-4cba876/`: `ghost-backup/2`, `complete: true`, 두 DB `integrity_check` ok, artifacts·secrets·skills·config 복사. 유휴 확인 후 원자적으로 전환하고 정상 재기동했다(PID 87287 → 90046). 단일 리스너·준비 상태, Ghost 24·대화 40·맡긴 일 39, config 보존 확인. 설치 앱에서 `고정`(메인)·`Ghost 목록 펼치기 (21)`·진행 중 Ghost 노출을 확인했다.
- 되돌릴 때는 `current`를 `releases/20261108-bun-36fe9a4`로 교체하고 LaunchAgent를 정상 재시작한다. 저장 형식 변화는 없다(고정·펼침 상태는 브라우저 localStorage).

### 파일 읽기 시트 운영 반영 — 2026-11-08

- 소스 `36fe9a4`(main)의 파일 뷰어를 `releases/20261108-bun-36fe9a4`에 설치했다. 병행 중인 사이드바·오버레이 변경을 제외한 분리 작업 트리에서 빌드했고, 운영 Host는 `bdec231`과 같은 바이트를 복사했다. UI 93개 파일 해시 일치, 백업 DB 사본 위 별도 루트·포트에서 설치 사본의 health·기존 식별자·새 번들(`main-_QbmLPm5.js`) 응답을 확인했다.
- UI 테스트 90개·타입 검사·빌드, 뷰어 브라우저 회귀 4개 통과: Markdown 안전 표시·각주 이동·원문/복사/다운로드 바이트 보존, SVG 실제 디코딩·빈 파일·바이너리 저장, 긴 줄 접기·대용량 줄 번호 제한, 불러오는 중 닫기/다시 열기와 URL 회수. 기존 시각 회귀 28개도 구현 중 통과했다. 통합 실행은 다른 작업의 고정 임시 루트 사용과 충돌해 Host가 끊겼으므로, 최종 뷰어 회귀는 별도 `TMPDIR`에서 검증했다.
- 독립 Codex 검토에서 지적한 SVG의 XML 오분류와 줄 번호 메모리 증폭을 수정했다. Chrome·설치된 Mac 셸에서 합성 Markdown·PDF 실제 표시를 확인했고, Mac의 저장 파일이 원본 바이트와 같음을 확인했다. 밝게/어둡게·1440/390px 읽기 화면과 좁은 원문 화면도 확인했다. 문서·DB·인증 저장 형식 변화는 없다.
- 백업 `~/.local/share/ghost/backups/pre-file-sheet-20261108-bun-36fe9a4/`: `db/`는 `ghost-backup/2`, `complete: true`, 생성 시각 `1794136237212`, 두 DB `integrity_check` ok. artifacts·skills·secrets·config를 권한 유지 복사했다.
- 유휴(바쁜 대화·진행 중 Work 0), 이전 링크와 config 해시를 다시 확인한 뒤 원자적으로 전환하고 Host를 정상 재기동했다(PID 63667 → 87287). 새 경로의 단일 리스너·운영 DB·준비 상태, Ghost 24·대화 40·맡긴 일 39의 모든 식별자와 config 보존을 확인했다. 설치 앱(external)을 새로 띄워 기존 `3D 아트 위임 확인`의 `result.py`가 넓은 시트·줄 번호·복사/저장·줄 접기로 열리는 것을 창 캡처로 확인했다. 셸 번들은 교체하지 않았다.
- 되돌릴 때는 `current`를 `releases/20261108-bun-bdec231`로 교체하고 LaunchAgent를 정상 재시작한다. 데이터 복원은 필요 없다.

### 스레드 카드·작성기 개선 운영 반영 — 2026-11-08

- 소스 `bdec231`(main; `f9bfa2c` 위에 끝난 스레드 카드 접기·질문 카드 바로 답하기, 작성기 `/` 명령·`@` Ghost 위임·모델 칩 축약)을 `releases/20261108-bun-bdec231`에 설치했다. Host를 main에서 다시 컴파일했다(바이트가 `f9bfa2c` 빌드와 다름, `bdec231`의 Host 소스는 `f9bfa2c`와 같지만 빌드 시점 차이). UI 93개 파일 해시가 빌드 원본과 일치한다. 설치 사본을 백업 DB 사본 위 임시 루트·포트에서 두 번 실행했다: 기본 config와 운영 `config.json` 사본(`reach`·`skills`·`mac` 포함) 모두 health·새 번들 응답.
- 검사: Host 테스트 328개(+2 생략)·타입 검사, UI 테스트 90개·타입 검사·빌드, 시각 회귀 28개(대화 화면 4장 갱신 후 통과). 격리 Host·브라우저에서 `/` 목록·한글 필터(`/파` → 첨부), `@` 목록에서 Ghost 선택 → 맡기기 토큰에 수신자 표시, 진행 중 카드의 질문과 답변 칩(누르면 결정 해결·카드 정리), 끝난 카드 한 줄 접힘(52px)과 결과 줄 분리를 확인했다.
- 백업: `~/.local/share/ghost/backups/pre-thread-fold-20261108-bun-bdec231/`, `ghost-backup/2`, `complete: true`, 두 DB `integrity_check` ok, artifacts·secrets·skills·config 복사. 전환 직전 `current`가 여전히 `f9bfa2c`이고 `config.json` 변경 시각이 19:08 그대로임을 확인했다.
- 유휴(바쁜 대화·진행 중 Work 0) 확인 후 `current`를 원자적으로 교체하고 Host를 정상 재기동했다(PID 54254 → 63667). 단일 리스너·실행 경로·준비 상태(`provider zai-coding is ready`), Ghost 24·대화 40·맡긴 일 39, config 바이트 보존을 확인했다. 설치 앱(external)을 다시 띄워 메인 대화에서 뒤로/앞으로 단추와 끝난 스레드들이 한 줄로 접힌 것을 확인했다(대화 기록이 길어 접근성 트리에서 하단 작성기는 잘렸다 — 별도 브라우저 확인으로 대체).
- 되돌릴 때는 `current`를 `releases/20261108-bun-f9bfa2c`로 교체하고 LaunchAgent를 정상 재시작한다. 저장 형식 변화는 없다.

### Ghost 팀 인프라 운영 반영 — 2026-11-08

- 소스 `fa25e91`(브랜치 `ghost-team`: `d1dbfc1` 계약·원장, `adf1742` 기능, `a95b11e` 리뷰 수정, `b149db1` main 병합, `a71402d`·`fa25e91` UI)을 `releases/20261108-bun-fa25e91`에 설치했다. 먼저 `a71402d`를 설치해 확인한 뒤 실행 승인 카드의 중복 문구만 고친 `fa25e91`로 다시 바꿨다. 원장은 마이그레이션 4(`ghosts.fallbacks`·`skills`·`deleted_at`)로 `user_version` 4가 됐다. 이전 Host는 이 열과 새 config 키를 읽지 못한다.
- 기능: 웹 조사(`web_search`·`web_read`·`reach`, agent-reach 읽기 전용), Ghost별 스킬(`~/.agents/skills`의 SKILL.md를 지시문에 포함, `skill_read`, `GET /api/skills`), Ghost별 대체 모델(최대 3개, 재시도 가능한 오류·한도·쿼터·자격 없음일 때 다음 모델로 같은 턴 이어가기), Mac 도구(`host_*` 읽기 7종 + 승인형 `host_command_propose`)와 `mac.watch` 상주 점검, 위임 개선(자기 위임 거부, `reviewer_ghost_id`, 동료 목록에 모델·image·web·host 표시, 변경 시 목록 갱신), Ghost 삭제(`ghost.delete`, 은퇴 Ghost만, 기록은 tombstone), 사이드바(8명 이상이면 주요 Ghost + `+N` 펼침·검색·고정, 은퇴·삭제 숨김).
- 검사: Host 328개(+2 생략: Apple container, CI 환경의 실제 du), 타입 검사, UI 88개, `tsc -b`, 시각 회귀 28개(team·work 8장은 기대한 변경으로 갱신). 독립 검토: 대체 모델·Mac 도구(Codex 작성 → Claude 검토), 웹·스킬·위임(GLM 작성 → Claude Opus 검토), 계약·삭제(Claude 작성 → Codex 검토). 지적 P1 2건·P2 13건을 고치고 회귀 테스트를 더했다. 같은 검토에서 남은 P3: agent-reach가 띄운 자식 프로세스는 Bun에 프로세스 그룹 종료가 없어 `REACH_API_SUPERVISED=1`로만 감독한다. 삭제 시 연결된 iPhone 화면은 다음 스냅숏까지 남는다(요청은 거부됨).
- 백업: `~/.local/share/ghost/backups/pre-team-20261108-a71402d/`(`ghost-backup/2`, `complete: true`, 두 DB `integrity_check` ok, artifacts·secrets·config 복사, 직전 Ghost 설정 `ghosts-before-v3.json`). 설치 사본을 백업 DB 사본 위 임시 루트·포트에서 실행해 health·`user_version` 4·Ghost 24·대화 40·맡긴 일 39·`/api/skills` 25개를 확인했다.
- 유휴(바쁜 대화·진행 중 Work 0) 확인 후 config에 `reach`·`skills`·`mac`을 넣고 `current`를 원자적으로 교체해 Host를 정상 재기동했다(PID 26248 → 43570 → 49085). 단일 리스너·실행 경로·준비 상태(`provider zai-coding is ready`)를 확인했다. 운영 실측: 리서치가 `web_search`로 실제 결과를 가져왔고, 3D 아트가 `skill_read`를 썼다. Mac 관리는 첫 점검 기준 검토를 받아 host 도구로 `com.a7.infra.git-sync` 마지막 실행 실패(exit 1)를 찾고, 읽기 전용 `cat` 실행 승인을 요청했다(소유자 결정 대기). 재기동 뒤 일일 검토가 중복되지 않았다. 설치 앱(external)에서 `+20` 사이드바와 실행 승인 카드를 창 캡처로 확인했다.
- 로스터 정리: `specialist-engineering`·`specialist-operations` 삭제(tombstone). 활성 22개. Codex `gpt-6.1-sol`(대체: `gpt-6-luna` → `glm-5.3`): 메인·디자이너·3D 아트·플레이테스터·콘셉트·보안 점검. Codex `gpt-6-luna`(대체: `glm-5.3` → MiniMax): 레퍼런스. MiniMax(대체: `glm-5.3` → `gpt-6-luna`): 사용량·이슈 정리. 나머지 GLM `glm-5.3`(대체: MiniMax → `gpt-6-luna`). 웹 도구는 고객 응대·밸런스·플레이테스터·사용량·기억 관리를 뺀 Ghost, Mac 읽기 도구는 보안 점검, Mac 전체 도구는 Mac 관리만 가진다. 스킬: 메인·패널·하네스 회고·사용량 `agent-orchestra`(하네스 회고는 `agent-harness-construction`·`agent-introspection-debugging` 추가), 디자이너·콘텐츠 작가·SNS·고객 응대·레퍼런스 `anti-slop`, 3D 아트 `blender-general`·`tripo`·`game-asset-studio`, 기획·플레이테스터·밸런스 `game-dev-workflow`, 콘셉트 `anti-slop`·`pixel-art-aseprite`·`game-asset-studio`, 문서 작가 `anti-slop`·`a7garden-blog`·`portable-document-contract`, 리서치·경쟁 분석·AI 소식·이슈 정리 `agent-reach`, 보안 점검·Mac 관리 `pc-infra`. 웹을 얻은 Ghost의 역할 지시에서 "웹에 접근하지 못한다"를 지웠다.
- Macfra: 상주 에이전트 `dev.garden.macfra.agent`를 `launchctl bootout` 후 `launchctl disable`로 껐다(plist와 앱은 그대로). Macfra의 메일 승인 경로는 옮기지 않았고, 승인은 Ghost 앱·iPhone의 실행 승인으로 한다. 되살릴 때는 `launchctl enable gui/$(id -u)/dev.garden.macfra.agent && launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/dev.garden.macfra.agent.plist`.
- 통합: `ghost-team`과 `main`의 `1e87198`(제목 표시줄 탐색·사이드바 스크롤 레일)·`ed2f526`을 합친 `f9bfa2c`를 `main`에 fast-forward로 올리고 `releases/20261108-bun-f9bfa2c`에 설치했다. 사이드바는 `1e87198`의 스크롤 프레임·레일 안에 주요 Ghost + `+N` 접기를 넣었다. Host 328개·UI 90개·`tsc -b`·시각 회귀 28개(team·work 8장 갱신) 통과, 백업 `backups/pre-merge-20261108-f9bfa2c/`(두 DB `integrity_check` ok, config 사본), 임시 루트 시험 실행 후 유휴에서 전환(PID 51934 → 54254)했다. 설치 앱에서 제목 표시줄 뒤로/앞으로와 `+20` 사이드바를 창 캡처로 확인했다.
- 되돌리기: `current`를 `releases/20261108-bun-fa25e91`(같은 Host·스키마, `1e87198` UI 제외)로 바꾼다. 마이그레이션 4 이전 릴리스(`5bbeacb`, `1e87198`)는 원장 `user_version` 4를 거부하고 새 config 키(`reach`·`skills`·`mac`)도 거부하므로, 그쪽으로 되돌리려면 `config.json`과 두 DB를 `backups/pre-team-20261108-a71402d/`로 복원해야 하고 그 사이의 변경을 잃는다. 데이터 복원이므로 별도 승인을 받는다.

### 제목 표시줄 탐색·사이드바 스크롤 릴리스 대기, 잘못된 전환 복구 — 2026-11-08

- `main`의 `1e87198`(제목 표시줄 뒤로/앞으로·breadcrumb, 사이드바 roster 스크롤·레일, 스레드 패널 열고 닫기 애니메이션, 빈 대화의 초상 제거)을 `releases/20261108-bun-1e87198`에 설치·검증했다(UI 93개 파일 해시 일치, 임시 루트 시험 실행, 백업 `backups/pre-title-nav-20261108-bun-1e87198/`, `ghost-backup/2` complete, 두 DB `integrity_check` ok).
- 전환 1분 전(19:16 KST) `wt/ghost-team` 작업이 `releases/20261108-bun-fa25e91`을 배포하고 운영 `config.json`에 `reach`·`skills`·`mac`을 추가한 것을 확인하지 않고 `current`를 `1e87198`로 바꿨다. `main`의 Host는 `reach`를 모르는 키로 거부해 재기동하지 못했다(`config.json: unknown key reach`, 약 2분 중단).
- `current`를 원자적으로 `releases/20261108-bun-fa25e91`로 되돌리자 LaunchAgent가 Host를 다시 띄웠다(PID 51934). health·준비 상태(`provider zai-coding is ready`), Ghost 24·대화 40·맡긴 일 39를 확인했다. 데이터·설정 파일은 바꾸지 않았다.
- `1e87198`은 `ghost-team`과 합쳐질 때까지 대기 중이다. 두 브랜치가 `WorkspaceSidebar.tsx`·`compositions.css`·`App.tsx`를 함께 바꿨으므로 통합 빌드를 검증한 뒤에 배포한다. 전환 직전에는 `current`의 대상과 `config.json` 변경 시각을 다시 확인한다.

### 사람이 읽는 보고·참조 표식·대화 지도 스크롤 운영 반영 — 2026-11-08

- 소스 `176d1d6`(+ 후속 UI `e82cf30` 줄인 id의 고유 접두 해석, `5bbeacb` 코드 스팬 id의 괄호 흡수)를 `releases/20261108-bun-5bbeacb`에 설치했다. Host 변경은 직접 대화·작업 지시문(`OWNER_VOICE`: 소유자에게는 id·해시·바이트·종료 코드·도구 이름 없이 결과부터 말하기, 보고를 되풀이하지 않기, `complete` 요약 첫 문장과 `ask_owner` 질문도 사람용)뿐이고 계약·DB 스키마·셸은 그대로다. 컴파일 Host는 `176d1d6` 빌드를 그대로 썼고(이후 Host·계약 변경 없음, 바이트 일치) UI 93개 파일 해시가 빌드 원본과 일치한다. 설치 사본을 백업 DB 사본 위 임시 루트·포트에서 실행해 health·새 번들을 확인했다.
- UI: 끝난 Work의 보고와 위임 결과는 스레드 카드에서 돌아오는 OutcomeLine(상태 색 갈고리·알약, 파일 칩, 실패 사유)으로, 다른 Host 깨움은 한국어 한 줄 + 접힌 원문으로 보인다. 담당·판정·걸린 시간·식별자·크기·해시는 Peek(호버·키보드 포커스, 클릭 복사)로 옮겼다. 응답 본문의 UUID·줄인 id·해시는 RefMark(Work 상태 표식은 스레드를 열고, Ghost 얼굴, 파일 아이콘, 그 밖은 #)로 바뀐다. 대화 스크롤은 TranscriptRail(가는 thumb, 소유자 발화·스레드·돌아온 Work 눈금, 호버 이름·클릭 이동·끌기 탐색)로, 그 밖의 스크롤바는 트랙 없는 알약으로 바꿨다.
- 검사: Host 테스트 246개(+1 생략)·타입 검사, UI 테스트 71개(참조 분리·괄호 흡수·깨움 해석 추가)·타입 검사·빌드, 시각 회귀 28개(대화 화면 4개 기준 갱신 후 재통과; 모의 제공자가 보고 응답에 Work id를 되풀이해 표식 렌더링을 고정). 격리 Host·브라우저에서 Peek 호버, 표식 클릭 → 스레드 패널, 레일 눈금 호버·클릭 이동, thumb 끌기(77 → 0, 놓은 뒤 최신 따라가기로 튀지 않음)를 확인했다.
- 백업: `~/.local/share/ghost/backups/pre-human-reports-20261108-bun-{176d1d6,e82cf30,5bbeacb}/`, 각각 `ghost-backup/2`, `complete: true`, 두 DB `integrity_check` ok, artifacts·secrets·config 복사. 마지막 시각 `2026-11-08T09:48Z` 전후(`created_ms` 1794131315049).
- 유휴(바쁜 대화·진행 중 Work 0) 확인 후 세 번 `current`를 원자적으로 교체하고 Host를 정상 재기동했다(PID 39276 → 20886 → 23268 → 26248). 실행 파일·운영 DB·단일 리스너·준비 상태(`provider zai-coding is ready`), Ghost 23·대화 39·맡긴 일 39, config·secrets 보존을 확인했다. 설치 앱(external)을 정상 종료·백그라운드 재실행하고 메인 대화를 열어, 운영 데이터의 `3D 아트 위임 확인` 보고가 OutcomeLine + `result.py` 칩으로, 기존 응답의 id·해시·줄인 id가 표식으로 보이는 것을 창 캡처로 확인했다.
- 되돌릴 때는 `current`를 `releases/20261108-bun-9db4166`으로 교체하고 LaunchAgent를 정상 재시작한다. 저장 형식 변화는 없다.

### Ghost 설정·입력창 + 메뉴·첨부·데스크톱 아바타 운영 반영 — 2026-11-08

- 소스 `9db4166`의 Host·UI·Mac 셸을 `releases/20261108-bun-9db4166`에 설치했다. 계약·DB 스키마는 그대로다. 새 Owner API `POST /api/artifacts`(첨부 업로드, 20 MiB, 소유자 전용)와 첨부 내용의 모델 전달(이미지: 모델 카탈로그상 이미지 입력 모델만, 파일 4 MiB·메시지 8 MiB / 텍스트: 파일 100 KiB·메시지 200 KiB, 넘치면 생략 사유 표시)이 추가됐다. 컴파일 Host 바이트와 UI 93개 파일 해시가 빌드 원본과 일치한다. 설치 사본을 백업 DB 사본 위 임시 루트·포트에서 실행해 health·UI·`companion.html`·첨부 업로드 응답을 확인했다.
- UI: 설정의 아바타 보관함과 창 안 펫을 없애고 `데스크톱 아바타` 탭을 추가했다. 꾸미기는 모습만 다루고 이름·메인·상태·모델·역할·도구·샌드박스는 새 Ghost 설정 시트로 옮겼다. 입력창 왼쪽 아래 + 메뉴(사진·파일 첨부·일로 맡기기·나중에 보내기), 모델 선택은 보내기 옆. 프로젝트 화면을 새 구성 요소로 다시 짰다.
- Mac 셸: 투명·항상 위·모든 Space의 `companion` 창, 위치·표시 상태 저장, 기본 메뉴, 메인 창 닫기 시 숨김·Dock 재열기. 앱을 정상 종료(`quit`)한 뒤 임시 서명한 새 번들로 교체했고 `codesign --verify --strict` 통과, 아이콘 원본 일치. 이전 앱은 백업의 `Ghost.app`.
- 검사: Host 테스트 246개(+1 생략)·타입 검사, UI 테스트 63개·타입 검사·빌드, 시각 회귀 28개(홈·대화·Ghost 설정·프로젝트 기준 갱신 후 재통과), Rust fmt·clippy·테스트 12개, 격리 Host에서 첨부 업로드→전송→모델 요청, 일로 맡기기, 나중에 보내기, Ghost 설정 도구·상태 변경, 빌드 번들 데스크톱 아바타(표시·클릭·드래그·재실행 위치·설정 손상 시 기동·메인 창 복구) 확인. 독립 검토(첨부: Claude, 셸: Claude) 지적 P1 3건·P2 3건 반영.
- 백업: `~/.local/share/ghost/backups/pre-ghost-settings-20261108-9db4166/`, `ghost-backup/2`, `complete: true`, 두 DB `integrity_check` ok, artifacts·secrets·config 복사, 이전 `Ghost.app` 사본 서명 유효. 시각 `2026-11-07T16:09Z`.
- 유휴 확인 후 `current`를 원자적으로 교체하고 Host를 정상 재기동했다(PID 3071 → 39276). 실행 파일·준비 상태, Ghost 4·대화 9·맡긴 일 32, config·secrets 보존 확인. 새 앱에서 설정 → 데스크톱 아바타를 켜 데스크톱 오른쪽 아래에 `primary`가 상태 말풍선과 함께 뜨는 것을 화면 캡처로 확인하고 다시 껐다(기본값 꺼짐 유지).
- 되돌릴 때는 `current`를 `releases/20261108-bun-79bd394`로 교체하고 LaunchAgent를 정상 재시작하며, 앱을 종료하고 백업의 `Ghost.app`으로 바꾼다. 저장 형식 변화는 없다(업로드한 첨부 바이트는 artifacts에 남는다).

### Ghost 팀 구성 — 2026-11-08

- 소유자 요청으로 omp 오케스트레이션 역할과 실제 사용 패턴을 기준으로 Owner API에서 재구성했다. 릴리스 변경은 없다.
- 사용 패턴: 사용자 프롬프트가 있는 Codex 루트 세션 529개(보관 `archived_sessions/*.jsonl.zst` 409개 포함)와 omp 세션 110개, 모두 639개를 세션 단위로 분류했다(`zai/glm-5.3-flash` 분류기, 근사치). 코드 구현 169, UI/UX 디자인 109, 게임 기획 79, 에이전트·하네스 설정 79, 3D·Blender·Tripo 64, 인프라 58, 리뷰·QA 28, 리서치 23, 글 12, 픽셀 3.
- 활성: `메인`(기본, `codex/gpt-6.1-sol` high, 기존 도구 전부, 위임·검토·omp로 넘길 일 분류), `디자이너`(UI/UX 설계·스크린샷 검수·안티슬롭 문구 검수), `3D 아트`(에셋 설계·미실행 bpy 스크립트·Tripo 구분·렌더 검수), `기획`(게임 목표·성장·시스템·콘텐츠·월드). 디자이너·3D 아트는 시각 판단에 이미지 입력이 필요해 `codex/gpt-6.1-sol`, 기획은 `zai-coding/glm-5.3` high. 세 Ghost 모두 `delegate`·`schedule_*`·`ghost_list`·`memory_retain`이 없다.
- 은퇴: `specialist-engineering`·`specialist-operations`. Ghost 삭제 명령은 없어 `retired`로 둔다.
- 직접 수행하는 Ghost를 두지 않은 일: 코드 구현, 인프라 조작, 하네스 설정 변경, 픽셀 아트, 웹 조사. Work 샌드박스는 네트워크가 없고 이미지에 `python3`·`node`·`git`·`jq`·Blender가 없으며(perl·awk·sed·coreutils만) 저장소·호스트·앱에 닿지 않는다. 이런 일은 omp 세션에 남긴다. 아래 확장의 리서치·하네스 회고 등은 첨부 자료 분석까지만 한다.
- 검토 경계: GLM(텍스트 전용)·MiniMax는 이미지 입력이 없고 Anthropic 제공자가 없어, Codex가 만든 시각 결과의 검토도 Codex(메인)가 한다. 이 검토를 다른 vendor의 독립 검토로 치지 않는다. 기획(GLM)의 결과는 메인(Codex)이 검토하므로 vendor가 갈린다.
- 메인 직접 대화(`01a146f5-42fa-…`)에는 소유자가 고른 대화 모델 `zai-coding/glm-5.3`이 남아 있어 그 대화는 GLM으로 답한다. 메인의 Work·검토는 Ghost 모델(Codex)을 쓴다.
- 확인: 디자이너 직접 대화에 UI 스크린샷을 첨부해 화면 속 문구를 그대로 인용한 지적을 받았다(이미지 파트 1, `codex/gpt-6.1-sol`). 메인 Work가 3D 아트에게 bpy 스크립트를 위임 → 메인 검토 통과(미실행임을 확인) → 루트 Work가 `artifact_contains` 검사로 `done`. 앞선 작가 위임 확인에서는 하위 Work가 `zai-coding/glm-5.3`이었다. 모든 확인에서 오류 0건.
- 확장(같은 날, 소유자 요청 "모두 고스트로"): `ashishpatel26/500-AI-Agents-Projects`에서 고른 아이디어 17개를 Ghost로 만들었다. 은퇴했던 `작가`는 `문서 작가`, `specialist-research`는 `리서치`로 바꿔 다시 켰다.
  - Codex `gpt-6.1-sol`(이미지 입력·강한 판단): 플레이테스터, 콘셉트, 보안 점검. Codex `gpt-6-luna`: 레퍼런스. MiniMax `MiniMax-M3.1-Flash-Preview`: 사용량, 이슈 정리. 나머지 GLM `glm-5.3`: 패널, 콘텐츠 작가, 밸런스, SNS, 고객 응대, 경쟁 분석, 하네스 회고, 기억 관리, AI 소식, 문서 작가, 리서치.
  - 도구는 기획과 같은 16개다. `패널`만 `delegate`를 더 가져 같은 질문을 Codex Ghost와 GLM Ghost에 따로 맡기고 비교한다. 메인 페르소나는 동료 목록의 첫 줄 역할로 위임 대상을 고르도록 바꿨다.
  - 웹·호스트가 필요한 역할(리서치, 경쟁 분석, AI 소식, 이슈 정리, 하네스 회고, 사용량, 보안 점검)은 소유자가 첨부한 자료로만 일하고, 웹·호스트가 필요한 부분은 확인 필요로 남긴다고 페르소나에 적었다. 콘셉트는 이미지 생성 도구가 없어 시안 브리프와 비평만 한다.
  - 확인: 새로 만들거나 바꾼 Ghost 17개가 직접 대화에서 역할과 못 하는 일을 답했고, `pi.db` 메타데이터로 각 Ghost가 지정한 제공자·모델로 응답했다(MiniMax와 Luna는 Ghost에서 처음 사용). 패널 Work가 디자이너(Codex)와 기획(GLM)에 따로 위임 → 각 하위 결과를 패널이 검토 통과 → `artifact_contains` 검사로 `done`.
  - 운영 위험: GLM 대화 12개를 동시에 깨우자 `zai-coding`이 429를 돌려줬고 Pi 재시도로 모두 응답했다(대화마다 오류 엔트리 3건). GLM Ghost를 한꺼번에 많이 돌리면 응답이 늦어진다.
- 되돌릴 때는 `~/.local/share/ghost/backups/pre-roster-20261108/`의 `ghosts-before-v3.json`(확장 직전), `ghosts-before-v2.json`(디자이너·3D 아트 추가 직전), `ghosts-before.json`(첫 재구성 직전) 중 하나의 이름·페르소나·모델·상태·도구로 `ghost.update`를 보내고, 그 시점에 없던 Ghost는 `retired`로 바꾼다.

### Ghost 배경 제거 운영 반영 — 2026-11-08

- 소유자 결정: Ghost에는 배경이 없다. 소스 `79bd394`의 UI를 `releases/20261108-bun-79bd394`에 설치했다(꾸미기의 배경 줄·아바타 배경색 선택·초상 배경 제거, 저장된 `look.background`는 무시). Host는 `0a7ca7c`과 소스·바이트가 같아 그대로 복사했고 UI 85개 파일 해시가 빌드 원본과 일치한다. 운영 Ghost 4개의 `look.background`는 이미 모두 비어 있어 데이터 변경은 없다.
- 검사: UI 테스트 69개·타입 검사·빌드, 시각 회귀 28개 통과. 설치 사본을 백업 DB 사본 위 임시 루트·포트에서 실행해 health·UI 응답을 확인했다.
- 백업: `~/.local/share/ghost/backups/pre-no-background-20261108-79bd394/`, `ghost-backup/2`, `complete: true`, 두 DB `integrity_check` ok, artifacts·secrets·config 복사. 시각 `2026-11-07T15:22Z`.
- 유휴 확인 후 `current`를 원자적으로 교체하고 Host를 정상 재기동했다(PID 96122 → 3071). 실행 파일·준비 상태, Ghost 4·대화 9·맡긴 일 32, config·secrets 보존을 확인했다. 설치 앱에서 꾸미기를 열어 배경 줄이 없는 것을 확인하고 닫았다.
- 되돌릴 때는 `current`를 `releases/20261108-bun-0a7ca7c`로 교체하고 LaunchAgent를 정상 재시작한다.

### 채팅 다듬기·기억 직렬화·위임 표시 운영 반영 — 2026-11-08

- 소스 `0a7ca7c`의 Host·UI를 `releases/20261108-bun-0a7ca7c`에 설치했다. 계약·DB 스키마·셸은 그대로다. 컴파일 Host 바이트와 UI 85개 파일 해시가 빌드 원본과 일치한다. 설치 사본을 백업 DB 사본 위 임시 루트·포트에서(메모리 설정 없이) 실행해 실제 `primary` 대화가 새 렌더링으로 열리고 모델 칩 `glm-5.3`의 아랫부분이 잘리지 않는 것을 확인했다.
- 원인 조사(운영 DB 사본): 도구 결과 13건 중 실패 4건. `memory_search` 1건은 한 응답의 병렬 호출 두 개 중 두 번째가 Oxibrain 저장소 잠금에 걸린 것이고, `present_ui` 3건은 차트 `points`를 최상위에 둔 2건과 비교표 열에 행 제목을 넣은 1건이다. 기억 작업을 한 줄로 직렬화하고 각 자식 프로세스를 다음 실행 전에 회수(SIGTERM, 2초 뒤 SIGKILL, 4초 상한)하도록 고쳤고, `present_ui` 설명·오류에 형식 규칙을 넣었다. 운영 config 변경은 없다.
- 협업 점검: 운영에서 위임은 한 번도 일어나지 않았다(Work 32개 모두 루트). 작업 대화에는 `delegate`만 있고 `ghost_list`가 없어 유효한 `ghost_id`를 알 수 없었으므로, `delegate`를 가진 Ghost의 작업 지시에 활성 동료 목록을 넣었다. UI는 위임 이벤트 줄, 스레드 카드의 위임 Ghost, `위임 결과 대기`, Work 페이지 작업 대화의 실시간 표시를 추가했다. 작업 중 Ghost 간 메시지 채널은 아직 없다.
- 검사: Host 테스트 239개(+1 생략)·타입 검사, UI 테스트 69개·타입 검사·빌드, 시각 회귀 28개(대화 화면 4개 기준 갱신 후 재통과), 격리 Host·모의 제공자에서 스트리밍·우클릭 메뉴·꾸미기 무작위 저장·위임 표시 확인. 독립 검토(기억 직렬화: Claude, 위임 목록·종료 처리: Codex) 결과 P2 한 건(회수 대기 상한)을 반영했다.
- 백업: `~/.local/share/ghost/backups/pre-chat-polish-20261108-0a7ca7c/`, `ghost-backup/2`, `complete: true`, 두 DB `integrity_check` ok, artifacts·secrets·config 복사·비교. 시각 `2026-11-07T15:05Z` 전후.
- 유휴(바쁜 대화·진행 중 Work 0) 확인 후 `current`를 원자적으로 교체하고 Host를 정상 재기동했다(PID 67594 → 96122). 실행 파일·운영 DB·단일 리스너·준비 상태(`provider zai-coding is ready`), Ghost 4·대화 9·맡긴 일 32·프로젝트 0, config·secrets 보존을 확인했다. 설치 앱(external)이 새 UI로 다시 읽혔고, 접근성 클릭으로 `primary` 대화 → 프로필 → 꾸미기 대화상자(무작위 포함)를 열어 확인한 뒤 바꾸지 않고 닫았다.
- 되돌릴 때는 `current`를 `releases/20261107-bun-f4f05fb`로 교체하고 LaunchAgent를 정상 재시작한다. 저장 형식 변화는 없다.

### Ghost 바리에이션·새 앱 아이콘 운영 반영 — 2026-11-07

- 소스 `f4f05fb`의 Host·UI를 `releases/20261107-bun-f4f05fb`에 설치했다. 계약에 선택 필드 `Look.shape`(round·egg·squircle·sheet)와 `LookMark` 여섯 값(crown·bow·ears·horns·headphones·glasses)이 추가됐다. DB 스키마는 그대로다. 컴파일 Host 바이트와 UI 85개 파일 해시가 빌드 원본과 일치한다. 설치 사본을 백업 DB 사본 위 임시 루트·포트에서 실행해, 꾸미기에서 모양 `유령`·장식 `헤드폰`을 고르면 `look`에 저장되는 것을 확인했다.
- Mac 앱을 새 아이콘(원형 Ghost와 파란 작업 호)으로 다시 빌드해 교체했다. 임시 서명, `codesign --verify --strict` 통과, 번들 `icon.icns`가 저장소 원본과 일치하고 Finder 아이콘도 새 모양이다. 이전 앱은 백업의 `Ghost.app`에 있다.
- 검사: Host 테스트 235개(모습 저장·거부 1개 추가)·타입 검사, UI 테스트 68개·타입 검사·빌드, 시각 회귀 28개(기준 갱신 후 재통과), iOS `swift test` 37개·시뮬레이터 빌드·밝게/어둡게 캡처. 독립 Codex 검토 결과 지적 사항 없음.
- 백업: `~/.local/share/ghost/backups/pre-variations-20261107-f4f05fb/`, `ghost-backup/2`, `complete: true`, 두 DB `integrity_check` ok, artifacts·secrets·config 복사·비교, 이전 앱 사본 서명 유효.
- 유휴 상태에서 `current`를 원자적으로 교체하고 Host를 정상 재기동했다(PID 55950 → 67594). 실행 파일·운영 DB·단일 리스너·준비 상태, Ghost 4·대화 9·맡긴 일 32·프로젝트 0, config·secrets 보존을 확인했다. 설치 앱에서 `--desktop-probe` health 후 의미 클릭으로 Ghost 대화 → 프로필 → 꾸미기를 열어 모양 4종과 새 장식이 보이는 것을 확인하고 닫았다. 운영 Ghost의 모습은 바꾸지 않았다.
- 되돌릴 때는 `current`를 `releases/20261107-bun-327d81b`로 교체하고 LaunchAgent를 정상 재시작한다. 새 값을 저장한 Ghost가 있으면 이전 Host가 그 `look`을 거부할 수 있으므로, 되돌리기 전에 해당 Ghost의 모양·장식을 기존 값으로 바꾼다.

### UI/UX 보완·폴더 선택 셸 운영 반영 — 2026-11-07

- 소스 `7fa4f8f`(iPhone 앱 리디자인, 대화 옆 스레드 패널, 보조 글자 대비 AA, 표시 전역 Ghost 색 제거, 홈 설정 카드, 생각 수준, 폴더 선택, 시각 회귀 테스트)와 후속 `327d81b`(끝난 스레드의 빈 작업 대화를 `기록 없음`으로 표시)의 UI를 `releases/20261107-bun-327d81b`에 설치했다. Host·계약은 `a7ef16e` 이후 바뀌지 않아 같은 컴파일 Host를 복사했다(바이트 일치). UI 85개 파일 해시가 빌드 원본과 일치한다. `7fa4f8f` 사본은 백업 DB 사본을 쓰는 임시 루트·포트에서 먼저 실행해 홈 설정 카드를 확인했다.
- Mac 셸을 교체했다. 메인 창에만 `allow-pick-folder` 권한을 주고 `pick_folder`가 `NSOpenPanel`을 창 시트(`beginSheetModalForWindow`)로 띄운다. 독립 검토가 지적한 `runModal` 중첩 실행 루프(종료 시 멈춤 위험)를 비차단 시트로 바꿨다. 새 앱은 임시 서명, `codesign --verify --strict` 통과. 이전 앱은 백업 디렉터리의 `Ghost.app`에 있다.
- 검사: UI 테스트 68개·타입 검사·빌드, Playwright 시각 회귀 28개(연속 3회 통과), Rust fmt·clippy·테스트 7개, iOS `swift test` 37개·시뮬레이터 빌드·UI 테스트 10개(실 Host 4개 생략). 독립 검토(UI: Codex, 셸: Claude)의 P2 다섯 건을 고쳤다.
- 백업: `~/.local/share/ghost/backups/pre-ux-gaps-20261107-7fa4f8f/`, `ghost-backup/2`, `complete: true`, `2026-11-07T13:51:54Z`, 두 DB `integrity_check` ok, artifacts·secrets·config 복사·비교, 이전 `Ghost.app` 사본 서명 유효.
- 유휴 상태에서 `current`를 두 번 원자적으로 교체하고 Host를 정상 재기동했다(PID 2704 → 55004 → 55950). 실행 파일·운영 DB·단일 리스너·준비 상태, Ghost 4·대화 9·맡긴 일 32·프로젝트 0, config·secrets 보존을 확인했다. 설치 앱에서 `--desktop-probe` health 후 접근성 의미 클릭으로 Ghost 대화 열기, 스레드 카드 → 스레드 패널 열기·닫기, 새 프로젝트 → 폴더 선택 시트 표시 → Cancel → 입력 다시 활성화를 확인했다. 운영 프로젝트는 만들지 않았다.
- 되돌릴 때는 `current`를 `releases/20261107-bun-a7ef16e`로 교체하고 LaunchAgent를 정상 재시작한다. 셸까지 되돌리려면 앱을 종료하고 백업의 `Ghost.app`으로 바꾼다. 저장 형식 변화는 없다.

### 지속 대화·추론 표시·원형 Ghost 운영 반영 — 2026-11-07

- 소스 `a7ef16e`의 Host와 UI를 `releases/20261107-bun-a7ef16e`에 설치했다. 계약에 선택 필드 `Message.thinking`·`Live.thinking`·`Look.face`·`Look.mark`가 추가됐고 Host가 추론 블록(가려진 블록 제외)을 전달한다. DB 스키마는 바뀌지 않는다. 컴파일 Host와 UI 85개 파일의 해시가 빌드 원본과 일치한다.
- Host 테스트 233개(추론 투영 2개 추가), UI 테스트 68개, 두 타입 검사가 통과했다. 모의 추론 스트리밍 제공자를 붙인 별도 Host에서 생각 중 표시·접힘, 스레드 카드·목록, 플로팅 프로필, 보낸 뒤 최신 따라가기, 입력창 테두리 윗변, 원형 Ghost·꾸미기, 프로젝트 만들기를 확인했다. 독립 Codex 검토의 P2 두 건(스크롤바 끌기 중 강제 이동, 도구 묶음 사이 스레드 위치)을 고쳤다. 백업 DB 사본을 새 릴리스로 임시 포트에서 열어 Ghost 4·대화 9·맡긴 일 32와 기존 메시지 7개의 추론 표시를 확인했다.
- 백업: `~/.local/share/ghost/backups/pre-durable-chat-20261107-a7ef16e/`, `ghost-backup/2`, `complete: true`, `2026-11-07T12:48:45Z`, 두 DB `integrity_check` ok, artifacts·secrets·config·console 설정 복사·비교.
- 유휴 상태에서 `current`를 원자적으로 교체하고 Host(PID 85405)를 정상 재기동했다. 새 PID 2704의 실행 파일·운영 DB·단일 리스너·준비 상태, Ghost 4·대화 9·맡긴 일 32, config·secrets 보존을 확인했다. Mac 앱을 외부 모드로 다시 실행해 `--desktop-probe` health와 창 캡처로 원형 Ghost가 적용된 화면을 확인했다. 앱 아이콘(네이티브 셸)은 바꾸지 않았다.
- 되돌릴 때는 `current`를 `releases/20261107-bun-64dd7b4`로 교체하고 LaunchAgent를 정상 재시작한다. 이전 Host는 새 선택 필드를 무시하므로 저장 데이터와 호환된다.

### 사이드바 Ghost 하위 메뉴 정리 운영 반영 — 2026-11-07

- 소스 `64dd7b4`의 UI를 `releases/20261107-bun-64dd7b4`에 설치했다. Host는 `f7ea509` 이후 변경이 없어 같은 컴파일 파일을 복사했고 SHA-256이 같다. UI 85개 파일 해시가 빌드 원본과 일치하고, 설치 사본을 임시 루트에서 실행해 새 번들(`main-DyYNiOyc.js`)과 health를 확인했다.
- UI 테스트 66개·타입 검사·빌드를 통과했다. 별도 Host 루트에서 제목이 같은 대화 3개로 사이드바(하위 메뉴 없음)와 헤더 대화 전환(기본 대화 고정, 시작 시각 이름)을 데스크톱·모바일 메뉴에서 확인했다.
- 백업: `~/.local/share/ghost/backups/pre-sidebar-roster-20261107-64dd7b4/`, `ghost-backup/2`, `complete: true`, `2026-11-07T12:22:34Z`, 두 DB `integrity_check` ok, artifacts·secrets·config·console 설정 복사·비교.
- 유휴 상태에서 `current`를 원자적으로 교체하고 Host(PID 67086)를 정상 재기동했다. 새 PID 85405의 실행 파일·운영 DB·단일 리스너·준비 상태와 Ghost 4개·대화 9개·맡긴 일 32개, config·secrets 보존을 확인했다. Mac 앱을 외부 모드로 다시 실행해 `--desktop-probe` health와 창 캡처로 새 사이드바를 확인했다. 되돌릴 때는 `current`를 `releases/20261107-bun-f7ea509`로 교체하고 LaunchAgent를 정상 재시작한다.

### 앱 전체 리디자인 운영 반영 — 2026-11-07

- 소스 `f7ea509`의 UI를 새 릴리스 `releases/20261107-bun-f7ea509`에 설치했다. `95ac4bc` 이후 Host·계약·데스크톱 소스 변경이 없어 컴파일 Host는 이전 릴리스 파일을 복사했고 SHA-256이 같다. UI 85개 파일의 해시가 빌드 원본과 일치한다. 설치 사본을 임시 루트·포트에서 실행해 새 번들(`main-BGd13iw2.js`)과 health를 확인했다.
- UI 테스트 66개·타입 검사·빌드를 통과했다. 별도 Host 루트(모의 OpenAI 호환 제공자로 실제 Host가 만든 위임 트리·질문·결과 확인·실패 일, 스트리밍)에서 홈·확인할 일·맡긴 일·상세·대화·설정·프로젝트를 1440/390px, 밝게·어둡게 확인하고 숫자 키 답변으로 실제 결정이 처리되는 것을 봤다. 콘솔 오류는 없었다.
- 백업: `~/.local/share/ghost/backups/pre-ui-redesign-20261107-f7ea509/`, DB는 `ghost-backup/2`, `complete: true`, 시각 `2026-11-07T12:12:42Z`, 두 DB `integrity_check` ok. artifacts·secrets·config·console 설정을 권한 유지로 복사·비교했다. 이전 릴리스 `20261107-bun-95ac4bc`는 보관했다.
- 처리 중 대화·작업이 없을 때 `current`를 원자적으로 교체하고 LaunchAgent Host(PID 9125)를 `SIGTERM`으로 재기동했다. 새 Host PID 67086의 실행 파일이 새 릴리스이고 운영 DB·포트 62062 단일 리스너·준비 상태를 확인했다. Ghost 4개·대화 9개·맡긴 일 32개, config·secrets 바이트가 보존됐다.
- 외부 모드의 Mac 앱을 정상 종료 후 백그라운드로 다시 실행했다. `--desktop-probe`가 새 Host PID의 external 연결·health를 확인했고, 설치된 앱 창을 백그라운드 캡처해 운영 데이터 위의 새 화면(존재 표시가 있는 사이드바, 새 대화 헤더·작성기)을 확인했다. 앱 번들은 바꾸지 않았다.
- 데이터·인증 저장 형식 변경은 없다. 되돌릴 때는 `current`를 `releases/20261107-bun-95ac4bc`로 원자적으로 교체하고 LaunchAgent를 정상 재시작한다.

### 인증 링크 브라우저 열기 수정 운영 반영 — 2026-11-07

- 소스 `95ac4bc`의 Host/UI와 Mac 앱을 설치했다. 외부 `target=_blank` 이동은 기존 웹뷰 정책에 막혔다. 이동 허용 범위를 넓히지 않고 main·overlay에 HTTP(S) 전용 `open_external_url` 권한을 부여했다. 인증·키 발급·대화 링크가 이 명령으로 macOS 기본 브라우저를 연다.
- Rust 테스트 7개·fmt·clippy, UI 테스트 66개·타입 검사·빌드를 통과했다. 별도 Host 루트의 실제 Mac 앱에서 `Button asChild`와 새 링크 컴포넌트를 활성화해 Safari의 HTTP 요청을 관찰했다. main·overlay 모두 위험한 URI 5종을 거부하고 잘못된 주소에는 오류를 표시했다. 일반 브라우저는 링크 기본 동작을 유지했다. 독립 Claude 검토에 차단 사항이 없었다.
- 기존 로컬 배포 방식인 ad-hoc 서명으로 앱을 서명하고, 서명된 설치 대기 사본에서도 같은 Safari 열기를 확인했다. 설치 전후 `codesign --verify --strict`가 통과했다. Developer ID 서명·공증 배포는 아니다. Host·UI 설치 사본은 원본 바이트와 일치하며 임시 루트에서 컴파일 Host와 실제 번들도 실행했다.
- 백업: `~/.local/share/ghost/backups/pre-browser-open-20261107-95ac4bc/`, DB는 `db/backup.json`의 `ghost-backup/2`, `complete: true`, 시각 `2026-11-07T11:12:30.673Z`. artifacts·secrets·config·console 설정을 복사하고 이전 Mac 앱은 `Ghost.app`으로 보존했다. 이전 Host/UI 릴리스 `20261107-bun-f1e1a64`도 보존했다.
- 유휴 확인 후 외부 모드의 기존 Mac 앱을 정상 종료하고 설치 번들을 교체했다. `current`를 원자적으로 교체한 뒤 LaunchAgent Host만 정상 재기동했다. 새 Host PID 9125의 실행 파일·운영 DB 경로·포트 62062 단일 리스너·준비 상태를 확인했다. Ghost 4개·대화 9개·맡긴 일 32개의 기존 ID, 설정과 인증 파일 바이트가 보존됐다.
- 설치된 앱을 백그라운드로 다시 실행했고 `--desktop-probe`가 새 Host에 대한 external 연결·health를 확인했다. 창이 목록에 나왔다가 접근되지 않아 운영 네이티브 화면의 직접 클릭은 검증하지 못했으며 강제로 앞으로 가져오지 않았다. 운영 웹 UI에서는 모델 설정·Codex 설정의 공식 키 발급 링크와 새 번들을 확인했다. 운영 인증 저장·로그인은 하지 않았고 검증용 앱·Host·스크립트·상태 루트를 정리했다.
- DB·인증 저장 형식 변경은 없다. 되돌릴 때는 `current`를 이전 릴리스로 교체하고 LaunchAgent를 정상 재시작하며, 앱 종료 후 이 백업의 `Ghost.app`을 설치 경로로 돌린다. secrets나 DB를 덮어쓸 필요는 없다.

### OAuth·제공자 설정 운영 반영 — 2026-11-07

- 검증한 소스 `f1e1a64`(OAuth `d5e84cd` 포함)의 Host/UI를 새 릴리스로 설치했다. 컴파일 Host SHA-256 일치와 UI 전체 바이트 일치를 확인하고 설치 사본도 임시 루트·포트에서 실행했다. 기존 Mac 셸은 external 모드로 유지했다.
- 백업: `~/.local/share/ghost/backups/pre-provider-settings-20261107-f1e1a64/`, `ghost-backup/2`, `complete: true`, DB 무결성 확인. 백업 시각은 `2026-11-07T10:30:43.768Z`. artifacts·secrets·config·console 설정도 권한을 유지해 복사·비교했다. 이 루트에는 별도 skills 디렉터리가 없었다. 이전 릴리스 `20261107-bun-74cd0fb`는 보관했다.
- 유휴 상태에서 링크를 원자적으로 교체하고 LaunchAgent를 정상 재기동했다. 새 실행 파일, 운영 DB 경로와 포트 62062의 단일 리스너를 확인했다. runtime 준비 상태, Ghost 4개·대화 8개·맡긴 일 32개와 제공자·모델 설정, 인증 파일 바이트가 보존됐다.
- 설치된 앱의 `--desktop-probe`가 새 Host PID의 external 연결과 health를 확인했다. 기존 native 프로세스의 Ghost webview는 한 번 관찰했으나 이후 백그라운드 창 목록에 없어 네이티브 설정 클릭은 추가 검증하지 못했다. 강제로 앞으로 가져오지 않았다. 운영 Host의 실제 웹 UI에서 새 제공자 선택 화면을 열어 6개 선택지와 새 번들을 확인했다. 운영 인증 저장·로그인은 실행하지 않았다.
- DB 스키마는 변경하지 않았다. 다만 이 릴리스가 새로 저장하는 인증은 이전 릴리스와 형식이 다르다. 이번 검증은 인증 파일을 변경하지 않았으므로 이전 링크로 되돌릴 수 있다. 이후 인증을 저장한 제공자는 이전 실행 파일에서 읽지 못할 수 있으므로 secrets를 자동 복원하지 않는다.

### 대화형 UI 설치 — 2026-11-07

- 검증한 소스 `74cd0fb`의 Bun 컴파일 Host와 UI를 새 릴리스에 복사하고 SHA-256 일치를 확인했다. 기존 Mac 앱은 external 모드 그대로 새 Host의 UI를 사용한다. 앱 셸 교체나 서명·공증 배포는 하지 않았다.
- 전환 전 백업: `~/.local/share/ghost/backups/pre-intelligent-ui-20261107-74cd0fb/` (`ghost-backup/2`, `complete: true`). 이전 릴리스: `releases/20261107-bun-33cfe04`.
- 처리 중 대화가 없을 때 `current` 링크를 원자적으로 교체하고 LaunchAgent에 `SIGTERM`을 보내 정상 종료·재기동했다. 포트 62062의 단일 Host, 모델 제공자 준비 상태, 기존 Ghost 4개와 맡긴 일 32개 보존을 확인했다.
- 설치된 Mac 앱의 새 채팅 화면을 확인하고, 별도 브라우저 세션에서 운영 모델의 `present_ui` 생성, 사과 2·배 3 차트/데이터 전환, 선택지의 일반 메시지 전송, sandbox·CSP가 적용된 정적 HTML을 확인했다. 검증 대화는 합성 데이터로 표시했다.
- 이 릴리스는 데이터 스키마를 변경하지 않는다. 되돌릴 때는 `current`를 이전 릴리스로 원자적으로 교체하고 같은 LaunchAgent를 정상 재시작한다. DB 복원이나 운영 상태 루트 교체는 필요하지 않다.

### 되돌리기

전환 전 상태와 설정은 `~/.local/share/ghost/backups/pre-bun-20261107/`에 있다(`state/`, `state.sha256`, `config-ghost/`, 이전 실행 링크, plist, `ghost-run.sh.previous`, `tailscale-serve.txt`, `import-report.json`). 이전 상태 루트는 `~/Library/Application Support/Ghost.pre-bun-20261107`에 그대로 있다.

1. `launchctl bootout gui/$UID/com.a7.ghost`, Mac 앱 종료.
2. 새 루트를 다른 이름으로 옮기고 `Ghost.pre-bun-20261107`을 `Ghost`로 되돌린다.
3. `~/.local/bin/ghost`를 `previous-ghost-link.txt`의 경로로, infra `scripts/ghost-run.sh`를 `ghost-run.sh.previous`로 되돌린다.
4. `tailscale serve --bg --https=8443 http://127.0.0.1:8788`, `launchctl enable`/`bootstrap` `com.a7.ghost-gateway`.
5. `~/Applications/Ghost.previous-20261107.app`을 `Ghost.app`으로, `config-ghost/console.json`을 `~/.config/ghost/`로 되돌린 뒤 `com.a7.ghost`를 다시 띄운다.

전환 뒤에 생긴 대화·맡긴 일은 이전 Host로 옮겨지지 않는다.

원장 마이그레이션 2(개인정보 등급·로컬 제공자 제거) 직전 상태는 `~/.local/share/ghost/backups/pre-noprivacy-20261107/`(`ghost-backup/2`, 이전 `config.json`)에 있다. 마이그레이션은 되돌리지 않으므로 그 시점으로 돌아가려면 이 백업의 `ledger.db`·`pi.db`와 그 무렵 실행 파일을 함께 복원한다.

상태 루트:

```
ledger.db   pi.db   host.json (0600)   config.json (선택)
models.json   codex-models.json (자동 갱신 메타데이터 캐시)
artifacts/sha256/…   skills/…   secrets/<provider>.json (0600)   sandboxes/<ghost>/<work>/workspace
```

`config.json`은 `publicOrigin`, `uiDir`, `sandbox`(`local` 또는 `apple-container`), `apns`와 선택 통합 설정을 담는다. 기억은 Host 내장 기능이며 `memory` 설정 키나 외부 실행 파일을 사용하지 않는다. 외부 Oxibrain 설정이 남은 기존 루트는 백업 후 해당 키를 제거하고 새 릴리스를 설치한다. 환경 변수는 `GHOST_ROOT`, `GHOST_PORT`, `GHOST_HOST`, `GHOST_PUBLIC_ORIGIN`, `GHOST_UI_DIR`만 읽는다.


## 승인 대기와 반복 실행 (2026-11-10)

- 맡긴 일 `c54a2f86`의 반복 모델 턴만 소유자 API로 중단했다. 원래 승인 요청과 작업을 보존한 채 `waiting`으로 전환됐다.
- `main`의 `6cf135e`, `87b78e9`를 당시 운영판 `c572f91`에 적용해 `releases/20261110-bun-eeeeb02`를 만들었다. 승인 대기 작업의 다음 모델 호출을 막고, 결정 결과는 기존 제출 ID로 재개한다. 진전 없이 같은 결과가 이어진 도구 라운드는 8회에서 턴을 끝낸다. Ghost가 생성한 맡긴 일의 기본 기한은 90분이며 기존 기한 연장은 소유자 작업 수정에서 한다.
- 배포 후보 Host 테스트 621개 통과, 6개 건너뜀, 타입 검사 및 격리된 루트에서 health·인증 API·UI 확인. 백업 `backups/pre-20261110-bun-eeeeb02-1794307084578/`의 원장·Pi·금고 DB 무결성을 검증했다. 전환 후 PID 16242 → 57727, 단일 리스너, 모델 준비, 기존 데이터 ID와 대상 작업의 승인 대기를 확인했다.
- 설치된 Mac 앱의 external Host 프로브가 새 PID에 연결됐다. 브라우저에서 실제 작업 상세와 승인 대기를 확인했다. 현재 Mac 창의 접근성 상호작용은 확인할 수 없었다. 되돌릴 때는 유휴를 확인하고 `current`를 `releases/20261110-bun-c572f91`로 원자적으로 전환한 뒤 Host를 정상 재기동한다.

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
- 저장 후 **기본 모델** 또는 Ghost별 모델을 선택한다. 인증 상태 표시는 키/OAuth의 저장 여부이며 실제 모델 호출 성공을 뜻하지 않는다.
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
2. **설정 → 자동 활동**에서 Ghost, 예약/PR/메일 원본, 조건, 지시·완료 기준, 도구, 실행 환경, 시간·일일·동시 한도와 알림을 설정한다. PR 댓글·메일 회신은 금지/승인/허용 중 고른다. 이는 원본에 묶인 답글 정책이며 일반 브라우저·PC 명령을 격리하지 않는다.
3. PC를 쓰려면 **Ghost 설정 → PC 직접 실행**을 별도로 허용하고 맡긴 일/활동에서 PC와 절대 cwd를 고른다. cwd 밖 파일·네트워크·자격에도 OS 권한으로 접근할 수 있다. 기존 Ghost는 자동 허용되지 않는다. 컨테이너 선택은 드라이버가 없어도 PC로 대체하지 않으며, 셸 없이 격리 파일/API 작업만 가능하다.
4. 시험 실행 뒤 기록·보류 사유·오류·한도를 확인한다. 읽기 전용 시험은 운영 커서를 진행하거나 원본에 답글을 보내지 않는다. 일시 중지는 새 실행만 막고, 실행도 중지하는 선택과 **모두 중지**는 하위 맡긴 일과 프로세스까지 취소한다.
5. 계정 주소·자격 교체는 기존 실행 권한을 끊는다. 새 자격 입력 또는 저장 자격 제거를 명시하고 연결을 다시 확인한다. 이름만 바꾸면 커서와 자격은 보존한다. 결과가 불명확한 전송은 다시 누르지 말고 효과를 대사한다.

원장 마이그레이션 7은 운영 마이그레이션 6의 질문·수정 이력을 유지하고 PC 권한·Work 실행 범위·`connections`·`activities`·`activity_runs`를 추가한다. 스키마 6 Host로 링크만 되돌리면 원장을 거절한다. 스키마 6 백업과 이전 릴리스는 보존하며 데이터 복원은 별도 소유자 승인이 필요하다.


## 원장 스키마 5와 요청 재시도

동기 API 명령은 원장 변경·이벤트·성공 기록을 한 트랜잭션으로 저장한다. 비동기 명령은 I/O 전에 요청 ID·주체·명령 해시를 `pending`으로 보존하고, 기존 Pi 제출 ID나 효과 기록으로 재시도를 처리한다. 명령 본문과 자격은 요청 기록에 저장하지 않는다. 외부 결과가 불명확하면 소유자 확인을 요구하며, 확인했다는 사실만으로 API 성공 응답을 만들어 내지 않는다.

마이그레이션 5는 `requests.state`를 추가한다. 기존 성공 기록은 `done`이 되고, 미완료 요청은 30일 정리 대상에서 제외된다. 스키마 4 Host는 업그레이드된 원장을 거절한다. 배포 전 백업과 이전 릴리스를 보존하되, 업그레이드 뒤 이전 실행 파일로 링크만 되돌리지 않는다. 데이터·자격 복원은 별도 소유자 승인이 필요하다.

## 백업

`ghost backup <빈 디렉터리>`는 두 DB 모두에 SQLite writer 잠금을 확보한 뒤 `VACUUM INTO`로 복사한다. 두 사본이 끝나면 잠금을 풀고 무결성·해시를 검증한 뒤 `ghost-backup/2` manifest를 마지막에 쓴다. Host를 재시작하지 않지만 복사 중 쓰기와 이를 기다리는 API는 지연될 수 있다. 복사가 Host의 5초 busy timeout을 넘으면 쓰기가 `SQLITE_BUSY`로 실패할 수도 있으므로 배포 백업은 유휴 상태에서 수행한다. 잠금을 확보하지 못하거나 복사가 실패하면 완료 manifest를 만들지 않는다.

`ghost backup`은 금고가 있으면 `vault/vault.db`의 일관된 사본·무결성·해시와 `vault/key`(0600)도 manifest에 담는다. 금고는 원장과 공유 트랜잭션을 쓰지 않는다. `artifacts/`, `skills/`, `secrets/` 전체, `config.json`과 앱 console 설정은 권한 유지로 별도 보관한다. 브라우저 로그인 상태는 이 DB 백업에 포함되지 않는 소모성 상태다. `lock.db`는 복구 입력이 아니며 같은 루트의 두 번째 Host·`doctor`·`import`는 거절된다. 운영 점검은 Owner API를 쓴다.

## 개발 Host

개발과 검증은 항상 임시 상태 루트와 별도 포트를 쓴다.

```sh
GHOST_ROOT=$(mktemp -d) GHOST_PORT=0 bun apps/ghost-host/src/main.ts serve
```

종료할 때 띄운 Host, UI 개발 서버, 앱을 함께 닫는다.

## 이전 Host에서 옮기기

Bun Host는 이전 Rust Host의 상태 루트를 읽지 않는다. 옮길 때는 다음 순서를 따른다. 실제 운영 전환은 소유자 승인 후 별도로 진행한다.

1. 이전 Host(`com.a7.ghost`)에 실행 중인 업무가 없는지 확인하고 멈춘다.
2. 이전 상태 루트 전체를 보관 위치로 복사한다.
3. 새 상태 루트를 만들고 `ghost import --from <이전 루트> --root <새 루트> --artifacts ~/.local/state/ghost/w/e --artifacts ~/.local/state/ghost/w/o --artifacts ~/.local/state/ghost/w/p --artifacts ~/.local/state/ghost/w/r`를 실행한다. `--artifacts`는 이전 작업자 저널의 산출물 위치다. 이전 루트와 저널은 읽기만 한다. 출력의 `skipped`가 옮기지 않은 항목과 이유다. 가져온 맡긴 일은 이미 보고된 기록으로 들어가 다시 알리지 않는다.
4. 새 루트로 `ghost serve`를 띄우고 Ghost·대화·맡긴 일이 보이는지 확인한다.
5. iPhone은 다시 페어링한다(이전 기기 토큰은 옮기지 않는다).
6. LaunchAgent를 새 실행 파일과 새 루트로 바꾼다. 되돌릴 때는 이전 실행 파일과 이전 루트로 LaunchAgent를 복구한다.
