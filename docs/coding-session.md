# 코딩 세션 (Ghost 내장 코딩 에이전트)

코딩 세션은 Ghost Host 안에서 Pi SDK로 실행된다. 소유자는 코딩 작업대에서, Ghost는 도구로 같은 세션을 다룬다. herdr 연동은 2026-11-24에, 작업대의 CLI 에이전트 시작 양식은 2026-11-25에 제거했다. 터미널은 소유자가 직접 열고 Host 재시작 뒤 같은 셸에 다시 붙는다. `code_run`은 내장 세션(`ghost`)만 쓴다.

## 구조

| 구성 | 책임 |
| --- | --- |
| `CodingSessions` (`apps/ghost-host/src/coding/`) | Pi `AgentSession` 생성·복원·프롬프트·중단, 이벤트를 `CodingItem`으로 정규화, 대화상자 대기, 도구 경계, 작업 폴더 관리 |
| 원장 `coding_sessions` | 세션 메타(`CodingSession`), 소유 맡긴 일, 마지막 보고한 턴. 정본 기록은 Pi 세션 파일 `<root>/coding-sessions/<id>/session.jsonl` |
| API `/api/coding/sessions…` | 앱의 유일한 접점. 이벤트는 SSE |
| Ghost 도구 | `code_run`으로 내장 세션을 시작하거나 이어가고, `code_agents`로 조회한다. 완료 보고는 맡긴 일의 원래 대화로 결정적 id로 돌아온다 |
| 앱 | [작업대](coding-workbench.md)의 세션 화면: 기록·도구 카드(diff)·이미지 첨부·대화상자·목업 선택·변경 보기 |

## 불변식

1. **세션은 맡긴 일이 아니다.** 소유자가 직접 연 세션은 Ghost 없이 완결된다. Ghost가 연 세션은 맡긴 일에 묶이며 기존 `complete` → 검사 → 검토 → 수용 순서를 그대로 거친다. 에이전트의 말은 주장이고 git에서 읽은 변경은 관측이다.
2. **시작은 효과, 관찰은 읽기, 완료 보고는 대화 깨움.** `code_run`은 프롬프트가 접수되면 반환한다. 턴 하나를 기다리는 도구 호출은 없다.
3. **쓰기 격리.** 소유자가 폴더 없이 연 세션은 `~/Ghost/sandbox-<id>`(빈 폴더, `sandboxRoot`로 바꿀 수 있다)에서 일하며 worktree가 없다.  소유자가 폴더를 지정해 새로 시작하면 그 폴더는 시작 위치일 뿐이다. Pi 기본 파일 도구와 셸은 Mac 계정이 접근 가능한 다른 경로도 승인 없이 사용한다. 프로젝트의 첫 작업 폴더가 기본값이며 문서 금고는 별개다. Ghost의 `code_run`은 별도 worktree에서 일한다. 기존 세션·빈 샌드박스·격리 worktree의 파일 도구는 cwd 밖 경로를 거절한다. `bash`는 macOS seatbelt(`sandbox/seatbelt.ts`)로 쓰기를 cwd·임시 디렉터리·패키지 캐시에 가두고 네트워크는 연다. 그 밖의 실행은 `approval` 대화상자로 소유자가 건별로 허용한다. worktree·브랜치는 세션을 닫거나 취소해도 지우지 않는다.
4. **재시작은 턴을 재실행하지 않는다.** Pi는 턴 중간을 저널하지 않는다. Host가 `working`인 세션을 두고 내려가면 재시작 뒤 그 세션은 `failed`(알림: "Host가 다시 시작되어 턴이 중단되었습니다")이고, 소유자나 Ghost가 새 프롬프트로 이어간다. Ghost 보고는 "불확실"로 간다. 중단된 턴의 프롬프트를 자동 재전송하지 않는다.
5. **Host 업데이트는 `working`·`waiting` 세션을 busy로 센다.** 기존 업데이트의 idle 대기를 따른다. 소유자는 세션을 중단해 업데이트를 풀 수 있다.
6. **자격과 모델은 Ghost의 것이다.** Pi는 `~/.pi`를 읽지 않는다. 자격은 Ghost의 `secrets/`(pi-ai `CredentialStore`), 설정은 메모리 안, 세션 파일은 상태 루트 아래다.
7. **내장 세션의 모델 호출은 Ghost 대화와 같은 제공자 경로를 쓴다.** 소유자가 고른 모델 선택이 앱 설정과 어긋나지 않는다.
8. **도구 출력은 신뢰하지 않는 자료다.** 모델 맥락으로 복제하는 것은 Pi가 하며, Ghost 대화에 넣는 보고는 제한된 크기로 줄인다.

