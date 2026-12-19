# 프로젝트 설계

프로젝트(`Scope`)는 경로·문서 금고·자료·한도와 그 맥락에서 진행한 일을 묶는다. 대화와 맡긴 일, 결정, 목표, 자동 활동이 같은 프로젝트를 가리킬 수 있다. 프로젝트를 만들거나 경로를 등록하는 것만으로 PC 접근이나 외부 실행을 허용하지 않는다. 프로젝트 없는 대화와 일도 유효하다.

## 대화와 코딩

앱을 여는 것과 프로젝트를 여는 것은 다르다. 앱의 첫 화면은 [Ghost와의 직접 대화](concept.md)다. 현재 프로젝트 이름으로 들어가면 기본 「대화」 자리에 [내장 코딩 작업대](coding-workbench.md)가 열린다. 직접 지시한 코딩 세션과 Ghost에게 맡긴 일은 시작 경로와 기록이 다르다.

| 사용자가 연 것 | 식별과 복귀 |
| --- | --- |
| 프로젝트에 묶인 Ghost 대화 | `Conversation.id`와 고정된 `scopeId`. 대화 기록이나 프로젝트에서 같은 ID를 열면 같은 메시지를 읽는다. 이전 실행자의 대화는 보관 기록이다. |
| 직접 시작한 코딩 | [CodingSession](coding-session.md). 탭·패널은 작업 중인 세션을 보여주는 방식이고, 패널 분할은 권한이나 위임을 만들지 않는다. 프로젝트 밖에서는 프로젝트 목록의 「프로젝트 없이 코딩」으로 연다. |
| 맡긴 코딩 | [CodingRun](coding-execution.md)이 실행 턴과 보고를 해당 Work 시도에 묶는다. 실행 중단과 새 보고도 그 일을 기준으로 판정한다. |

[App.tsx](../apps/ghost-ui/src/App.tsx)의 `codingByDefault`와 [ScopesView](../apps/ghost-ui/src/features/ScopesView.tsx)를 함께 보면 일반 진입, 대화 ID가 있는 주소, 분리 창의 차이를 알 수 있다. 저장된 ID와 이전 주소가 가리키는 기록을 보존하는 것과 탭·메뉴의 현재 모양을 유지하는 것은 별개다.

## 맡긴 일

[프로젝트의 맡긴 일](../apps/ghost-ui/src/components/projects/ProjectWork.tsx)은 답변 대기·진행 중·작업 기록을 구분한다. 여기서 「일 맡기기」를 열면 이 프로젝트로 시작한다. Ghost가 코딩을 맡겼다면 해당 일의 상세에서 실행 기록과 변경을 확인한다. 같은 일을 다른 화면에서 보더라도 승인과 결과는 원래 Work에 연결된다.

## 현재 화면과 호환 경로

- 프로젝트를 만들거나 아이콘 없는 기존 프로젝트에서 처음 대화할 때 [아이콘 생성기](../apps/ghost-host/src/core/project-art.ts)가 기본 모델에 **프로젝트 이름만** 보낸다. 설정된 제공자의 모델 호출 비용이 발생할 수 있다. 대화문·경로·문서 내용은 아이콘 요청에 포함하지 않는다. 모델이 그린 사물의 면을 [A7 재질](../apps/ghost-ui/src/ui/ProjectIcon.tsx)로 표시한다. 생성 중이거나 그림이 없으면 폴더로 표시하고 대화를 기다리게 하지 않는다.
- [프로젝트 이름 메뉴](../apps/ghost-ui/src/components/projects/ProjectTitle.tsx)는 대화·맡긴 일·프로젝트 설정과 폴더 선택을 제공한다. [프로젝트 설정](../apps/ghost-ui/src/features/ProjectSettings.tsx)에서 상태, 폴더, 문서 금고와 자료를 관리한다. 자동 활동·승인 규칙·작업량 한도·성과와 비용·변경 기록은 설정 안에서 연다.
- 이전 `?view=decisions`는 맡긴 일로, `triggers|rules|limits|metrics|history`는 관련 설정으로 이어진다. 문서 탭은 사라졌지만 `?view=documents`와 편집기는 남아 있다. [문서 보존 경계](pdc-adoption.md)는 탭과 무관하다.
- 목표는 별도 `#/goals`에서 프로젝트별로 본다. 전체와 프로젝트별 목표의 차이는 [목표와 이정표](architecture.md#team-goals)에 있다.

[이전 설계](https://github.com/a7garden/ghost/blob/905d608472d021991685f9139276d73381a1aae5/docs/project-design.md)의 고정 폭, 다섯 목적지와 설치형 Ghost 선택은 현재의 수용 조건이 아니다.
