# Ghost repository guidance

## Execution architecture

Read [the architecture](docs/architecture.md) before changing Host execution. Ghost runs all conversations in one Bun process on Pi Durable. Submit each wake with a deterministic ID, journal effects before I/O without replaying them, and do not journal reads. Capability is the intersection of conversation kind, Ghost tool permissions and integration grants.

Every Ghost has its own durable identity and tool allow-list. The fixed main Ghost is the entry point. Only the active main gets tools to manage packages and other Ghosts. These tools are available outside projects, in direct conversations and wakes not bound to a decision. A Ghost can edit only its own persona when asked in unscoped owner chat. The owner's or paired device's authority over the main's other settings, tools and PC execution is unchanged; the main designation is not reassignable. Installed Ghosts delegate only to themselves or the main and do not get system configuration tools by default. Every Ghost can maintain its own adaptation notes separately from its persona and use `capability_request` to ask the main or the owner for missing capabilities.

The iPhone app must support direct conversation, delegation, approval, results and reconnect without Telegram, Slack or another messenger. It is a native shell (pairing, Keychain, notifications) around the same Host-served web UI the Mac uses, so desktop features reach the phone as they ship. A paired device has owner-equivalent capability except device management (owner decision 2026-11-09): only the owner starts pairing, renames devices or revokes other devices; a device may revoke itself.

## Product scope

When defining or changing instructions for Ghosts or coding roles, use the [Ghost agent guidance](docs/agent-conduct.md#지침을-어디에-둘까) to choose the owning layer. Do not copy global instructions into individual personas.

[The product concept](docs/concept.md) defines Ghost: one app with the fixed main as its default entry, plus installed Ghost extensions the owner can open directly or the main can delegate to. A **package** defines persona, look, tools, skills and model and PC-execution hints; installing one grants no new project or PC authority on its own. Use a skill for a different procedure within the same way of working. See [current goals and scope](docs/current-priorities.md) for acceptance boundaries; dated migration plans are historical evidence.

Use **맡긴 일** for work assigned to Ghost. Keep execution time limits, durable scheduling, work resumption, and completion notifications. There is no personal planner or calendar.

Conversations, work, goals, decisions and standing activities may belong to a **프로젝트** (`Scope` in code and API; `Space` survives only in legacy data and migrations). A project groups paths, a PDC vault, context and limits and grants no authority. It does not belong to a Ghost: each conversation or work item has its own Ghost, and the sidebar lists projects and Ghosts separately. Unscoped conversations, work and goals stay valid.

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
