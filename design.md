# Ghost Design System

The console's application rules live in [Ghost UI decisions](apps/ghost-ui/DESIGN.md).
The 2026-11-07 redesign replaces the Docket console and the 2026-11-04 dashboard.

## Product and hierarchy

Every Ghost is an independently identifiable durable agent with Pi Durable built in. One is
the default entry point; durability is not a special property of the default Ghost.

Home is where the owner hands work off and settles what waits on them: an addressed
hand-off composer, the decision deck, live Work as lanes and recently finished Work. The
sidebar keeps 홈 · 확인할 일 · 맡긴 일, every Ghost with its live presence, projects and
settings. The title bar carries the location, the activity island and command search.
Page headings identify the destination without promotional subtitles.

## Tokens and presentation

[`apps/ghost-ui/src/ui/theme.css`](apps/ghost-ui/src/ui/theme.css) is the source of truth for typography, spacing, corners, and both themes. Don't add a parallel feature palette. Component styles live in the `components` cascade layer.

- **Surfaces:** page for window and navigation, canvas for reading, surface for grouped controls, raised for overlays. Use weight, spacing and a hairline before adding another card.
- **Type:** UI controls use `--text-ui` (13px), supporting text `--text-caption` (12px). Keep prose and commands distinct; use the shared sans and mono stacks. Let names and titles carry the hierarchy.
- **State:** blue for activity, amber for owner attention, red for errors, green for accepted results. Pair colour with a word or glyph. Selection uses neutral fill and weight; keyboard focus has its own visible outline. Respect reduced motion.

## Row density

| Surface | Minimum | Contents |
| --- | --- | --- |
| Wide, fine-pointer Ghost navigation and split settings roster | 32px (`--ghost-control-height`) | Portrait, name, main mark and actionable status. In settings show paused or retired status; keep normal availability in the detail and accessible description. |
| Phone conversation roster, standalone settings roster, and touch navigation | 44px (`--ghost-touch-target`) | Use the full row as the target. Waiting questions or blocked Work lead in conversation lists, with the Ghost, time or live Work count for context. |

Use minimums, not fixed heights. Let a waiting title use a second line and preserve the full accessible name when the visual name truncates. Add space between groups rather than padding every row.

## State is part of the design

## Row density

| Surface | Minimum | Contents |
| --- | --- | --- |
| Wide, fine-pointer Ghost navigation and split settings roster | 32px (`--ghost-control-height`) | Portrait, name, and main mark where it identifies the fixed entry. Show paused or retired status where applicable; don't repeat the normal state. |
| Phone conversation roster, standalone settings roster, and touch navigation | 44px (`--ghost-touch-target`) | Use the full row as the target. In conversation lists, a waiting question or blocked Work leads; the Ghost, time or live Work count supply context. |

Use these as minimums, not fixed heights. Let a waiting title use a second line, keep the same alignment across a roster, and preserve the full accessible name when the visual name truncates. Add space between groups rather than padding every row. Keep identity and selection readable without turning rows into cards or shrinking the touch target.

- Connected means a recent successful Host snapshot, not merely live configuration.
- Work state comes from the host ledger. Execution completion remains separate from
  acceptance; a Work with a pending decision reads as 확인 필요 whatever its step.
- Saved credentials are configuration, not proof of provider execution.
- Failure preserves the last readable state with a warning; failed settings changes are
  never replayed automatically.

## Screen map

| Destination | Primary purpose |
| --- | --- |
| 홈 | A desk: the decision queue with its evidence leads, beside a compact hand-off bar and live and recent Work |
| 확인할 일 | Every decision waiting on the owner as a queue beside the selected decision's evidence (recommended answer, hand to the main, put off), what the main is deciding, news and settled decisions |
| 맡긴 일 | One ledger grouped 확인 필요 · 진행 중 · 끝난 일; detail reads the result first, then the instruction, with delegation, environment and run history in a rail only when they exist |
| Conversation | Continuous transcript, tool trails, anchored composer, scoped model choice |
| 프로젝트 | One project as a place: one bar (name, who carries it, folder, tabs, 일 맡기기), then 대화 · 맡긴 일 (what waits on the owner first) · 문서 (index beside the open document) · 목표, with 자동 활동 · 승인 규칙 · 성과와 비용 · 변경 기록 kept under 설정 |
| 목표 | Team and per-project directions with their 이정표 lines, grouped by project |
| 설정 | Ghost settings, models, devices, schedules, host, display, desktop avatar (Mac app) |

Follow `docs/pdc-adoption.md` for the user document plane.