기본 파일·셸 도구는 Pi의 `read`, `bash`, `edit`, `write`이며 격리 세션에서만 Ghost의 격리 구현을 쓴다. 브라우징에는 Host의 `browser_*`, 네이티브 앱에는 `desktop_*`(Mac에서는 Geist)를 함께 제공한다. 소유자 세션과 Ghost가 연 세션 모두 별도 패키지가 필요 없다. 세션 허용 목록이나 Ghost·맡긴 일·프로젝트의 권한을 넓히지는 않는다. 코딩 턴이 끝난 뒤까지 승인이 필요한 작업은 Ghost 대화의 승인 경로로 진행한다. `ls`, `find`, `grep`은 필요할 때 허용 목록에서 고를 수 있다.

## 프로젝트 입력

직접 연 세션에는 Ghost의 코딩·디자인·문체·맥락 지침이나 자체 하위 에이전트 도구를 추가하지 않는다. 이전 세션의 하위 에이전트 기록은 계속 표시한다.

기본 도구 목록은 `GET /api/pi/settings`의 `tools`에서, 명령 후보는 `GET /api/pi/commands` 또는 `GET /api/pi/sessions/:id/commands`에서 받는다. 활성 세션은 Pi에 실제 등록된 호출명·템플릿·스킬을 사용한다. 시작 전이나 설정 변경 뒤에는 승인한 패키지의 저장된 목록만 사용하므로 처음 실행할 확장의 명령은 로드 후 나타난다. 조회로 확장을 실행하지 않는다. 프로젝트의 임의 확장·템플릿·스킬은 자동 실행하거나 불러오지 않는다.

## 소유자에게 묻기 (지능형 UI)

Pi 확장 UI 컨텍스트(`ctx.ui.select/confirm/input`)와 확장이 등록하는 도구를 `CodingDialog`로 받는다. 세션은 대화상자가 열려 있는 동안 `waiting`이고 소유자의 답이 오면 턴을 잇는다.

- `ask_owner_choices`(확장 도구): `{title, message?, options:[{id,label,description?,image?,html?}], allowText?}`. 목업 선택에 쓴다. `image`는 cwd 안의 이미지 경로, `html`은 cwd 안의 HTML 파일(스크립트·네트워크 없는 샌드박스 iframe 미리보기).
- `ctx.ui.confirm/select/input`은 각각 `confirm/select/input`으로 간다.
- 이미지를 주고받는다: 소유자가 붙인 이미지는 프롬프트의 `images`로 Pi에 가고(`ImageContent`), 에이전트가 만든 이미지(스크린샷·생성물)는 `tool` 항목의 `images`로 보이며 `GET …/file`로 서빙한다. 파일 서빙은 cwd와 세션 artifacts 밖을 거절한다.
- Ghost는 대화상자에 답하지 않는다. 대화상자는 소유자의 것이다(기존 규칙: 모델 도구에 다이얼로그 응답을 노출하지 않는다). 대화상자가 열린 세션을 Ghost 보고는 "소유자 응답 대기"로 알린다.

## Ghost 도구

- `code_agents {session?}`: 내장 세션의 상태·작업 폴더·브랜치와 보기 권한이 있는 맡긴 일을 표시한다. 세션을 지정하면 최근 기록, 에이전트의 주장, Host가 읽은 변경을 제한된 크기로 반환한다.
- `code_run {repo | session, task, agent?, branch?}`: `agent`는 생략하거나 `ghost`만 쓴다. `repo`는 새 worktree와 브랜치에 세션을 열고, `session`은 맡긴 일에 연결된 세션을 이어간다. 작업 중이면 방향을 바꾸고, 대기 중인 소유자 대화상자가 없고 턴이 끝났다면 새 턴을 시작한다.
- 한 시도에서 지시는 최대 네 번이고, 세션 하나에 열린 턴은 하나다. 맡긴 일의 예산과 권한은 [coding-execution.md](coding-execution.md)를 따른다.
- 완료 보고는 `session:<id>:turn:<n>` 결정적 id로 원래 대화에 한 번 들어간다. 소유자가 직접 연 세션은 보고하지 않는다.

## 수용 기준

- 소유자가 앱에서 세션을 열고 프롬프트를 보내면 기록이 스트리밍되고, 도구 카드에 diff가 보이며, 이미지를 붙여 보낼 수 있다.
- 에이전트가 `ask_owner_choices`로 목업 두 개를 보여주면 앱에 이미지 격자나 HTML 미리보기가 뜨고, 소유자의 선택이 같은 턴을 이어간다.
- 직접 연 세션에서 `/`로 명령을 찾고 `/model`로 모델 선택을 연다.
- 폴더를 직접 지정한 새 세션은 cwd 밖 파일과 셸 쓰기가 가능하다. 격리 세션은 cwd 밖 쓰기(파일 도구·bash)가 거절되고, 승인 대화상자의 허용 한 번이 그 호출만 연다.
- Ghost가 `code_run`으로 세션을 열고, 턴이 끝나면 맡긴 일 대화가 한 번 깨어나며, Ghost는 변경 관측(diff)과 직접 실행한 검사를 확인한 뒤 기존 검증 경로로 결과를 낸다.
- Host 재시작 뒤 `working`이던 세션은 `failed`와 알림이 남고 재전송되지 않으며, 새 프롬프트가 같은 Pi 세션 기록 위에서 이어진다.
