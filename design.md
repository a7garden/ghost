# Ghost Design System

Ghost is a workspace for talking to a persistent Ghost, handing off work, and checking what actually happened. Keep navigation quiet, the current task legible, and evidence close to the action. [Screen behavior and design history](apps/ghost-ui/DESIGN.md) · [Native iPhone shell](apps/ghost-ios/DESIGN.md)

## What the design represents

The [product contract](docs/concept.md) is continuity: the owner can find the same conversation, decision, Work and evidence across devices. The layout, component choices, dimensions and palette below describe the current UI. They are a baseline for comparison, not approval requirements for a replacement. [Run the same fixture](apps/ghost-ui/README.md#예제-데이터로-실행) to distinguish a change in presentation from a lost action or state.

## Asset sources

- **App identity:** [provenance](apps/ghost-desktop/src-tauri/brand-source/provenance.json) records the approved face (two bars and a small round mouth), working arc and the earlier owner-supplied artwork. The [macOS](apps/ghost-desktop/src-tauri/brand-source/Ghost-round-macos.svg) and [iOS](apps/ghost-desktop/src-tauri/brand-source/Ghost-round-ios.svg) sources have different framing. [Tauri icons](apps/ghost-desktop/src-tauri/icons) and the [iOS asset catalog](apps/ghost-ios/App/Assets.xcassets) are packaged assets.
- **In-app portraits:** [DotAvatar](apps/ghost-ui/src/components/DotAvatar.tsx) selects a user sprite or the [built-in SVG character](apps/ghost-ui/src/pets/GhostCharacter.tsx). The icon files are not the portrait renderer.
- **Other assets:** [service icons](apps/ghost-ui/public/service-icons), [terminal font and license notes](apps/ghost-ui/src/features/fonts/README.md) and [UI dependencies](apps/ghost-ui/package.json). [Screenshots](apps/ghost-ui/e2e/__screenshots__) are test evidence, not source artwork.

## Layout

- **Window:** one continuous title bar and navigation surface; one opaque reading surface. On desktop the rail is 248px and the toolbar is 46px. A hairline and the reading surface’s leading top corner mark the join. No double frame around the sidebar and content. Preserve the real macOS window controls and drag area.
- **Entry:** the app opens one Ghost conversation. With no provider or default model, an empty chat links to the missing setup step. The conversation list leads to other live and archived conversations. There is no home dashboard or assignee picker.
- **Navigation:** the desktop [sidebar](apps/ghost-ui/src/components/WorkspaceSidebar.tsx) keeps 대화, pending 확인 요청, 활동 and 전체 대화 기록 above [active coding sessions](apps/ghost-ui/src/components/ActiveSessions.tsx) and projects. Session rows show state, title and a shortcut, not message previews. Keep the order stable as turns arrive. 새 대화 belongs to the project menu. The compact dock returns to the one personal conversation, opens 모아보기 (shortcuts above searchable history) or goes to 활동. Pending decisions and completed news are distinct. [Project navigation](docs/project-design.md) separates delegated Work from a coding session started by the owner.
- **Settings:** one [A7 settings modal](apps/ghost-ui/src/pets/SettingsDialog.tsx) over the current task, up to 740px wide with a searchable 190px directory. The directory shares the content background. The modal uses an outer keyline, blurred scrim and a raised dark surface. Keep Ghost, 일반, 모델, 자동화, 승인, 연결 계정 and 기기 visible; 코딩, 작업량 한도, 금고, 외부 도구 서버, 변경 기록 and 업데이트 remain searchable under 고급. Rows show a single title without summaries or current values. Selection uses neutral fill and weight; state icons retain their meaning. At 660px and below the index and detail alternate within that same modal.
- **Sections:** group independent tasks on rounded, opaque widget surfaces. Place them side by side when their content fits and stack them when it does not. Keep individual rows light: selection fills the row and strengthens its title, never its leading edge. A connector can still express a timeline or parent–child relationship.
- **Right panes:** a browser session or Work thread has a named header and its own scroll. Keep the conversation present while both fit. On narrower layouts show the selected detail and return the reader to its trigger. Separate working conversations belong to the existing project splits, each with its own draft; opening a tool receipt must not open a terminal or change the selected pane.
- **Activity:** the history button opens an inset panel at the trailing edge of wide Ghost chat. Workspace-wide pending decisions and live work appear above this conversation’s finished Work, grouped by local day. The filter shows only items needing attention. Keep duty and scheduling inside Activity, previous conversations in leading navigation, and calling in the current Ghost’s centered profile. The right toolbar keeps search and Activity; add the browser control only when a session is available.
  Keep the reading column centered when closed. When open, float the panel in the existing gutter if it fits; otherwise shift the reading column only enough to clear it.
  Keep the entire Work ledger reachable from Activity even when no work is running. Start with one message draft; `일로 맡기기` converts it without submitting, and only `일 맡기기` creates Work.

## Tokens

[`apps/ghost-ui/src/ui/theme.css`](apps/ghost-ui/src/ui/theme.css) maps the [A7 bridge](apps/ghost-ui/src/ui/a7-bridge.css) to Ghost roles. Do not add a parallel feature palette.

| Role | Light | Dark |
| --- | --- | --- |
| Window and navigation · `--ghost-page` | `#fff` | `#000` |
| Reading plane · `--ghost-canvas` | `#fff` | `#000` |
| Tool evidence and grouped controls · `--ghost-surface` | `#ffffff` | `#121212` |
| Raised controls · `--ghost-raised` | `#ffffff` | `#191919` |
| Composer · `--ghost-composer-fill` | `#ffffff` | `#121212` |
| Text · `--ghost-ink` | `#000` | `#fff` |
| Inverse primary · `--ghost-primary` | `#000` | `#fff` |
| Owner’s direct message, before blending with canvas · `--ghost-owner-message` | `#f4f4f4` | `#191919` |

- **Type:** Pretendard Variable first, platform sans fallback, 13px controls, 12px supporting text, 15px prompts and 16px replies in the main conversation. Use 12px monospace for commands and output. Use size and weight before adding a container or another label.
- **Shape:** 4px spacing step. Rows and tool receipts use the 7px control corner. The desktop reading join uses 16px. Inline panels use 12px, overlays and the shared composer 18px. Use continuous corners where supported, with a regular radius as the fallback. Reserve full pills for compact markers and floating controls.
- **Material:** translucent neutral fills and an 18px backdrop blur mark review panels, composers and floating controls. The composer has no lift; text focus uses an A7 border and 2px halo and a thin signal marks active generation. Other reading planes, logs and list rows are opaque or flat. Blur is progressive enhancement: unsupported browsers, reduced transparency, high contrast, and forced colors retain solid surfaces and visible boundaries. No gradients or colored glow on the window frame.
- **State:** blue for activity, amber for owner attention, red for errors, green for accepted results. Distinguish states with words or glyphs as well as color. Selection uses neutral fill and weight; keyboard focus has its own outline. The primary button reverses with the theme rather than turning blue.

## Row density

| Surface | Minimum | Contents |
| --- | --- | --- |
| Wide, fine-pointer navigation | 36px (`--ghost-control-height`) | Keep the name legible alongside any status or pending count. |
| Phone conversation list, settings and touch navigation | 44px (`--ghost-touch-target`) | Use the full row as the target. Recent conversations lead with their names. A project label and an owner attention or activity state distinguish otherwise similar conversations. |

Use these as minimums, not fixed heights. Let a waiting title use a second line, keep the same alignment across a roster, and preserve the full accessible name when the visual name truncates. Add space between groups rather than padding every row. Keep identity and selection readable without turning rows into cards or shrinking the touch target.

## Conversation and evidence

- **Chat:** persistent identity at the head of a Ghost conversation. A right-aligned, quiet blue bubble marks the owner; the agent's answer reads on the canvas, with the composer on the same column. Apply that visual language in project agent sessions without changing their parallel panes, terminal, or launch controls. Keep copy in the desktop gutter or the touch message menu where available. Keep the Ghost’s name and reply time on the first answer of a turn. Render files, grouped interactive responses and Work outcomes where they arrive. A work reference names its destination; the thread and the full work page show the same result, verdict and files.
- **Transcript navigation:** keep find beside the draft. Float only the circular return-to-latest button over the lower center of the transcript, without a strip or any layout shift. Fade clipped text toward the edge, never the controls or the first and last lines at rest. Disable masking for increased contrast or reduced transparency. Keep search, prompt recall and scroll ownership local to each conversation or coding pane. Align touch actions with the reply signature when present. Only explicit jumps animate; interrupt them on user input and honor reduced motion. [Keyboard and touch behavior](apps/ghost-ui/README.md#긴-대화와-코딩-세션-탐색).
- **Tool activity:** one line for consecutive calls, on the same unfilled canvas as the thinking disclosures. Expand to inspect the steps and their `실행 중`, `완료` or `실패` states. Expand a row to inspect the recorded shell command when available and the literal result. `완료` means the call returned; the recorded output tells the user what the action did. Never infer elapsed time, fabricate a missing input, or show generic connector arguments. Keep evidence in transcript order, distinct from the Ghost’s final prose. Approval belongs in the visible decision surface, never inside a disclosure.
- **Desktop companion:** a floating avatar is an entry to the same Ghost, not a new conversation or executor. Keep the face and its work count small; expand a single action list above it with pending decisions first. Clicking a result opens the actual destination. Avatar settings preview the same character without creating a separate chat. The native overlay remains distinct from the development web UI.

## References

- [VoltAgent/awesome-design-md](https://github.com/VoltAgent/awesome-design-md), linked from [Leo’s X post](https://x.com/double_burger_2/status/2127968732035354991): used for the document format and as a catalog. Its [Apple](https://github.com/VoltAgent/awesome-design-md/blob/main/design-md/apple/DESIGN.md) and [OpenAI](https://github.com/VoltAgent/awesome-design-md/blob/main/design-md/openai/DESIGN.md) files analyze their websites, not macOS or Codex. The catalog did not contain a Codex desktop `DESIGN.md`; neither website document is copied into Ghost.
- The local `codex-clone/docs/DESIGN.md` records values extracted from a September 2026 Codex app build. Live Codex desktop inspection in December 2026 supplies the interaction reference: neutral chrome, restrained curvature, tool summary → command → output, and separate Dot, floating Mini and side-pane surfaces. These are references, not Ghost product names.
