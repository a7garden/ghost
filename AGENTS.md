# Ghost repository guidance

## Execution architecture

Read [the architecture](docs/architecture.md) before changing Host execution. Ghost runs all conversations in one Bun process on Pi Durable. Submit each wake with a deterministic ID, journal effects before I/O without replaying them, and do not journal reads. Capability is the intersection of conversation kind, Ghost tool permissions and integration grants.

There is one live Ghost. Historical executor IDs are provenance, never an execution target or a source of grants. A child Work narrows its parent's authority. Autonomous wakes can read permitted sources and keep internal notes; only owner turns and approved Activities can admit effect-capable Work. Review is a separate read-only conversation bound to the current evidence attempt. The Ghost can edit its own persona only on request in unscoped owner chat. Local observations belong in searchable memory; use `capability_request` for missing grants.

The iPhone app must support direct conversation, delegation, approval, results and reconnect without Telegram, Slack or another messenger. It is a native shell (pairing, Keychain, notifications) around the same Host-served web UI the Mac uses, so desktop features reach the phone as they ship. A paired device has owner-equivalent capability except device management (owner decision 2026-11-09): only the owner starts pairing, renames devices or revokes other devices; a device may revoke itself.

## Product scope

When defining or changing instructions for Ghosts or coding roles, use the [Ghost agent guidance](docs/agent-conduct.md#지침을-어디에-둘까) to choose the owning layer. Do not copy global instructions into individual personas.

[The product concept](docs/concept.md) defines Ghost: one entry directly into conversation, with work in independently resumable sessions. Use a skill for a procedure and a child Work for an independent deliverable. See [current goals and scope](docs/current-priorities.md) for acceptance boundaries; dated plans are historical evidence.

Use **맡긴 일** for work assigned to Ghost. Keep execution time limits, durable scheduling, work resumption, and completion notifications. There is no personal planner or calendar.

Conversations, work, goals, decisions and standing activities may belong to a **프로젝트** (`Scope` in code and API; `Space` survives only in legacy data and migrations). A project groups paths, a PDC vault, context and limits and grants no authority. Unscoped conversations, work and goals stay valid.

## Local operations

- For changes under `apps/ghost-ui/`, read [the UI instructions](apps/ghost-ui/AGENTS.md) for the app's verification steps.
- Use `~/Workspace/Projects/ghost` on `main` as the canonical checkout. For repository maintenance, follow the [worktree and branch cleanup procedure](docs/local-operations.md#워크트리와-브랜치-정리). Ghost-owned worktrees are not temporary development checkouts.
- Keep one operating Host for the production state root. It runs as the launchd service from `ghost service install`; the desktop app only connects to it. Development and tests always use a separate state root (`GHOST_ROOT`) and port; the host refuses to open a pre-Bun state root in place.
- Verify the process path, listener and state root before operating on a Host. Close test apps and servers when done.
- Deploy every verified implementation change to the installed production Mac app in the same task under the owner's standing authorization. Follow the [release, update and installed-app checks](docs/local-operations.md#개발-변경의-자동-운영-반영). Documentation-only changes with no runtime effect do not require a release.

## Durable user documents

- The Ghost document plane is PDC 2. New documents use `pdc-markdown/1` by default or `pdc-html/1` when authored HTML structure matters.
- Before changing durable document storage, discovery, parsing, rendering, linking, editing, indexing, or migration, read the personal `portable-document-contract` skill and follow [the Ghost PDC adoption plan](docs/pdc-adoption.md).
- PDC 1 Djot and HTML remain readable legacy inputs. Do not rewrite them in place or bulk-convert any existing document. Migration requires a separate target, verified backup, a loss report, and explicit owner approval.
- Repository documentation, prompts, logs, generated previews, and database-only records are outside PDC unless explicitly promoted into the shared document plane.
