# Ghost Design System

Ghost is a workspace for talking to a persistent Ghost, handing off work, and checking what actually happened. Keep navigation quiet, the current task legible, and evidence close to the action. [Screen behavior and engineering contracts](apps/ghost-ui/DESIGN.md) · [Native iPhone shell](apps/ghost-ios/DESIGN.md)

## Layout

- **Window:** one continuous title bar and navigation surface; one opaque reading surface. On desktop the rail is 248px and the toolbar is 46px. A hairline and the reading surface’s leading top corner mark the join. No double frame around the sidebar and content. Preserve the real macOS window controls and drag area.
- **Navigation:** projects and Ghosts are different lists. Quiet headings, compact rows, one neutral selection fill. The name stays primary unless a decision is waiting; a secondary line appears only when it changes what the owner does. Search is a single anchored control that opens a separate palette.
- **Entry:** Home previews the next decision, ongoing Work, projects and recent news. The docked composer opens the fixed main Ghost conversation; full decision and news queues live in 확인할 일.
- **Settings:** a searchable directory and a reading column, not two more floating sheets. Selection uses neutral fill and weight; state icons retain their meaning. On a phone the index and detail are separate screens.
- **Sections:** group independent tasks on rounded, opaque widget surfaces. Place them side by side when their content fits and stack them when it does not. Keep individual rows light: selection fills the row and strengthens its title, never its leading edge. A connector can still express a timeline or parent–child relationship.
- **Right panes:** a browser session or Work thread has a named header and its own scroll. Keep the conversation present while both fit. On narrower layouts show the selected detail and return the reader to its trigger. Separate working conversations belong to the existing project splits, each with its own draft; opening a tool receipt must not open a terminal or change the selected pane.
- **Activity:** the history button opens an inset panel at the trailing edge of wide Ghost chat. Workspace-wide pending decisions and live work appear above this conversation’s finished Work, grouped by local day. The filter shows only items needing attention. Keep duty and scheduling inside Activity, previous conversations in leading navigation, and calling in the current Ghost’s centered profile. The right toolbar keeps search and Activity; add the browser control only when a session is available.
  Keep the reading column centered when closed. When open, float the panel in the existing gutter if it fits; otherwise shift the reading column only enough to clear it.
  Keep the entire Work ledger reachable from Activity even when no work is running. Start with one message draft; `일로 맡기기` converts it without submitting, and only `일 맡기기` creates Work.

## Tokens

[`apps/ghost-ui/src/ui/theme.css`](apps/ghost-ui/src/ui/theme.css) is the source of truth. Do not add a parallel feature palette.

| Role | Light | Dark |
| --- | --- | --- |
| Window and navigation · `--ghost-page` | `#f1f1f1` | `#232323` |
| Reading plane · `--ghost-canvas` | `#fafafa` | `#181818` |
| Tool evidence and grouped controls · `--ghost-surface` | `#ffffff` | `#222222` |
| Raised controls · `--ghost-raised` | `#ffffff` | `#2b2b2b` |
| Composer · `--ghost-composer-fill` | `#ffffff` | `#2b2b2b` |
| Text / inverse primary · `--ghost-ink`, `--ghost-primary` | `#1a1a1a` | `#ededed` |
| Owner’s direct message · `--ghost-owner-message` | `#e4edf8` | `#303e50` |

- **Type:** platform sans first, Pretendard fallback, 13px controls, 12px supporting text, 15px prompts and 16px replies in the main conversation. Use 12px monospace for commands and output. Use size and weight before adding a container or another label.
- **Shape:** 4px spacing step. Rows and tool receipts use the 10px control corner. The desktop reading join uses 16px. Home and review panels use 20px, the shared composer 14px. Use continuous corners where supported, with a regular radius as the fallback. Reserve full pills for compact markers and floating controls.
- **Material:** translucent neutral fills and an 18px backdrop blur mark Home/review panels, composers and floating controls. The composer has no lift or glow; focus uses an outline and a thin signal marks active generation. Other reading planes, logs and list rows are opaque or flat. Blur is progressive enhancement: unsupported browsers, reduced transparency, high contrast, and forced colors retain solid surfaces and visible boundaries. No gradients or colored glow on the window frame.
- **State:** blue for activity, amber for owner attention, red for errors, green for accepted results. Distinguish states with words or glyphs as well as color. Selection uses neutral fill and weight; keyboard focus has its own outline. The primary button reverses with the theme rather than turning blue.

## Row density

| Surface | Minimum | Contents |
| --- | --- | --- |
| Wide, fine-pointer Ghost navigation and split settings roster | 32px (`--ghost-control-height`) | Portrait, name, and main mark where it identifies the fixed entry. Show paused or retired status where applicable; don't repeat the normal state. |
| Phone conversation roster, standalone settings roster, and touch navigation | 44px (`--ghost-touch-target`) | Use the full row as the target. In conversation lists, a waiting question or blocked Work leads; the Ghost, time or live Work count supply context. |

Use these as minimums, not fixed heights. Let a waiting title use a second line, keep the same alignment across a roster, and preserve the full accessible name when the visual name truncates. Add space between groups rather than padding every row. Keep identity and selection readable without turning rows into cards or shrinking the touch target.

## Conversation and evidence

- **Chat:** persistent identity at the head of a Ghost conversation. A right-aligned, quiet blue bubble marks the owner; the agent's answer reads on the canvas, with the composer on the same column. Apply that visual language in project agent sessions without changing their parallel panes, terminal, or launch controls. Keep copy in the desktop gutter or the touch message menu where available. Render files, grouped interactive responses and Work outcomes where they arrive.
- **Tool activity:** one line for consecutive calls, on the same unfilled canvas as the thinking disclosures. Expand to inspect the steps and their `실행 중`, `완료` or `실패` states. Expand a row to inspect the recorded shell command when available and the literal result. `완료` means the call returned; the recorded output tells the user what the action did. Never infer elapsed time, fabricate a missing input, or show generic connector arguments. Keep evidence in transcript order, distinct from the Ghost’s final prose. Approval belongs in the visible decision surface, never inside a disclosure.
- **Desktop companion:** a floating avatar is an entry to the same Ghost, not a new conversation or executor. Keep the face and its work count small; expand a single action list above it with pending decisions first. Clicking a result opens the actual destination. Avatar settings preview the same character without creating a separate chat. The native overlay remains distinct from the development web UI.

## References

- [VoltAgent/awesome-design-md](https://github.com/VoltAgent/awesome-design-md), linked from [Leo’s X post](https://x.com/double_burger_2/status/2127968732035354991): used for the document format and as a catalog. Its [Apple](https://github.com/VoltAgent/awesome-design-md/blob/main/design-md/apple/DESIGN.md) and [OpenAI](https://github.com/VoltAgent/awesome-design-md/blob/main/design-md/openai/DESIGN.md) files analyze their websites, not macOS or Codex. The catalog did not contain a Codex desktop `DESIGN.md`; neither website document is copied into Ghost.
- The local `codex-clone/docs/DESIGN.md` records values extracted from a September 2026 Codex app build. Live Codex desktop inspection in December 2026 supplies the interaction reference: neutral chrome, restrained curvature, tool summary → command → output, and separate Dot, floating Mini and side-pane surfaces. These are references, not Ghost product names.
