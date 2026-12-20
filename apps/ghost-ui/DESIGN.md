# Ghost UI: current behavior and decision history

[Product](../../docs/concept.md) · [Visual baseline and asset sources](../../design.md) · [Run the UI](README.md)

## Current entry points

- [App.tsx](src/App.tsx) reads the URL hash. `#/` opens the live Ghost conversation. `#/conversations` lists conversations, including archived records. Names like `home`, `team` and `ghosts` survive in compatibility routes, settings keys and screenshots; they no longer imply a dashboard, a team or a picker.
- [GhostChat](src/features/GhostChat.tsx) links an unconfigured first conversation to provider setup or default model selection. Otherwise the composer starts in chat mode. A new conversation does not inherit another conversation’s requests, even in the same project. [Thread membership](src/features/conversationThreads.ts) follows each Work to its root and that root’s original direct conversation.
- 대화 always returns to the one ongoing personal conversation, including after visiting an older transcript. 모아보기 puts projects, Work, goals and mail above [searchable history](src/features/Conversations.tsx). On desktop 전체 대화 기록 opens the same history, without a second conversation list in the sidebar. The owner can rename a project conversation; Ghost never uses a private message as its title.
- [Inbox](src/features/Inbox.tsx) keeps a stable selection, separate from news, with a named index when multiple requests or deferred items exist. Opening evidence never approves anything. [Unsent answers and revisions](src/features/decisionDrafts.ts) follow the decision until resolution, not its position in the queue. Never carry over a secure form, handoff input or approval state.
- [Work](src/features/WorkViews.tsx) filters by status and searches titles, instructions, result summaries, file names and projects. The default list folds results older than two weeks. [WorkReport](src/features/WorkReport.tsx) shows the same evidence in threads and detail pages. Both the work page and Inbox link to the original chat when available.
- [Composer drafts](src/features/composerDrafts.ts), decision drafts and search terms live only in window memory. They do not survive reload. File objects are not cached. Back restores the selected row and scroll position; history carries a lookup key, never the search terms. The dated sections below describe previous designs.
- [Projects](../../docs/project-design.md) can open a coding session or an existing project conversation. The same Ghost can have many conversations. A child Work has its own session, not a new identity.
- The host contract (`@ghost/contract`) is the only API reference; the UI owns no second vocabulary for entities, commands or events.
- The live UI reports Host state. The [test fixture](README.md#예제-데이터로-실행) pairs an isolated Host with scripted model responses; its example reports are not execution evidence for a real task.
- The app icon is the round Ghost (approved face) with the blue working arc on a light tile; sources live in `apps/ghost-desktop/src-tauri/brand-source/`. The in-app built-in Ghost portrait uses the same face; see Ghost portraits below.

## App-owned UI

The React application owns its controls, compositions and theme in `src/ui`.
Accessible primitives use Radix directly. Tailwind utilities consume the app's
own light/dark theme; source Markdown editing lives in `src/editor`.
The [Mac shell](../ghost-desktop/README.md) manages native windows. It connects to the Host; launchd supervises the production Host.

[AppFrame](src/components/AppFrame.tsx) and [WorkspaceSidebar](src/components/WorkspaceSidebar.tsx) share a full-height desktop canvas. When expanded, the inset sidebar card holds window controls, navigation, the current context and tools; there is no separate title row above the page. Collapsing it keeps the tools accessible across the top. The compact navigation has 대화, 모아보기 and 활동. Inside 활동 the request row replaces the dock badge. It counts requests, not tasks, and distinguishes requests linked to work from the rest. Automation separates 대화 예약 (once or recurring) from 자동 활동. The activity badge counts current owner requests, not blocked runs. On desktop the project list, pending count and settings are in the sidebar. Command search also reaches destinations outside the sidebar.

Theme follows the `.dark` class on `<html>`.

The [design system](../../design.md) describes today's implementation. Existing components and captures are not requirements to preserve an exact layout. The earlier Docket and home dashboard designs are historical.

## Visual language

Ghost uses the [A7 1.0.0-rc.1 web bridge](src/ui/a7-bridge.css) in
[styles.css](src/ui/styles.css), not the private package archive. Regenerate
with `a7-migrate/scripts/bridge.mjs` and review the token diff. The three HTML
roots own `data-a7-scope` so portals share the theme. Keep the browser rem
and use A7 body text on body, not as the unit for responsive layouts.
[Button](src/ui/button.tsx) and [Input](src/ui/input.tsx) use the bridge;
Radix still owns selection and popup focus. Ghost owns draft recovery,
approval actions and the distinction between running and waiting.
[SettingsDialog](src/pets/SettingsDialog.tsx) keeps the current page mounted under a modal. Its URL remains shareable; sections replace the settings address rather than filling the back stack. The title and close action stay fixed. A 190px directory and separate detail scroller share at most 740px; at 660px and below only one pane is visible. Escape clears search first, then returns to its tab, then closes the modal.
[ObjectIcon](src/ui/ObjectIcon.tsx) renders selected A7 1.0.0-rc.1 object exports in [public/a7](public/a7). Export the corresponding Icon with variant="object" at 64px as standalone SVG with an SVG namespace, so gradient IDs remain local. Use 20px in navigation, 24px on the dock and 56px in page empty states. Commands and status marks keep their monochrome symbols.
[ProjectIcon](src/ui/ProjectIcon.tsx) renders the model’s bounded 64×64 paths with instance-local A7 material gradients and a contact shadow. Use the folder while absent. Never mount generated SVG markup.
Only projects offer 새 대화. Suggested drafts focus the
composer without sending. In the inbox, the original conversation link
precedes the evidence and is separate from decisions.
Use [SearchField](src/ui/search-field.tsx)
for activity, history and settings. Keep query and visit restoration in the caller.
[WorkStatusPicker](src/features/WorkViews.tsx) shows counts within the search
and replaces the row with a dialog at 53rem of available board width.
Use [EmptyState](src/ui/empty-state.tsx) with `page` for an empty list, not
for loading or errors. History keeps the ordinary chat link and offers a
separate project link only when the scope still exists. The empty personal
chat can surface pending requests and unread news from the last seven days;
never place these shortcuts inside project chat or over a draft.

See the [Ghost design system](../../design.md#tokens) for the implemented palette,
type stack, depth and curvature. Working, waiting, failed and accepted retain
distinct shapes, readable ink and a tint. Shortcut keys use a hairline and 11px mono.

The type and contrast values are defined in [theme.css](src/ui/theme.css). Ink4 is decorative. Check text contrast on the rendered surfaces, especially where transparency changes the background.
A blank installation opens the conversation with a model configuration warning and a 모델 설정 action.

Component styles live in the `components` cascade layer (`src/ui/compositions.css`,
`src/app.css`, `src/components/agent/agent.css`) so Tailwind utilities passed through
`className` win. `src/main.tsx` imports global CSS first; that import declares the layer
order component stylesheets join.

Data entry never stacks labelled fields in a modal (owner decision 2026-11-25). Shape the input
as the thing it makes: a record that reads as a sentence is written as that sentence, with blanks
completed in reading order where the result will live, and edited in place afterwards. Where a
Ghost can structure free words, saying it to the Ghost is an equal way in, and its proposal comes
back in the same shape. Dialogs remain for confirmations that name an irreversible consequence.

## Historical screen decisions

**The rest of this file records earlier iterations, not a list of current requirements.** The [single-Ghost cutover](../../docs/architecture.md#single-ghost-cutover) retired the dashboard, installed Ghosts, assignee choices and main-Ghost decision delegation. The old phone dock, project tabs, settings paths and nonpersistent terminal descriptions below also predate their replacements. For current entry points see above, [project navigation](../../docs/project-design.md) and [terminal recovery](../../docs/architecture.md#restart).

Shapes chosen per record (2026-11-26):

- **목표**: one statement (see Goals).
- **맡긴 일**: a brief addressed to a Ghost at the head of the Work list (in a project, 「일 맡기기」 is directly above its 맡긴 일 list, with the project fixed and the receiver prefilled): recipient → title and instruction → 완료 기준 → 기한 and project, with attachments and run options folded below. The detail edits title, instruction, criteria and deadline where they are read.
- **자동 활동**: a 계기 → 할 일 → 한도 rail, the same shape for drafts, saved rules and the main Ghost's proposals. Tools collapse to one selected-tools line that unfolds into a searchable checklist; folder choice unfolds in place. Telling the main may switch a read-only activity on at once and otherwise returns it for approval.
- **반복 작업**: a timeline from a start point, with a dashed cadence only when it repeats.
- **연결·메일·제공자**: the service, address or provider row is the form; authentication opens as a branch of that row and its result lands on the account. A saved credential is distinguished from a tested one. Asking the main Ghost to set it up is a branch of the same row.
- **금고**: drafts use the item's own card frame, and stored secrets are never read back into inputs. CSV import previews non-secret row identities in place before confirmation, and the Host reports what it imported, skipped or rejected.
- **기기**: per-Ghost alerts unfold as a searchable roster on the device row; a paired device is renamed on its row.
- **메일**: new mail is a letter in the reading pane; replies and forwards continue under the original. 메일함 이동 is a row of destinations under the message actions.
- **프로젝트 문서**: title and body are edited on the same page, with the index beside it on wide screens and the page taking the list's place on phones.

## Screen structure — 2026-11-27

Bespoke redraw of the landing screens around what the owner does: settle what waits, watch what moves, hand off.

- **One row grammar** for decisions, Work, notices and documents: state glyph or face, title over a meta line (Ghost · project · state), a right-aligned time or value. Select the whole row with a quiet fill and stronger title, never a leading stripe. Keep the keyboard focus outline separate. Independent sections sit on rounded widget surfaces with space between; repeated rows share their section.
- **대화** (`#/`) opens the conversation directly. The sidebar only shows 확인 요청 for current requests or while viewing the inbox.
- **확인 요청** (`#/inbox`) shows one actionable decision with its evidence and actions at every width. Previous/next, arrow keys and a horizontal swipe turn the card without acting on it; resolving advances to another pending card. `?decision=` preserves the exact target, even when it is gone, and flipping replaces that entry so Back returns to the entry screen. 나중에 is local only; deferred decisions, 메인에게 맡김, 소식 and 처리한 결정 remain below. Ordinary conversation questions can be closed without an answer; Work questions, approvals and structured requests cannot. Completed Works have a green card in 소식 and never enter the decision deck. Permission and bulk recommendation eligibility are unchanged.
- **활동** (`#/work`) links to pending requests, news, automation and metrics. Its ledger groups work by 내 응답 대기, 진행 중, 대기 중, 끝난 일 (14 days, 더 보기). Ghost filter is inline text; `?ghost=` still works. Detail leads with the verdict, summary and files for a finished Work and with progress and waiting decisions for a live one; the instruction follows as a quiet block. The right rail (위임, 실행 환경, 실행 기록) renders only with content.
- **프로젝트** opens the project or its next delegated Work from the directory. Direct coding agents start and resume in the default conversation. There is no project tab row. The centered project title opens 대화, 맡긴 일 and 프로젝트 설정 above the folder controls (a sheet on phones). It names the current section outside 대화. Returning to 대화 from this menu resumes the last open conversation in that project visit. It separates the focused new agent’s working folder from the project’s registered folders; both can use the folder browser without leaving the overlay. The same overlay keeps 이름 바꾸기, and the project settings page remains an alternate entry for editing registered folders. The launch composer does not repeat the picker: it shows the selected folder and keeps the terminal beside attachments. An open session puts its name and tools on the same reading column as the transcript and composer, without a separate filled strip. The status and branch sit below its name. On touch, the panel menu for a single coding pane stays beside its composer controls or its open session tools; split panes keep their own label and menu. Each Ghost's delegated run stays with its Work; the project's 맡긴 일 does not repeat direct coding sessions. Ghost conversation history and tools stay with the conversation workspace, not on the Work or settings pages. Project goals remain in the global 목표 view. Right-click a panel (touch: 더 보기), or use `⌘⌥\` / `⌘⌥⇧\` (non-Mac: `Ctrl+Alt+\` / `Ctrl+Alt+Shift+\`) to open an empty coding pane to the right or below. On narrow screens only the focused pane is visible, and the menu can switch panes without changing the layout. 문서 keeps its index beside the open document on wide screens and uses a separate detail on phones.
- Counts live on the sidebar and activity island, with a pending count on the Home review widget and a position on the decision pager.

## Screen structure, round 2 — 2026-11-27

- **Conversation**: the owner’s turn, the Ghost’s reply and the work it started share a reading column. Ghost and project conversations use the same right-aligned owner bubble, open 16px reply text, and docked composer with a round send action. Thinking and tool groups read on the canvas; an open thought gets a fine inset rule, not a filled panel. A Work thread or response that needs an action keeps its own surface. Copy sits beside each reply when there is a desktop gutter; on touch it lives in the message menu with quote and reuse. The composer opens one add menu above the draft. Pending decisions use the same answer panel as coding sessions, outside the transcript scroll and aligned above the composer. The title and answer actions frame the scrolling evidence; several pending decisions share one panel with previous/next controls. On phones, Ghost decisions open from a single question row. Resizing or folding must not discard a draft. Tools, delegated threads and outcomes stay in recorded order; a host wake repeated by the next reply is not drawn. A chart, comparison, choice, form or static HTML preview is grouped under its response title; input layouts follow the width of that response, including in a narrow pane.
- **First turn**: fill an empty Ghost or coding conversation with one identity, a short invitation and two editable draft examples on the composer’s reading column. Keep the coding folder visible before send. An example focuses the input without sending or replacing any draft. The examples stay in place but cannot replace a draft; hide the introduction when the phone keyboard needs the room. Once there is conversation history, let the transcript take over.
- **대화 tab / 작업실** (phone): waiting Ghosts come first. A waiting row leads with the question or blocked Work, with the Ghost’s name beneath; other rows lead with the Ghost. Projects follow with their receiving Ghost and a live Work count only when nonzero. Back restores the roster’s scroll and focus.
- **Settings frame**: a searchable directory sits beside the open page on wide screens; phones get a grouped list with hairlines instead of cards. One row opens each family: 자동화 (activities, schedules, duty hours), 승인 (automatic approvals, rules), 모델 (defaults/providers, combos) and 일반 (appearance, reply language, voice, Mac avatar). Text links inside the page switch between related settings without duplicating entries in the directory. Search includes the nested pages and advanced settings and never changes selection while typing. Connection diagnostics are available from search or a connection error. Reports live under 활동, not the settings directory.
- **Ghost settings**: from 64rem the roster stays beside the selected Ghost; below that the roster and detail are separate destinations. The overview shows the persona's first line, availability and self-directed work; model, tools and skills, memory and attachments open their own linked views. Package defaults and existing grants stay in force without a per-tool setup step. The tools view explains requests and separates individual tool overrides, selectable skills and direct Mac access. It never grants a whole tool group on selection. Memory searches the names and content of the Ghost's visible files, showing six at a time newest-first. Open a file to read it before editing, deleting or viewing revisions; closing returns to the same results. Consolidation reports and manual runs are behind 정리 기록. No memory data or permission defaults change when these views are opened.
- **모델** separates 모델 경로, 제공자 and 모델 조합. 모델 경로 places runtime readiness beside recovery, follows with the primary and ordered alternatives, and links to the primary provider's row. 제공자 separates a stored credential from runtime readiness and identifies the provider used by the default model. Account editors open inline; role models stay with the model path. **연결 상태** and **업데이트** lead with their state and one action.
- **오케스트레이션** is in the 코딩 group. Keep the stored enablement visible while adjusting the draft and put save status beside the save action. The map is available at any width for spatial edits; narrow panes start with a textual roster of agents, model roles, delegation targets and fallback order. Selecting a roster row replaces it with detail on narrow panes; closing returns focus to that row. Session-specific delegation is separate from the shared draft.
- **List pages** (연결 계정, 금고, 기기, 반복 작업, 자동 활동) are ledgers: identity | one state line | action, failures first, no card per row. Connection add is a searchable catalog under 서비스 추가; per-record data-entry shapes are unchanged.

## Screen structure, round 3 — 2026-11-27

- **메일**: the folder column is gone. A head over the list holds the accounts and mailboxes as inline text tabs with unread counts, search, refresh and 메일 쓰기; list and reader fill the rest. Rows follow the row grammar (unread: ink name, 650 weight and a signal dot; read: quiet), the reader's header is subject, sender → recipients · date on one line, with reply and forward as words and the other actions as a labelled icon group. Wide screens preview the first unread message without marking it read. Phones keep tabs on one scrolling line and restore the list on Back.
- **코딩 작업대**: open unscoped conversations from 「프로젝트 없이 코딩」 in the project directory header, not a top-level coding section. On phones, open the directory from 「대화 → 프로젝트」. The title bar leads back to the directory; a project’s own coding conversations stay under its 「대화」. The composer defaults to a sandbox without requiring a project or folder. The attention control identifies the waiting or failed agent. Opening a session never answers it. The roster fills the current row; each parallel pane keeps its own transcript and draft. The active pane has a named marker, separate from execution status. Pane management sits by its name, while terminal and changes sit by the branch. A terminal opens under its owning pane, not across its neighbours. It uses the regular monospace stack for text and a bundled [Symbols Nerd Font Mono](src/features/fonts/README.md) web font for private-use icons only; loading the font never blocks shell input. A changes sheet names the agent and branch and returns focus to its trigger.
- **코딩 대화**: use the same owner bubble, reply typography and round send action as Ghost chat. Adjacent tool calls and thoughts stay in recorded order as quiet disclosures on the canvas, not a filled group. Tool calls fold to a line (파일 수정 1 · 명령 실행 1); expand the line to see the inset steps and open their diffs or output. Rows name a state only when not done; sub-agent tools nest. Questions from the agent use the same docked answer panel as Ghost decisions: a wrapping title, scrollable evidence and choices, and a separate action row. Use amber for questions and the authority color for execution approvals. 중단 is a labelled button only while running.
- **코딩 패널 머리글** (2026-12-18): a pane's own head is its only title row; a split workspace adds none above a coding pane. Terminal and changes are named icons beside the branch. A coding composer carries no browser or search button: the browser opens from the window's browser button or `/browser`, search from `Ctrl+Shift+F`. Ghost chat keeps its search button. A new session takes its first line as a name, then the two-to-five-word title its model gives.
- `--ghost-amber-ink` is `#995400` in light so amber text keeps AA on selected rows.

### Trailing areas

- **Supporting context** (Work metadata): keep it beside the main task only while there is room and content; below it on narrow screens. No close control for a permanent part of the page.
- **Parallel work** (coding splits): every pane can be the active one. Keep names, close controls, local tools, scrolling and drafts with their own pane. Focus must not move, dismiss or resize another pane’s tools.
- **Selected detail** (Mail, project documents, orchestration inspector): show the current subject and the actions that affect it beside the evidence. On narrow screens, keep the evidence and action together and preserve the list position when returning.
- **Temporary detail** (coding changes, conversation threads or browser): name the source in the header, keep close in the header, and return to the originating control. Use an overlay only if the detail needs the focus or width; a required decision must not disappear just because the side area no longer fits.

## Agent components

Built for supervising agents instead of reusing generic cards and badges
(`src/components/agent/`):

- **PresenceAvatar** — a travelling arc while the Ghost works, a small amber dot
  when it needs the owner, no indicator when idle.
- **StateGlyph** — one shape per Work state (hollow ring, spinning arc, pause bars, half
  disc, exclamation, check, cross, slash) so state never relies on color alone.
  `workGlyph` reads a live Work with a pending decision as 확인 필요.
- **LifecycleTrack** — four segments 접수 · 진행 · 검증 · 완료; the current one carries
  the state color and a sheen only while the Ghost is moving. Shown only while a Work is live:
  a settled Work's state word says how it ended.
- **WorkLane** — a Work as a lane (glyph, state word, title, assignee, time, and why it stopped)
  with delegated children hanging on a branch line.
- **ActivityIsland** — the workspace pulse in the title bar: faces of active Ghosts and
  amber/blue counts; silent when nothing moves; opens into every live item.
- **Companion work shelf** — the desktop pet carries a short count, not a clipped Work title.
  Hover or press unfolds one roster above it: owner decisions first, then all its live Works,
  each with a wrapping title and a quiet state. Rows open their actual destination in the main
  window. The native frame grows only while open, restores its collapsed position at screen
  edges, and never resizes mid-drag. The pet remains the chat/drag target, separate from the rows.
- **OutcomeLine** — a Work coming back where its thread card branched off: a return hook
  in the state color, a state-tinted pill (glyph, title, 완료/실패) that opens the thread, the
  files as chips and a failure's reason. Report and 위임 결과 wakes render as this line.
- **Peek** — technical facts (assignee, verdict source, duration, id, size, hash) kept off the
  surface and shown on pointer rest or keyboard focus; copyable values copy on click. Touch
  has no hover, so the element's own action leads to the full page instead.
- **RefMark** — an id or digest a Ghost wrote into prose (`src/components/refs.ts` finds
  them outside code blocks and links) shows what it points at: a Work's state glyph that opens
  it, a Ghost's face, a file icon, else a quiet #. The value itself is behind a Peek.
- **ScrollRail** (`src/ui/scroll-rail.tsx`) — the app's only scrollbar, drawn as a map of what
  it scrolls: a hairline thumb and ticks for every `data-rail` element inside — in the
  conversation the owner's turns, thread cards and outcomes, in the sidebar Ghosts that are
  working or need the owner — in their state color. Hover names a tick, click jumps, drag
  scrubs, wheel over it scrolls. It shows with the pointer or the owner's own scrolling, never
  for auto-follow. Native scrollbars are hidden on fine pointers; `ScrollRails`, mounted once
  per window, puts a bare rail (vertical or horizontal) on every other scroller under the
  pointer or just scrolled. Touch keeps the platform's own indicator.

Feature-level compositions:

- **Hand-off composer** (home): write one draft to the selected Ghost. Once there is text,
  일로 맡기기 converts that draft in place, preserving the text and revealing optional 완료 기준
  and 기한. Only the explicit 일 맡기기 submit sends `work.create`; sending a normal message
  does not assign work.
- **Decision queue** (home, 확인할 일, conversations): one question or consequence,
  its evidence, then a separate response area. No decorative stack, nested panels,
  amber ring or recommendation pills. The pending kind remains visible in the
  metadata; full-width answer rows keep option text, recommendation and action
  together. Digit keys answer in displayed order. Free text stays visible for an
  open question, and unfolds under 직접 답하기 when choices already answer it.
  Approvals keep the exact command, location and stated risk visible. A result card
  (2026-11-12) reads the main Ghost's summary as its body; the Work's own report, files
  and completion criteria fold under 전문 보기 and stay open until the card is decided.
  Without a summary the report is the body, capped with its own scroll. The kind mark
  (icon and kind word at the head of the metadata) is the card's one colour: ink for
  results and document reviews, amber for questions and browser waits, red for execution
  approvals and vault requests. Urgent and authority cards queue ahead of calm ones;
  results never carry a recommendation and never join 추천대로 처리.
  `⌘↵` approves; 수정 요청, reconciliation and document rejection open a reason
  field first (`D`). Loss-speaking commands, browser commit clicks and protected
  card fills still require two deliberate presses within 4s.
  Multiple requests have a named queue (a horizontal strip in chat and on home).
  ←/→ browse, `L` puts the current one off; resolution leaves an acknowledgement.
- **확인할 일 is a triage list** (2026-11-11), not the card deck: one row per decision
  (title, Ghost · kind · age, the main's note) with its quick actions — the recommended
  answer, 메인에게 (hand a reversible one to the main Ghost) and 나중에 (to the back,
  on this device only). A row opens the full card in place; `?decision=` opens it.
  추천대로 처리 settles every recommended, reversible decision after one checklist
  confirmation; vault forms, browser handoffs and loss-speaking commands never join it.
  What the main is deciding sits apart and leaves every pending count until it comes
  back. 소식 and 처리한 결정 fold below. A row with an automatic deadline shows 마감 N분;
  a short left swipe (touch) or `L` on a focused row sends it to 나중에. Deferring folds,
  never hides: every count stays.
  In phone chat, one row above the composer shows the pending count, first request and
  its deadline. Tapping it opens the same decision deck; expanding does not approve.
  Desktop chat keeps the deck open. Long evidence scrolls separately from the title
  and answer controls. Automatic-settlement conditions stay beside the
  response. Exceptionally short windows can scroll the whole request; secure forms
  pin their action row inside the evidence scroller. Work detail and thread panels
  use the same component in place. Secure inputs still submit only to the vault route.
- **Work cancellation** (`src/components/ConfirmDialog.tsx`): the dialog states the consequence,
  names the action on the confirmation button and shows a failed cancellation in place.
- **Tool trail** (conversations): consecutive tools fold to one readable summary
  (파일 읽기 3번 · 명령 실행). Expand it for individual calls and statuses, then expand
  a call for literal output and the recorded shell command, when present. Live tools
  stay in the transcript and the composer still signals an active turn.
- **Project agents**: project Work is the one entry. The project ledger shows independently started agents alongside Work by status; a Ghost-backed agent belongs to its Work detail, not another row. Open or start one agent at a time. Returning from the agent restores the project ledger position and its trigger. Starting an agent replaces the launch page with the new record in history. Only the folder precedes the instruction. The workbench defaults to a separate worktree when a direct agent in the same folder is working or waiting; any override lives in the folder menu. The model stays beside send and unlisted records are under 「이어서 하기」.
- **Unscoped agents**: the project directory links to a separate unscoped roster. Wide screens still split up to three panes (⌘-click, 「옆에 열기」, or drag onto a pane's right side) with draggable borders. On phones the roster has no composer, and the agent or launch is its own screen. Each row shows its state, title, waiting question and time.
  Terminals are optional, owner-only and on demand, never opened by an agent and not persisted
  across a Host restart. Changes views read without staging or editing files.
- **Collaboration**: a `delegate` result reads as a 위임 event line (Ghost · title), and a
  child's report as 위임 결과. Thread cards list every Ghost working under the thread with
  its live state; a waiting Work reads 응답 대기, whether it waits on delegated Work, a question
  or a decision. The Work page's work conversation streams live like the thread panel.
- **Work detail** (2026-11-12, only what the owner needs): title, and the lifecycle track while
  live, then a bar: state and, while live, deadline (기한 지남 in words); Ghost · 맡김 or 끝남
  time; 완료 기준 (folded, absent while a result card shows it) beside 수정 · 취소 · 재개. Why
  it stopped follows in Korean; Host reasons are translated, and a verdict that ended it is one
  line with its reasons left under the result. Waiting decisions turn the status word into the
  one amber 확인 필요 N, which jumps to the cards. The result reads verdict (who judged it: 확인
  규칙, 검토, 메인 Ghost or 소유자; 사유 folded), summary and files; during a revision only the
  verdict. 위임 lists only Work handed on from here (parents are the trail above the title);
  실행 기록 lists what ran, its state only when not 완료. On phones the state and assignee
  wrap together and scroll with the page; 위임 and 실행 기록 fold below the work. In the
  work conversation the owner's turns use a quiet message fill, and a Ghost's name heads
  each run of its rows; the thread panel's work conversation reads the same way. The page
  scrolls only vertically; code, tables and tool output scroll inside their own blocks.
- **Context menus**: right-click a message to copy it, its selected text or a link, quote
  it into the reply (assistant) or bring it back into the composer (owner); a thread card
  opens its thread or Work page. Ghost and project rows keep navigation separate from
  their actions. Hover or focus a sidebar row to preview its activity; right-click,
  press Shift+F10, or use `…` for its destinations. On touch, `…` opens a sheet.
  Text fields keep the system menu.
- **File sheet** (`ArtifactPreview`): one wide, quiet reading surface over the conversation,
  without a second inset card or background blur. File identity and copy/save/close stay
  above the scroll area; type/size stay below it. Markdown offers underline-style 읽기/원문
  views, a 668px body measure and 15px/1.85 text; source uses a separate non-copyable gutter
  and optional wrapping. The gutter disappears when wrapping or over 10,000 lines, never
  truncating source. Remote Markdown images remain opt-in links and raw HTML stays literal.
  SVG uses an image decoder; PDF uses the browser's native PDF view, never an HTML preview.
  Other binary files offer save instead of an empty frame. Requests and blob URLs belong to
  each opening; dismissing a pending request cannot update a later opening. Escape/outside
  dismissal returns keyboard focus to the initiating file.

Motion stays short and purposeful: pages rise in, list rows cascade once, the owner's
message and a starting reply rise in (a finished reply replaces its live article without a
second entrance), disclosures unfold, cards lift on hover and press in on click.
Reduce Motion stops decorative movement; working arcs and presence rings keep
signaling through a gentle opacity pulse instead of rotation.

## Conversation — 2026-11-07

Each Ghost keeps one durable conversation, like Dots: there is no "new conversation" action.
On desktop the Ghost's portrait and name lead the conversation header. On phones the
back button, title, profile, threads, browser (when available) and agenda share the title bar.
No controls or fade cover the first message. Work the conversation spins off
appears as **thread cards** at the moment it started, kept live (state glyph, carrier,
lifecycle); a card waiting on the owner is answered from the decision deck above the composer.
A settled thread folds to one quiet line — its OutcomeLine returns beneath it, so the
branch stays readable without saying the result twice; when nothing came between them, the
outcome alone draws the branch and the folded line is dropped. Opening a card or a thread from the
thread button (top right) brings the
**thread panel** beside the conversation (over it below 64rem, `?thread=` in the URL):
status and lifecycle, its decisions resolved in place, delegated threads, and the
carrier's work conversation streaming live. Editing and cancelling stay on the full
맡긴 일 page. The panel opens by growing its width so the conversation eases aside while its
content slides in from the edge, and closes the same way in reverse (over the conversation it
slides). Direct conversations kept from before stay reachable as 이전 대화. An empty
conversation's starters use the same column width as the decision card and composer.
Host wakes (reports, child results, decision answers, schedules, verdicts) render as quiet
event lines, never as the owner's bubble. The host writes them for the receiving Ghost; the
transcript reads them for the owner (`src/components/wake.ts`): one Korean line, the Ghost's
exact text folded beneath, and a settled Work as its OutcomeLine. Ghosts themselves are told
to talk to the owner without ids, digests or tool mechanics (host `tools/index.ts`
`OWNER_VOICE`); RefMark is the guard when they still do.

Reasoning the provider streams shows as a disclosure above the reply: while thinking it
stays open, names the newest step and shows the latest lines; once text arrives it folds
to 생각 과정. Streamed text advances at an even pace (a few characters per frame, faster
with backlog), each arriving word fades up out of a soft blur, and a breathing dot follows
the newest word. Replies in the main chat read at 16px/1.72; tables are quiet surfaces with row
hairlines. Sending a message always follows the latest turn; only the owner's own
scrolling (wheel, touch, pointer, keys) stops following, never a layout shift.
The dock holds the auto-growing composer (its running edge circles all four sides). Bottom
left is **+**: its actions unfold upward (사진·파일 첨부, 나중에 보내기). Files also arrive
by drop or paste; each uploads at once
(`POST /api/artifacts`) and waits above the text as a thumbnail or file card, then goes with
`message.send`. A written draft can convert through 일로 맡기기 and return to a message
without deleting its text. 나중에 보내기 opens the time picker and submits `schedule.create`.
Typing `/` offers compose actions (Korean words match too); `@` lists the Ghosts and hands the message to
the chosen one as a 맡긴 일 addressed to it, reported back into this conversation. The model
chip names the model; its provider is the tooltip. Model choice, cancel and send sit bottom right.
Suggestions populate and focus the draft. Conversation
identity resets local transcript/draft state so switching history never shows another
conversation's messages or sends its draft accidentally.
An owner message joins the transcript the moment it is sent (2026-11-12): a slow send says
보내는 중 under it, a message written while the Host is unreachable waits as a dashed
bubble (연결이 돌아오면 보냅니다, once, on the last) and goes on its own when the
connection returns, and a failed send stays in place with 다시 보내기 · 버리기. Retries
reuse the request id; 버리기 returns the text and files to the composer.

The Host connection speaks only when it changes the owner's trust in the screen
(2026-11-12): nothing for the first 4s of a drop, then 재연결 중… in amber, and after 20s
연결 끊김 in red with 다시 연결. Returning from the background keeps the screen and
reconnects from where it was; the last snapshot is cached per principal so a cold start
draws real content first.

Assistant text uses GFM Markdown, including scrollable code/tables and copy
actions; owner text and ordinary tool output remain literal. Completed tools use inline
disclosures. Raw HTML is inert, only explicit HTTP(S)/mailto destinations open
externally, and image URLs are opt-in links, never automatic image requests.
Footnotes navigate within their own message without changing the app hash route;
relative paths have no transcript document base and remain plain text.
Rendering never rewrites the existing transcript or document storage.
Interactive responses create new owner messages only through the normal send command.

## Ghost portraits

The built-in portrait carries the approved face. `look.shape` picks the body (round, egg,
squircle, sheet); every body shares the round body's top and width so accents sit alike.
`look.face` picks the eyes (bars, dots, arcs, tall) and `look.mark` one accent: halo,
antenna, sprout, ring, spark, crown, ears, horns and the headphone band are drawn in the
body color; bow, headphone cups and glasses are worn in front in the face color with a
body-color outline so they read on any surface. Ghosts have no background tile (owner
decision, 2026-11-08): portraits sit directly on the page, and a stored `look.background`
is neither shown nor editable. `look.body` takes any color from a twelve-hue
palette or a custom one; a Ghost that never chose gets a stable hue from its id so agents
read apart. 꾸미기 is only the look: it opens in its own dialog from the portrait, with a
floating preview that pops on every change and a 무작위 shuffle, then picture choices whose
legend names the current pick; choices show at once and save behind the preview (the newest
wins). Everything else about a Ghost lives in **Ghost 설정** (설정 → Ghost): a compact
portrait-and-name roster (searchable from eight Ghosts), then the selected Ghost's name
edited in place, model route, 역할 지시, skills and grouped tool switch-pills. The route stays
above potentially long role instructions so model settings remain immediately reachable. A group's
label toggles its tools. A packaged Ghost shows a 패키지 panel first: the package and version, with
패키지대로 되돌리기 when its persona, look, tools or skills left the package and 업데이트 when the package
moved on (both confirm, and keep model, PC grant, notes and memory). The 사용 switch, 스스로 일하기, the
PC 직접 실행 grant and 제거 live in a separate 운영 group; the main Ghost shows its locked 사용 중 state
instead. 제거 names the projects that return to the main before it sends anything. The sandbox keeps its
two-step reset. The roster's last row is the 「Ghost 추가」 link, not a create form.
There is no avatar library: stored sprite avatars stay selectable in 꾸미기, nothing creates new ones.

## Retired: Ghost 3.0 main, installed Ghosts and 「Ghost 추가」 (2026-11-28)

- **First judgment.** The owner adds a Ghost to change how a kind of work is done, so the screen answers
  「what changes if I install this」 before 「install」. 2.x opened a blank name-and-persona form, which said
  nothing about why a second Ghost would differ; the installation had one active Ghost.
- **Structure.** Three candidates were compared: a settings tab with a catalog in the detail pane, a modal
  over the current page, and a page of its own. Installing is a primary act whose result is a new Ghost to
  talk to, so it is a page (`/ghosts/add`) reached from the sidebar's 「Ghost」 +, the phone roster's last
  row, the settings roster and the command palette; one package is a named detail (`/ghosts/add/<name>`)
  and Back returns to the list. 직접 만들기 (`/ghosts/new`) closes the list.
- **Visual centre.** The package's portrait is its app icon: `look` ships with the package and carries over
  to the installed Ghost, so the sidebar shows the same face. The catalog is one framed group of rows
  (portrait, title, persona line one, what it asks beyond the main: PC 직접 실행 and privileged tool groups,
  and the projects it would take), never a card per package.
- **Install sheet.** Identity (portrait, the name editable in place as the heading, the introduction), then
  facts on one label column in decision order: 맡을 프로젝트 (the main's projects with the package's kind
  pre-checked; packages without a kind start folded behind 「+ 메인의 프로젝트 가져오기」), 모델 (the
  model chooser, default 「기본 모델 따름」, with the package's hint beside it), PC 직접 실행 (a switch at the
  package's request with its consequence in amber), 할 수 있는 일 (tool groups as words, privileged ones in
  amber), 스킬 (and those this Host lacks, left out), 일하는 방식 (the rest of the persona). 설치 stays in a
  sticky footer because the project list can be long. Success opens the new Ghost's conversation. If moving a
  project fails after the Ghost exists, the sheet stays with the names that failed, 대화 열기 and 다시 옮기기.
- **Sidebar.** The main Ghost and its projects lead on their own; installed Ghosts follow under 「Ghost」,
  whose header + opens the catalog (an empty group shows a quiet 「Ghost 추가」 row instead). Each Ghost row
  ends in a + for a new project it receives (hover and focus on fine pointers, always on touch); the Ghost's
  context menu has 새 프로젝트 too. Pins, the folding pool and the roster filter are gone: one Ghost per way
  of working keeps the list short. Projects whose receiver left the roster sit under the main.
- **Phone.** The roster keeps waiting-first order, the main breaking ties, and ends with 「Ghost 추가」.

## Phone navigation

The bottom dock links 홈, 대화 and 확인할 일. 대화 keeps 작업실 next to Ghost search, above the roster. 작업실 opens 맡긴 일, 목표
and 메일 directly and lists projects before Ghosts. On the Work board, the assignee
picker shares the state and create row; on the mail list, account and mailbox share one row.
The settings index groups destinations and searches their visible titles. A selected
setting opens a separate page with a back button instead of sharing width with the index.
On a decision deck, swipe horizontally across the heading to review the adjacent request.
Buttons and arrow keys remain available. Swiping never answers or defers a request.

Across the app, expanding content in place uses **+** when closed and **−** when open,
not a triangle or rotating chevron. Native `details` retains keyboard behavior; an
explicit disclosure button exposes `aria-expanded`. Navigation arrows and option pickers
are not folds.

## Settings

Ghost · 모델 · 금고 · 기기 · 반복 작업 · 자동 활동 · 연결 계정 · 호스트 · 화면, plus **데스크톱 아바타** inside the Mac app.
화면 picks the theme from three little windows painted in their own palette. 데스크톱
아바타 controls the Ghost that floats on the desktop above other apps (see the desktop shell).

Settings keep their searchable directory beside a reading column. A shared
`SettingsGroup` surface contains both its heading and its controls; compact groups
can pair when the pane fits them, while long forms keep the full measure. The rail
becomes horizontal at 700px where visible. Phones keep separate index and detail screens.

The **model route** is one connected sequence: effective primary, then at most three
numbered alternatives. Each step keeps its model and provider together; alternatives
carry their reorder/remove controls. Search stays inside the chooser; already-used
models cannot be selected again. Primary-model inheritance is distinct from removing
an alternative. A route edit waits for its save before the next edit; failures keep the
stored route and show a sticky error, with no automatic replay.

**자동 활동** is the owner's standing delegation per Ghost: one form owns brief, completion
criteria, source (일정 · PR · 메일 with its filters), tools narrowed to the Ghost's Work-capable grants
(browser and vault included; direct-only activity proposals and documents excluded),
execution (작업 공간 or 이 Mac according to the current grant; 이 Mac needs the Ghost's PC grant and an actual folder),
and the policy limits. Saving is the activation — no activation follows from chat. Rows
lead with state: next run, last run (건너뜀·변경 없음 included), last error as its own
line, and a 연결 없음 mark when the source's account was deleted. A budget/concurrency
deferral is waiting, not failure: a 대기 badge plus reason and retry time, kept apart
from lastError; repeated genuine failures auto-pause on the host side and 재개 is the
owner's reset. 시험 is the read-only
dry run; it never writes or moves cursors, and its runs still land in history. PR 댓글·메일 회신
labels only the bound source reply/comment policy. Selected browser/Host tools retain
independent authority: browser tools keep their separate browser/vault approval rules,
not confinement by this setting. Sandbox and PC file/shell tools are also outside it.
Automatic outcomes are data in Work results, history and notifications, not new actionable
direct-conversation turns. Successful unchanged results can be quiet; skipped oversized
mail remains visible with a reason and an attention notification rather than a false summary.
Deleted activities' retained runs remain reachable in 삭제된 활동 실행 기록, including
skipped reasons and links to surviving Work. Run timestamps expose the exact instant
and self-check reasons remain visible. Pause/stop errors stay inside their open dialog.


**연결 계정** starts with a searchable service list. Connected accounts use an icon grid;
service identity stays above account name, address, authentication state and actions.
Catalog icons are bundled SVGs from Simple Icons (CC0; license beside the assets), not
remote favicon requests. The current catalog uses commit
`1bb2f6e6ea50f920de8d2f3d273ae48564a5eaee`, Slack/Outlook use `11.15.0` and Yahoo uses
`5.24.0`. Owner-defined HTTPS icons preserve their colors; artifact icons load through
the authenticated client and release their object URLs on close.

Mail setup asks for the address and app password; presets own the TLS server/port
defaults. Protocol fields stay in advanced settings, including mandatory STARTTLS versus
implicit TLS. OAuth services offer login separately from direct key entry and expose the
first-time client-app prerequisite rather than pretending a catalog tile has a working
OAuth application. Login and consent stay on the provider's page. Only a completed
authentication probe says authentication was confirmed; stored credentials alone do not.

Credentials remain one-way: every secret field opens blank, stored secrets never return
to the screen, and changed authentication endpoints require re-entry or explicit removal.
API Ghost-grant changes preserve authentication; pending requests still lose old authority.
Failed saves keep the dialog and draft; unchanged retries preserve the command identity.
Ghost-assisted setup enters the main Ghost's existing conversation, using browser handoff
for login and secure capture/registration for issued keys. API grants name the Ghosts that
can use each account; external API writes still require owner confirmation.

Ghost 설정's 운영 group carries **PC 직접 실행**: an explicit owner grant whose warning
states that shell reaches the whole Mac and network: the grant is not a jail or
PR/mail approval enforcement boundary.
일 맡기기 shows 이 Mac with an actual cwd field only for granted Ghosts.
Work detail names the execution environment only for the Mac (with its cwd), and links back to
automatic activities for bound runs. Paired devices still see every Ghost; there is no
per-Ghost device grant editor.
Work conversations retain the previous-message pager and show read failures rather than
presenting a failed history request as an empty conversation.

Visual captures mask the existing project folder breadcrumb, whose title contains its
actual private temporary path. Test-only fixed mask geometry keeps random TMPDIR names
out of baselines without changing runtime paths or product rendering.

## Interactive responses

`present_ui` is a direct-conversation response format, available even when optional
action tools are disabled. Valid `ghost-ui/1` tool results render inline in web/Mac/iPhone
chat; malformed, unknown-version and failed results retain the ordinary readable
tool disclosure. The chat overlay retains text-only answers.

The model chooses ordinary Markdown or text, bar/line charts, comparisons, choices,
forms and static HTML. Charts offer chart/data views rather than duplicating data.
Native controls own user interaction. Choice replies contain only visible labels
and descriptions; forms submit their displayed fields. Neither is an approval or
a privileged command, and messages sent during a run remain ordinary follow-ups.

Choices lead with the question once, then the option labels. Short descriptions read
under the label; long descriptions open under 「상세 설명」 without selecting or sending
anything. Two or three plain options keep the quick reply; other choices use native
radio rows with explicit send. Forms keep familiar labeled controls. Both preserve
retry identity, editing state and the read-only boundary.

Block choice is guided in the host prompt (`INTERACTIVE_INSTRUCTIONS`, direct
conversations only): prefer a suitable block over long prose when it reduces reading,
comparison or input effort; pick from the content, not as decoration — charts
for quantitative trends and scale, comparisons for tradeoffs, choices for decisions
that are conversational preferences, priorities or next steps, forms for several
related inputs at once, HTML only for authored layout and static previews. A simple
answer stays plain text; a widget never restates what the prose said, asks what the
Ghost's tools can look up, duplicates an ask_owner question or an approval flow, or
invents a question just to have something to render.
Form values, selection and delivery state are tab-scoped in `sessionStorage`,
keyed by conversation, immutable tool message and block identity. Refresh/reconnect
keeps this state in the same tab; it is not a cross-device or browser-restart draft
store. Uncertain delivery can retry the same request ID without a duplicate wake.
The normal composer draft is independent of widget submissions.

HTML uses an explicit static-tag/attribute allow-list, an opaque sandboxed iframe
and a resource-blocking CSP. Scripts, links, metadata refresh, forms, nested frames,
SVG/MathML and remote assets are not supported. Source view is escaped text.
There is no postMessage bridge, arbitrary JavaScript or direct Host access.

## Goals

목표 is a long-term team direction, never a quota or percentage. The owner writes it or
answers the main Ghost's 목표 제안 with 등록 / 거절 in the existing decision deck.
Each direction reads as one statement: the direction, then 「왜냐하면 …」, 「단, …」 and
「맞다는 신호는 …」 (leads take no particle, so any phrase fits). A new direction is that
statement with blanks at the top of the list; Enter walks the blanks and completes it on the
last, ⌘/Ctrl+Enter completes it anywhere. 「(메인)에게 말하기」 swaps the blanks for free words
sent to the main Ghost's direct conversation; its 목표 제안 returns as the same statement in the
deck and the composer closes, or points to the conversation when the main answered there instead.
On an open goal every clause is edited in place, an unwritten one shown as a dotted blank;
proposals and closed goals show only written clauses. Escape abandons, and a failed save keeps
the draft open beside its error.
The 이정표 line reads past → now → next → later, horizontal with a ScrollRail on desktop
and upright on compact screens. Two active steps fork and rejoin on one column.
Every state has its own shape; signal blue appears only for a linked Work actually running
or verifying. Selecting a step opens evidence and owner settlement inline, without a modal.
Paused directions stay visible, closed ones fold below; closing names its irreversible
consequence before dropping open steps. Each owner (the whole team, or one project) has at most
three open directions unless the project's own limit says otherwise.

A direction belongs to the whole team (shown as 전체) or to one project. The 목표 screen groups
directions by project, whole-team first, and labels groups only once a project has a goal; the
add line picks the project and explains a full group beneath itself, so the button
stays enabled while any group has room. A project's 목표 tab shows only its directions and
creates them in that project.
