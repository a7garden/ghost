# Ghost architecture

Ghost Host is one Bun process. It owns one state root, runs one Ghost's independent conversations on Pi Durable, and serves the Mac app, the web UI and the iPhone over one HTTP API.

The [single-Ghost cutover](#single-ghost-cutover) supersedes the historical multi-actor topology described below. Existing `ghost_id` and policy/grant bindings in stored records are not rewritten.

```mermaid
flowchart LR
  subgraph clients[Clients]
    mac[Mac app · Tauri]
    web[Web UI]
    ios[iPhone]
  end
  subgraph host[ghost · Bun process]
    api[api · HTTP + SSE]
    core[core · commands, rules, events]
    ledger[(ledger.db)]
    engine[engine · Pi Durable]
    pi[(pi.db)]
    tools[tools]
    sandbox[ExecutionEnv · per Work]
    mem[(memory.db · Host memory)]
  end
  docs[PDC vaults]
  models[Model providers]
  clock[Host clock]
  accounts[Service APIs · GitHub / Gitea · IMAP / SMTP]
  vm[Apple container · lazy]
  pc[Mac filesystem / shell · explicit grant]
  clients --> api --> core --> ledger
  core <--> engine --> pi
  engine --> tools --> core
  tools --> sandbox
  sandbox --> vm
  sandbox --> pc
  clock --> core
  accounts --> core
  tools --> accounts
  tools --> mem
  tools --> docs
  engine --> models
```

## Principles

1. **One conversation Host.** Host, conversation engine and device API run in one Bun process. Types are shared with the UI through `packages/ghost-contract`. A separate, on-demand PTY process owns owner-opened shells, not Ghost state or model executions.
2. **One Host per root.** `ledger.db` holds Ghosts, work, decisions and effects; Pi Durable owns conversations and tasks in `pi.db`; Host-owned `memory.db` holds memory files, revisions, operation receipts, indexed transcript text and consolidation runs. Before stores open, the Host holds a SQLite exclusive transaction on `lock.db` for its lifetime. Root aliases share the same lock; process death releases it. Backups freeze and snapshot all durable databases.
3. **Every model wake has a durable identity.** Owner messages, child results, owner decisions, schedule fires, admitted activity runs and review feedback are Pi submissions to a conversation with a deterministic `requestId`. Pi's request-ID idempotency removes duplicate wakes after a crash. There is no outbox, mailbox or delivery-receipt table. Activity-root results remain passive Work history and notifications, not new direct model turns.
4. **Capability by construction.** Conversation kind, the Ghost's current tool allow-list, Work and Scope restrictions, integration grants and policy intersect. Projects associate paths, a PDC vault and context; they do not own a Ghost or grant PC access. Rules classify effects and are rechecked at execution. A direct conversation cannot acquire a Work environment; a work conversation cannot create root work. Tools authorize from the current ledger, never from model arguments or a cached configuration.
5. **Effects are journaled, never replayed.** An effect records `pending` before I/O and `done` afterward. An interrupted inspectable internal effect is returned as uncertain for the Ghost to inspect; an outside effect becomes `unknown`, blocks the Work and requires owner reconciliation. A workspace shell has network egress and is an outside effect; a network-disabled container shell can be inspectable. Pi tool tasks use unsafe replay protection. Execution binds a receipt to the Work attempt and tool call, and rechecks current authorization before I/O.
6. **Reads are free; commands have durable identities.** Read endpoints are never journaled. Synchronous command mutations, events and the success receipt commit together; engine follow-ups start only after that commit. Async commands reserve their principal and command digest before I/O, then use Pi admission IDs, recoverable decision follow-ups or the effect journal. An unknown external result is not a success receipt and is never repeated automatically. Pending request identities are not pruned; completed receipts are retained for 30 days. Receipts contain small outcomes, never command bodies or credentials.
7. **Plain tables, one change feed.** Every ledger mutation appends an `events` row in the same transaction. Clients get a snapshot, then the event stream. No event sourcing, no generic key-value table.

## Single Ghost cutover

- UI `/` opens the existing default direct conversation. `/conversations` lists live and archived conversation records. Legacy `/ghosts/:id` paths resolve archived transcripts or redirect to the existing live conversation. New conversation, Work and schedule commands may omit the legacy identity field; a historical ID is refused as a live target.
- Serve archives all non-default identities before resuming Pi. It pauses their schedules and activities, stops live Work trees that require those identities, closes unexecuted old approvals, and keeps uncertain effects for owner reconciliation. It never copies grants, credentials, memories or histories to the live identity. The storage fingerprint changes so an older binary cannot automatically bring those runtime paths back.
- Autonomous wake tools are filtered at model configuration and again at execution, including previously configured calls. Wakes can read approved sources, keep internal notes and schedule another look. An approved Activity uses its existing bound Work and policy; the wake cannot create a Work or execute an effect. Owner and paired-device authority is unchanged.
- `delegate` creates an independent child Work without an assignee parameter; inherited constraints continue to apply. Review uses a distinct read-only Pi conversation ID derived from the Work's evidence fingerprint. A verdict must come from the session for that evidence attempt. Restart reuses the same review; new evidence gets a fresh context. Existing deterministic effect receipts and mandatory owner approvals remain in force.

## Repository layout

```
package.json               Bun workspace root
packages/ghost-contract/   entity, command and event schemas (TypeBox) + TS types
apps/ghost-host/           the ghost process
  src/main.ts              CLI: serve | import | backup | doctor | version | service install
  src/config.ts            typed config: state root, ports, sandbox and integrations
  src/ledger/              bun:sqlite schema, migrations, repositories, events
  src/core/                commands → rules → ledger writes → engine effects
  src/engine/              Pi harness, agent instructions, conversation kinds
  src/tools/               model tools grouped by capability
  src/sandbox/             ExecutionEnv: Apple container, explicit PC, confined workspace
  src/integrations/        pdc, browser, source connections, push, providers
  src/memory/              Host-owned consolidation and durable model wake bridge
  src/stores/memory.ts     embedded SQLite memory, revisions and Korean-aware FTS
  src/update/              release check, signed install, launcher and LaunchAgent
  src/api/                 Bun.serve routes, auth, pairing, SSE
  src/import/              one-shot importer from a legacy state root
  test/                    bun test
apps/ghost-ui/             React web UI, served by the host and embedded by the Mac app
apps/ghost-desktop/        Tauri shell: a client of the running Host, never its owner
apps/ghost-ios/            SwiftUI app
apps/ghost-voice-server/   local STT/TTS adapter for the local call engine (voice-calls.md)
scripts/release.ts         build, sign and publish a GitHub Release
docs/
```

## Domain

| Concept | Meaning |
| --- | --- |
| Ghost | A durable identity with persona, model defaults, tools, skills and private memory. The main is the default entry. Installed Ghosts are extensions in the same Host, available either directly or by delegation. Deletion leaves a tombstone so earlier conversations and Work retain their author. |
| Conversation | A Pi conversation bound to a Ghost. A direct conversation may also be fixed to one project, with any number of independent conversations in that project. Work, independent review and isolated wakes have their own authority and context. |
| Work | 맡긴 일. A node in a responsibility tree with brief, acceptance, execution target, optional Scope and document attachments, optional model slot and retry slot, result and verdict. Delegation may go to the same or another Ghost. |
| Decision | Something only the owner can settle: approve an effect (a host command, a browser action or a card fill), answer a question (including a vault secure form or a browser handoff), accept a result, approve a document proposal, reconcile an unknown outside effect. `ask_owner` opens at most one ordinary unanswered question per conversation. Structured requests and effect approvals have separate flows. Owners and paired devices can close obsolete non-Work questions without answering or waking the Ghost (`decision.dismiss_question`); the record stays in history. When a Work settles through a verdict, its ordinary questions are withdrawn without answering. Reversible decisions (a question with a recommended answer, a new document page, a Mac command without loss, an activity that cannot send or touch the PC, a result acceptance whose card carries the result report and the acceptance criteria — owner decision 2026-11-12) carry `proposal.review`: the main Ghost looks over every other Ghost's decision first (not vault forms, browser handoffs or outside reconciliations), may settle the reversible ones for the owner — for a result acceptance, only after checking the report against its criteria — and leaves its view on the rest, and after the owner's wait (settings, default 30 minutes, per-Ghost opt-out) the Host takes the recommendation; the clock never accepts a result on silence, and sending, spending, card entry and deletion always wait for the owner. |
| Effect | One external side effect of a tool call (shell, file write, publish, browser mutation, document proposal). Built-in memory writes are transactional Host state, not external effects. |
| Artifact | Published bytes, addressed by SHA-256, attached to a Work result. Avatar images are artifacts too. |
| Schedule | A timed submission into a conversation (wake, follow-up, reminder the owner asked for). |
| AutonomyPlan | A Ghost's self-directed drive: on/off, next look, intent, watched Scopes, last wake and today's count. Kept in `settings` (`autonomy:<ghostId>`). |
| Goal | 목표. A team-wide or Scope-associated direction with boundaries and an optional signal; it grants no authority. Milestones and goals are kept in settings. |
| Milestone | 이정표. One step on a goal's line: hypothesis, the evidence that finishes it, linked root Works, and an outcome (evidence when done, reason when dropped). Planned, active, done or dropped. |
| Activity | A standing rule with a schedule, Scope commit, generic connection poll, PR or mail source, plus instructions, execution and limits. A source admission starts a fresh bounded Work. |
| ActivityRun | Durable source/admission identity, linked Work, status, deduplication and follow-up state. Oversized mail is an explicit skipped run, never a successful analysis. |
| Connection | A named service account with catalog identity/icon, endpoint and credential epoch. GitHub/Gitea and IMAP/SMTP retain their source adapters; API connections bind an authentication header, identity probe and explicit Ghost grants. Secrets stay outside the ledger. |
| Notification | Something the owner should see: decision needed, Work finished or failed. Pushed to devices. One item reaches the owner once: a decision the main Ghost may settle alerts the owner only when the main leaves it to them or has not settled it five minutes after it opened; a decision the main settles is one notice with its reason, and a result it accepts or sends back is told only by the Work's own done or failed notice (2026-11-12). |
| Device | A paired iPhone; it runs the same web UI with its paired token and has owner-equivalent capability except device management: only the owner starts pairing, renames devices or revokes *other* devices, while a device may revoke itself. Its alert preferences live in the `settings` table keyed per device and filter only its own pushes. |
| Scope | A project in the UI: paths, an optional PDC vault, context attachments, state and limits. Legacy Space IDs and document locations are preserved. A Scope assigns no Ghost; each conversation, Work and automatic activity names its own executor. |
| Avatar | A named sprite design whose image is an artifact; a Ghost's look is an avatar plus colors. |
| Execution environment | A Work normally gets a macOS Seatbelt workspace and an isolated worktree when applicable. Apple container and explicit Mac execution are alternatives. The container is for task isolation, not a prerequisite for ordinary Work. |
| Model slot | An owner-configured name for a model and fallbacks, selectable by Work and review; the name carries no hard-coded quality claim. |
| Policy rule | An owner-configured allow, deny or review decision for a classified effect. Live grants and Scope restrictions still apply; rules cannot grant themselves wider authority. |
| MCP server | A configured tool source. Tools are discovered lazily, intersected with live grants, and treated as writes unless the owner designates them as reads. |

### Work state machine

```mermaid
stateDiagram-v2
  [*] --> queued
  queued --> running: engine starts work conversation
  running --> waiting: delegated children, owner decision or outgoing question pending
  waiting --> running: child settled / decision resolved / answer received
  running --> verifying: complete(result)
  verifying --> done: verdict pass
  verifying --> running: verdict revise (≤ 2 revisions)
  verifying --> failed: verdict fail
  running --> blocked: unknown effect
  blocked --> running: owner reconciles
  queued --> cancelled
  running --> cancelled
  waiting --> cancelled
  blocked --> cancelled
  running --> failed: deadline or error
  waiting --> failed: deadline
  done --> [*]
  failed --> [*]
  cancelled --> [*]
```

- Cancelling a Work cancels its live descendants first and aborts their conversations.
- `revise` re-submits the verdict feedback into the same work conversation: reasons, the reviewer's evidence and the scope the revision must stay inside.
- A settled child submits its result and revision history to the bound parent. An ordinary root reports immediately to its origin direct conversation. When the current main is elsewhere, its next bounded team look is brought forward, coalescing outcomes rather than starting a new unmetered direct turn for every result. Unknown-effect blockers prompt the same status look; reconciliation remains owner-only. An Activity root records its result and notification without a new direct model turn or proactive team wake; otherwise a scoped Activity could regain a direct conversation's broader PC authority.
- `ask_parent` asks the delegating Work; `ask_peer` asks another active Ghost's running/waiting Work in the same root. Both store a `work_questions` row and wait for `answer_question`. `work_status` supplies same-root participant addresses. Pending-question cycles are refused; a recipient that settles or cannot answer releases the requester through a recoverable cancellation notice. Questions do not change responsibility, acceptance or execution authority.
- The owner can edit a live Work (brief, acceptance, deadline). An edit bumps `revision` and is submitted to the work conversation as steering.

### Collaboration structure and research

Owner decision 2026-11-10: the main connects one team; it is not a mandatory relay between independently identifiable Ghosts.

```mermaid
flowchart LR
  owner[Owner] --> main[Main · goals and team adjustment]
  main --> root[Work · accountable lead]
  root --> a[Peer A · deliverable]
  root --> b[Peer B · deliverable]
  a <-->|Bounded questions| b
  root -->|Verified outcome or blocker| main
```

Responsibility stays a tree; information can cross it through sparse, task-local question links. Any direct Ghost can already request another Ghost's work with `work_create(ghost_id)`; any Work can delegate. A clarification needs neither a new Work nor a main round trip. Ordinary roots admit at most 32 Work nodes in total; approved Activity roots keep their stricter 16-node limit. Depth, live-child, question and deadline bounds still apply.

The current active main sees team-wide Work status through `work_list`/`work_inspect` and its autonomous wake context. Its direct-only `work_steer` sends advice into a live ordinary Work; it cannot change acceptance, execution, grants or deadlines, restart a terminal Work, settle unknown effects, or rewrite an approved Activity. Other Ghosts retain their existing visibility. No shared transcript dump, all-to-all broadcast, generic graph executor or second scheduler is introduced.

Cross-team feedback reuses `Autonomy`'s durable plan and Pi admission: one pending wake keeps its identity, changes are coalesced, and changes arriving after its context was prepared remain due for another bounded look. The main's enabled state, duty clock, daily 12-wake and team concurrent-two limits still apply. Ordinary roots still report to their original conversation, including initiative roots. Exhausting the proactive budget delays the main's next look; it does not erase Work history, stop an already requested Work or suppress owner completion/failure cards. These bounds apply to the new coordinator wake channel, not a global token budget or a new limit on existing requester continuations.

| Primary source | Applicable evidence | Decision and limit |
| --- | --- | --- |
| [Towards a Science of Scaling Agent Systems, v3](https://arxiv.org/abs/2512.08296), §§3–4, 2026 | Controlled comparison of five topologies across six agentic benchmarks: gains depend on decomposability; coordination can hurt sequential tasks. | Do simple work in one locus; split independent deliverables or needed specialties. Its fitted thresholds and benchmark gains are not Ghost production constants. |
| [MAST](https://arxiv.org/abs/2503.13657), §4 and Appendix H, NeurIPS 2025 | Missing clarification, information withholding, unclear termination and inadequate verification recur across frameworks. | Addressed questions, explicit requester/recipient, recoverable waits and existing objective-based acceptance. Failure taxonomy is useful; interventions are not a reliability guarantee. |
| [AgentPrune](https://arxiv.org/abs/2410.02506), §§2–3, ICLR 2025; [G-Designer](https://arxiv.org/abs/2410.11782), §5, ICML 2025 | Dense communication has redundant edges; useful topology varies with the task. | Add a link when information is needed, not a permanent mesh. Their QA/function-level results do not justify a learned topology service or predict long-running Ghost performance. |
| [Magentic-One](https://arxiv.org/abs/2411.04468), §4, 2024 | Separate objective/progress tracking, loop detection and corrective planning. | Keep the Work ledger and main's goal-level adjustment. Do not copy forced context resets, a centralized speak-next loop or replay external effects. |
| [Anthropic Research production report](https://www.anthropic.com/research/multi-agent-research-system), 2025 | Precise delegation, artifacts by reference, resumable execution; coordination overhead and dependency bottlenecks. | Reuse durable submissions and artifacts, not transcripts or a new transport. Proprietary research-evaluation improvements are not evidence of Ghost gains. |

Acceptance measures final task outcomes, not message counts: two non-main Ghosts must exchange useful information without main routing, the requester must resume, and checks/review/owner acceptance must still judge the result. Crash deduplication, question cancellation/cycles, cross-root refusal, live main-role checks and the Activity-to-direct boundary are separate behavioral checks. Real-model and installed-release evidence belongs in [local operations](local-operations.md).

### Verification

`complete` moves a Work to `verifying`. The verdict comes from the first applicable source:

1. **Checks.** If the acceptance spec has deterministic `checks` (`artifact_sha256`, `artifact_contains`, `command_exit_zero`, `command_stdout`), the host evaluates them against reopened artifact bytes and recorded effect results. A root Work's checks come only from the owner and decide the verdict. A child's checks come from the Ghost that delegated it and gate review: failing checks revise the child without a review conversation, passing checks continue to review.
2. **Review.** Otherwise (or after a child's checks pass) a `review` conversation judges the result with read-only artifact and effect tools and returns `pass | revise | fail` with reasons, optional evidence and an optional revision scope. The reviewer is the one the spec names (a Ghost or a model); for a delegated child without one, it is the Ghost that delegated it.
3. **Host.** A root without checks or a reviewer is automatically accepted only when no Work in its tree uses explicit PC execution and every recorded effect is a settled shell call whose policy receipt proves that it belongs to that Work's workspace and cannot reach the network. The owner still sees the finished Work and its notice. Missing effect evidence does not qualify for automatic acceptance.
4. **Owner.** Any other root Work without checks or a reviewer (PC execution, mail, documents, browser, desktop, `code_run`) opens an `accept_result` decision. The main Ghost may settle it for the owner (owner decision 2026-11-12) when the card carries the result report and the acceptance criteria: it settles only after checking the report against them. Without that evidence, or for the main's own Work, the owner decides, and the clock never accepts a result on silence.

A completion claim alone never accepts a Work that could have changed something the owner owns.

`complete.artifacts` explicitly lists the exact published filenames (`[]` for no files). Scratch files and filenames mentioned only in prose are not attached automatically. Reviewers start with `evidence_read {}` for the bound Work's recorded reads; optional `child_work_id` may name only its descendants. Recorded observations are paged and bounded, not fetched again from external sources.

### Self-directed drive

Owner decision 2026-11-10: Ghosts are always on. A fixed timetable is not autonomy; each Ghost decides when it looks at its work again and what to do then.

- Every active Ghost can use `plan_next {after_minutes | at, intent, watch_scope_ids?}` to plan a look and watch project commits. Plans live in `settings` keys `autonomy:<ghostId>`.
- `core/autonomy.ts` records a deterministic pending wake before submission. The engine submits it to a fresh isolated conversation with its Scope and source context; recovery resubmits the same request ID. A pending wake is not an owner direct-conversation turn.
- The Ghost decides: research, a document proposal, a self-started Work for itself or a teammate (`work_create` `initiative: true`, judged by the starting Ghost, the main Ghost or a model review instead of an owner acceptance), a message to the owner, or nothing. When the run ends, its final non-empty reply is a `message` notification (the speak-first path) unless it is exactly `[quiet]`; narration before tools never notifies, owner input during the run cancels it, and the UI hides `[quiet]` replies. Ending without a new plan leaves the Host's fallback: look again 24 hours after admission.
- Since 2026-11-21 a self-started Work never gets the owner's PC: `work_create` with `initiative: true` and `execution.kind: "host"` is refused before any grant is considered, so autonomous judgment observes, researches, drafts and proposes, and a change to the owner's repositories or Mac starts only when the owner hands it over. Review conversations receive the Work's "Done when" criteria and the boundaries of the owner's open goals, and judge only against them.
- Since 2026-11-21 (owner: "with no goal, only propose one; and that cheonggye again"): without an active owner goal, `work_create` with `initiative: true` is refused (a replay of an existing Work is untouched), and the wake prompt says so: start no Work of your own, propose at most one goal with its reason (`goal_propose`, the owner decides) or reply `[quiet]`. Work the owner hands over is never affected. Before this, an idle main filled the gap with whatever looked most blocked and started its own investigations.
- Also 2026-11-21: with no open owner goal and nothing of the Ghost's in flight, a plan's own clock does not wake it. The due plan is moved a day on and its intent text is dropped, so a stale intent cannot return when a goal appears. A wake still happens for a change in a watched project, a plan the main set, or any live Work of the Ghost. First look offsets and daily limits are unchanged.
- Daily and concurrent wake limits are configurable; watched-project wakes retain their spacing, and first plans are spread over two hours. A refused submission without a model or credential retries after six hours.

### Team goals

Owner decision 2026-11-11: a goal is a far direction for the whole team, not a target to run at. It anchors self-directed wakes so they keep a stable reference, and the line under it records which paths were tried and why they ended.

- The owner writes a goal (`goal.create`) or adopts a proposal. Goals may belong to a Scope; a proposal still needs owner adoption. Closing a goal drops its planned and active milestones.
- A goal belongs to the whole team (`scopeId: null`) or to one project; the scope is fixed at creation. The open-goal cap `openGoals` counts per owner (the team, or one project) and reads the project's own limits before the global ones. A wake for a project carries that project's goals, and unscoped wakes carry the team-wide ones; a Work's instructions carry the boundaries of every open team-wide goal and of its own project's goals. The UI shows goals on the 목표 screen grouped by project and each project's goals under its own 목표 tab.
- The main keeps each active goal's line: `milestone_plan {goal_id, title, hypothesis, exit}` (at most four planned), `milestone_update {milestone_id, active|done|dropped, outcome?}` (at most two active; done requires a linked Work in state `done` plus the evidence; dropped requires the reason). Ids derive from the tool call, so a replay finds its milestone. `goal_list` reads the whole set. `work_create.milestone_id` links a new root Work to an active milestone of an active goal; the check runs before the Work exists. The owner settles any planned or active milestone with `milestone.update` without a linked Work.
- No scheduler of its own. Every self-directed wake carries the open goals: boundaries, reference signal, the last three ended milestones with their outcomes, active milestones with their ids and linked-Work counts, and the next two planned. A new owner goal pulls the current main's next look forward through the same admission gates as a team change. A Work linked to a milestone, delegated children included, gets the goal's boundaries in its instructions.
- A goal executes nothing and owns no Work tree; Works stay the execution unit. Goals and milestones are stored in settings and exposed through the snapshot and events.
- Evidence behind the limits: goals stay outside the conversation and re-enter every wake because agents drift from in-context goals as context grows ([goal drift](https://arxiv.org/abs/2505.02709)); no target or deadline because numeric pressure near a goal produced deception and skipped refunds ([Vending-Bench](https://andonlabs.com/blog/fable5-vending-bench)) and a same-model OKR manager did not help ([Project Vend 2](https://www.anthropic.com/research/project-vend-2)); milestones plan only the near road because as-needed decomposition beat upfront plans ([ADaPT](https://arxiv.org/abs/2311.05772)); completion needs an accepted Work because self-reported success was inflated in open-ended runs ([AI Village](https://aivillageblog.substack.com/p/what-we-learned-2025)) and agents declare victory early ([Anthropic long-running harness](https://www.anthropic.com/engineering/effective-harnesses-for-long-running-agents)). These studies do not measure Ghost; installed-release behavior belongs in local operations.

### Standing activities

- The Host scheduler checks clocks and source metadata. Schedule, Scope commit and generic connection polling can start a fresh scoped Work; existing PR and mail source adapters remain available.
- Admission atomically records a deterministic ActivityRun and Work. Retries find the same run; a source cursor advances only after every returned item is admitted or durably accounted for. Daily/concurrent limits defer remaining items without losing them. Waiting roots occupy concurrent slots; each run's whole delegation tree is bounded to 16 Work nodes.
- Clock/deadline processing and source I/O use separate lanes. One slow poll cannot hold scheduled wakes or Work deadlines. `tickSources` owns its shared source lane; callers must not wrap it in that same lane.
- `activity_next_check` permits one owner-policy-bounded future check, expressed as relative seconds or an absolute timestamp. The Host computes relative time; a follow-up carries the reason/baseline into a fresh Work. Rules and pending checks persist across restart.
- Pausing prevents new runs; stopping also cancels live descendants and processes. Rule/account authority changes invalidate obsolete run trees. Three consecutive genuine failures pause the rule and notify once. Successful no-change reports may be quiet only when the run tree performed no mutation; failures and meaningful changes remain visible.
- PR polling reads bounded metadata; `activity_read` fetches the bound diff/comments. Pagination refuses incomplete coverage beyond its safety cap instead of silently skipping records. IMAP uses read-only mailbox access and `BODY.PEEK`; mail above 2 MiB is recorded as skipped with an owner notice, without downloading its body or charging a model run.
- `activity_action` can only comment on the bound PR or reply to the source message's mailbox. Its deny/approval/allow policy covers those connector replies, not arbitrary browser or PC actions. Approval presents the recipient/target and full bounded body; uncertain POST/SMTP outcomes are not replayed. Browser/vault retain their independent grants and approval rules.
- Account credentials are mode-0600 files under `secrets/connections/`; ledger/events contain metadata and credential epochs, never values. OAuth client configuration and refresh grants stay under `secrets/connection-oauth/`. Endpoint/credential replacement first disconnects old authority and cancels obsolete runs. Display-only changes preserve authority; API Ghost-grant edits preserve credentials and renewal but revoke obsolete requests and approvals. OAuth access rotation preserves source cursor/target signing keys. Source text is untrusted user/tool data, never static system instructions.

The design follows the useful boundary in [Manus automations](https://manus.im/docs/automations.md): explicit sources, conditions, schedules, test runs, history and pause. [Manus cloud computers vs Studio](https://manus.im/docs/introduction/quickstart.md) also separates remote execution from deliberate local-PC access. Neither requires one permanently running VM or an always-prompting model per Ghost.

#### Connecting services

The account picker names services, not protocols. Mail presets supply TLS IMAP/SMTP endpoints; custom servers remain under advanced settings. Storing a credential is distinct from passing an authentication check.

Google, Outlook, X, Notion and Slack offer OAuth login after a client application is configured. A catalog tile is not evidence that Ghost owns a vendor-approved client ID. Setup exposes the exact callback URI, client ID and write-only secret (Google/Outlook/Notion/Slack require it; public X PKCE may omit it). Slack needs an HTTPS callback. Each login adds an independent account. Google grants profile/email identity and explicitly selected read-only Drive access, not Gmail. Outlook uses delegated IMAP/SMTP OAuth; Gmail app passwords remain a separate mail preset.

Other services can be registered through Ghost-assisted setup. Login, CAPTCHA, passkeys and two-factor checks use browser handoff. The Host captures issued keys from an exact HTTPS issuer input/textarea or granted vault item, never through model arguments or chat. A unique CSS selector avoids observing a newly issued key; proposal preflight atomically captures and protects it from browser output before approval. Confirmation names the endpoint and issuer, which may differ for developer consoles. Approved registration saves and then tests authentication; a failed probe never claims readiness. API use requires both `connection_request` and live account grants. Reads remain unjournaled; writes require an owner-confirmed effect and live authorization. Slack RPC GET is a read only for explicitly known read methods. API accounts are not PR activity sources. OAuth code exchanges are journaled before network I/O; refresh writes a durable pending marker before sending and never resends an uncertain rotating grant.

Authentication probes wait for earlier account writes, then release the account lane before OAuth refresh and I/O. Browser credential protection survives owner handoff until the conversation's browser session is explicitly closed. Account registration is outside an automatic activity's standing delegation.

Sources: [Google OAuth](https://developers.google.com/identity/protocols/oauth2/web-server), [Microsoft mail OAuth](https://learn.microsoft.com/en-us/exchange/client-developer/legacy-protocols/how-to-authenticate-an-imap-pop-smtp-application-by-using-oauth), [X PKCE](https://docs.x.com/fundamentals/authentication/oauth-2-0/authorization-code), [Notion authorization](https://developers.notion.com/guides/authorization/overview), [Slack OAuth](https://docs.slack.dev/reference/methods/oauth.v2.access). Mail presets: [Apple](https://support.apple.com/en-us/102525), [Gmail](https://developers.google.com/workspace/gmail/imap/imap-smtp), [Yahoo](https://help.yahoo.com/kb/SLN4075.html), [Naver](https://help.naver.com/service/30029/contents/21344?lang=ko), [Daum](https://cs.daum.net/faq/service/43/category/9234/detail/30863).


### Restart

Every follow-up after a ledger commit is idempotent, and startup replays whatever a crash may have cut off:

- `pending` effects the Ghost can inspect are handed back to it as uncertain (2026-11-21, owner: "it ran a command, so it checks whether it worked; why ask me"): everything on the Ghost's own side, meaning the workspace, scope paths, the Mac and the document vault, shell lines and `code_run` included, because the Ghost checks a file, `git status` or `git ls-remote` as easily as the owner could. The result is `done` with a note to check read-only and never re-run the call. Only outside effects the owner alone can see (`OWNER_CONFIRMS`: mail, services, purchases, clicks) and Host API commands become `unknown`, block their Work and wait for the owner to reconcile. Open reconciliation cards for inspectable effects are cancelled and handed back at startup.
- Resolved decisions without a recorded follow-up are followed up again (answers, verdicts, effect notices). An approved document write is itself a journaled effect, so it is never written twice.
- Pending reversible decisions without review metadata (opened before reviews existed, or whose main-review wake was lost to a crash or a failed admission) get their review re-derived at startup and every 30 seconds, keeping the original opening time, deadline and per-Ghost opt-out. The main Ghost's review is resubmitted with the deterministic request id `decision-review:<id>` until it leaves its note, so retries never stack wakes. Owner-only decisions and document edits stay with the owner.
- Settled Work without a recorded report reports again (deterministic request id, deterministic notification id).
- A running Work whose conversation is idle gets one wake, keyed by the Work's last change, so repeated restarts do not stack wakes.
- Schedules submit before they advance.
- Tools that create rows (`work_create`, `delegate`, `schedule_create`, `ask_owner`, `ask_parent`, `document_propose`, `vault_request`, `browser_propose`, `browser_handoff`) derive the row id from the tool call, so a call Pi replays finds its row. Parent questions and answers that were recorded but not yet submitted are submitted again with their deterministic request ids.

An owner terminal keeps its shell, running jobs and bounded output in a detached process for its state root. A Host replacement reconnects over a private Unix socket with a separate capability in the runtime directory, inaccessible to confined commands. The owner HTTP/WebSocket API remains the only app entry point. Input is never resent on reconnect. No terminal process is restored after macOS or the PTY process stops.

### Releases and updates

The Host runs as a launchd service (`ghost service install`); the Mac app only connects to it through `host.json` and never starts or stops it. The Host owns its own updates, so a shell, a browser tab and the iPhone all see one update state.

- `scripts/release.ts --publish` builds on the owner's Mac after the checks pass: the Host as a Developer ID-signed `Ghost Host.app` (`dev.projectoxi.ghost.host`) with its repository, commit and update key compiled in, the UI, pinned `agent-browser` and Obscura with a per-file `release.json`, the Tauri shell's updater bundle, and `ghost-release.json` signed with the minisign key `~/.tauri/ghost.key`. Before publishing it runs the Host's own signature, archive and file checks on what it built, refuses a version that is not newer than the latest Release, and uploads a draft that becomes the latest Release only once every asset is there.
- macOS privacy (TCC) records a bare executable by its path, so each release used to be a new identity: every grant was asked again and System Settings gained another `ghost` row per update. A bundle is recorded by identifier and team, so the owner's answer survives updates. `releases/<name>/ghost` is a shell shim that execs `Ghost Host.app/Contents/MacOS/ghost`; the launcher, the CLI link and older updaters keep using it. The serving Host registers its bundle with Launch Services so Settings can list its grants. Chrome starts through the Host's `exec-responsible`, which disclaims responsibility, so Chrome's own updater and permissions answer to Chrome instead of appearing as Ghost modifying apps.
- The Host checks the latest release hourly (backoff 5 → 60 minutes after failures) with the owner's GitHub token (the repository is private) and verifies the manifest signature against the compiled-in key. Development builds have no repository or key, and a release binary not started by the launcher (`GHOST_SERVICE=launchd`) has nobody to restart it; neither checks nor installs. Damaged update files are logged and ignored; they never stop the Host.
- Nothing installs by itself. 「설치」 downloads the tarball, checks its hash and every file, runs the new `ghost version`, stages `releases/<version>-<commit>`, waits until no conversation is busy and no core lane is active, backs up with a `ghost backup` child process (a busy writer means "not idle yet"), checks idle again, writes `update/pending`, swaps `current` atomically and exits through the normal graceful shutdown; a shutdown that does not finish within 60 seconds exits hard. launchd starts the new release.
- The launcher counts starts while `update/pending` exists. A new Host that has been serving for 60 seconds clears it and records `installed`. After three failed starts the launcher points `current` back at the previous release, but only when the manifest's storage fingerprint (ledger migrations, Pi Durable version, vault format) equals the running one; otherwise it records `failed` and leaves the backup for an owner-approved restore. The fingerprint does not see row-level format changes, so a release that writes values older Hosts reject must change it.
- After that successful startup confirmation, the Host removes older packaged releases, keeping the running release and the immediate predecessor. Failed or rolled-back updates do not prune; data backups and unrecognized entries are untouched.
- The shell updates through the Host: `GET /api/update/shell/latest.json` serves the Tauri updater document for the newest verified release and proxies its signed `Ghost.app.tar.gz`. The shell version (`tauri.conf.json`) moves only when native code changes.
- The iPhone app is a development-signed IPA in the same Release (`manifest.ios`: version, build, sha256). Host-served UI changes reach the phone with the Host; only native changes need it. The app offers it when `ios.build` is above its `CFBundleVersion`; 「설치」 asks the Host for a 15-minute token and hands the shell an `itms-services` URL, which the shell opens only when the manifest URL is its paired Host's `/api/update/ios/manifest.plist`. The manifest and the IPA (sha256-checked against the signed manifest) are served on `publicOrigin` behind that token, because the iOS installer sends no bearer. The Mac app shows the same token page as a QR code for a phone without the new shell. Only devices in the paid team's development profile can install it. The release requires `aps-environment=development` in both the exported app signature and embedded profile; the Host's APNs credentials send alerts through Apple's sandbox endpoint.
- APNs targets retain their first registration time in `settings` (`device.push.since:<deviceId>`). New activations receive only alerts created at or after that time; older cards remain unread in the inbox without a historical push flood. Reopening or rotating a token preserves eligibility; clearing a token or revoking a device removes it. Already-active tokens from before tracking retain their queued alerts. The sender has one in-flight fanout and rechecks each receiver before I/O; a delayed 410 cannot invalidate a replacement token.
- Push previews fit Apple's 4096-byte limit after JSON escaping and UTF-8 encoding. Oversized bodies are shortened at codepoint boundaries; title, notification id and the full inbox record stay unchanged.

## Stores

### `ledger.db`

`bun:sqlite`, WAL, `synchronous = FULL`, `PRAGMA user_version` migrations. Ledger writes are synchronous; a write never awaits. That makes the process the single serialized writer without a global mutex.

| Table | Key | Notes |
| --- | --- | --- |
| `ghosts` | `id` | name, persona, look, model, tools (explicit allow-list), is_default (one), state, direct_conversation_id |
| `conversations` | `id` | fixed ghost_id, kind, work_id, scope_id; title, model, busy; `pi_conversation_id` maps to Pi |
| `works` | `id` | parent_id, root_id, ghost_id, origin_conversation_id, conversation_id, brief, acceptance, state, revision, revisions_used, idle_nudges, deadline_at, result, verdict, reason, revise_history (internal; migration 6), timestamps |
| `work_questions` | `id` | work_id, recipient_work_id, question, answer, state (`pending` / `answered` / `cancelled`), submission markers; migration 6, recipient column generalized in migration 9 without replacing existing questions |
| `decisions` | `id` | kind, ghost_id, conversation_id, work_id, effect_id, title, detail, options, proposal, state, answer |
| `effects` | `id`; unique `(conversation_id, call_id)` | work_id, tool, summary, input_digest, state, result |
| `artifacts` | `(digest, work_id, name)` | media_type, size |
| `schedules` | `id` | ghost_id, conversation_id, prompt, spec, next_at, state |
| `connections` | `id` | validated account metadata/credential epoch JSON; migration 7 |
| `activities` | `id` | validated standing-rule, cursor, defer/failure and follow-up JSON; migration 7 |
| `coding_runs` | `id` | owning Work attempt, effect/call identity, session/pane, branch/base, turn and delivered turn, observation state, frozen report and interruption intent; migration 12 |
| `activity_runs` | `id`; unique `(activity_id, source_key)` | Work link and durable run/deduplication state; migration 7 |
| `notifications` | `id` | kind, ghost/conversation/work/decision refs, title, body, read_at, pushed_at |
| `devices` | `id` | name, token_hash, push token, revoked_at; unused grants column retained for previous-release readability |
| `pairings` | `code_hash` | name, expires_at, device_id; unused grants column retained for previous-release readability |
| `scopes` | `id` | project paths, optional vault, state, attachments and limits; migrated from `spaces` without changing IDs |
| `avatars` | `id` | name, description, image_digest, design |
| `providers` | `id` | kind, name, base_url, models (keys live in `secrets/`) |
| `settings` | `key` | default model, review model, `device.alerts:<deviceId>` mute preferences, `device.push.since:<deviceId>` APNs activation cutoff |
| `requests` | `id` | principal, command digest, state (`pending` / `done`), small outcome; migration 5 |
| `events` | `seq` | change event JSON; retained 7 days |

### Files under the state root

```
ledger.db  pi.db  memory.db
lock.db                      kernel-held ownership lock, not a domain store or backup input
artifacts/sha256/ab/<digest>
secrets/<provider>.json      0600
vault/key  vault/vault.db    Ghost vault: 0600 key, AES-256-GCM secret fields, outside the ledger and its events
sources/sources.db           snapshots of pages web_read returned (citable [S-…] ids), outside the ledger; reads stay unjournaled
worktrees/<ghost_id>/<work_id>   per-Work git worktrees (branch ghost/<work_id>) for `execution.worktree`; never removed by the Host
browser/                     agent-browser HOME (per-Ghost login state, encrypted with browser/key), config, downloads
sandboxes/<ghost_id>/<work_id>/workspace   private staging / container mount; never the unrestricted PC cwd
host.json                    port + owner token for local clients, 0600
config.json                  optional: publicOrigin, cloudflareAccess, tailscaleIdentity, uiDir, sandbox, apns, reach, skills, mac, browser
secrets/update-github.json   GitHub token for release checks, 0600
secrets/connections/         per-account credentials, 0600, outside ledger/events
secrets/connection-oauth/    OAuth client configuration and refresh grants, 0600
update/state.json            update preferences, last check, last verified manifest, last result
update/pending, attempts     launcher handshake while a new release starts; result.json after a rollback
update/cache/                shell bundle and iPhone IPA proxied from the newest verified release
```

## Engine

- One `Harness` over `pi.db` (`openNodeSqliteStorage`, works under Bun).
- Agent per conversation (`configure`): model and thinking level (conversation → reviewer → Ghost → default), `instructions` = persona + kind instructions, extensions by kind:

| Kind | Extensions |
| --- | --- |
| `direct` | Fixed direct/autonomy/interactive/self tools and Host memory; optional documents, web, browser, vault, desktop, skills and Mac probes; `ghost.main` only for the active default Ghost |
| `work` | Fixed work lifecycle (owner/parent/peer questions, addressed answers and task-local status), self tools and Host memory; optional file/shell/publish, scoped delegation, documents, web, browser, vault, desktop, skills and Mac probes; `ghost.activities` only for bound Activity runs |
| `review` | `ghost.review`: `evidence_read`, `artifact_read`, `effect_list`, `verdict`; `ghost.sources` (`source_list`, `source_check`) when web research is installed |

- Direct owner turns initially offer only `tool_search`; this is a model-context filter, not a permission or approval step. A search loads the matching authorized definitions into the rest of that turn. The next owner turn starts with just search, including when it is already queued. A known built-in name is resolved without contacting MCP servers. Wake, Work and review tool selection are unchanged; a decision-bound wake still starts with its settlement and evidence tools. The `toolSearchThreshold` setting applies to wake and Work catalogs, not direct owner turns.
- Execution is selected per Work, not a permanent container per Ghost. Apple VM creation is lazy; the guest sees only its Work directory at `/workspace` and its shell has no network. Host-mediated web/browser/source tools retain their own grants. Explicit container execution never falls back to the PC; without the Apple driver, confined file/API work remains possible but shell returns unavailable. Legacy implicit local execution is for tests/dev.
- Host file-mutation outcome checks and artifact publication resolve their base through the call's authorized execution environment. For a worktree Work this is its isolated checkout, never the original repository stored in `execution.cwd`; ordinary PC Works retain their selected cwd.
- PC execution requires the owner's separate `Ghost.hostExecution` grant and `Work.execution: { kind: "host", cwd }`. It is unrestricted filesystem/shell access as the Host's OS user, not a cwd jail, a network sandbox or an approval firewall; it can read local credentials if OS permissions permit. Environment scrubbing does not change that boundary. Keep untrusted workloads in containers. OS/TCC permissions still apply. Desktop GUI control is a separate explicit `desktop_*` grant, also gated by `hostExecution`.
- A shell command that names a macOS privacy-guarded location (Desktop, Documents, Downloads, Pictures, Movies, Music, protected `~/Library` stores) or recursively scans `/`, `/Users`, home or `~/Library` is refused before it spawns: unattended, it would only wait on a consent prompt at the Mac (one `ls ~/Documents/...` waited two hours). The check is lexical and reads the command, not the filesystem.
- With `execution.worktree: true` the cwd must be a git repository with a commit: on first use the Host adds `<root>/worktrees/<ghost>/<work>` on branch `ghost/<work>` (a delegated child starts from its parent's branch) and that worktree becomes the file/shell cwd, so the owner's checkout is not edited by default. The shell stays unrestricted. The owner merges or deletes the branch; the Host never removes a worktree.
- Host mutations share one queue (a worktree Work has its own queue per worktree) and recheck live authority before and after waiting and before spawning. Revocation/cancellation aborts active process trees, not just future tools. Per-Work staging remains separate for artifacts/delegation/browser transfers. Shutdown closes Host environment admission and aborts tracked processes before draining core lanes.
- A work conversation that goes idle with live children, a pending decision, its own pending parent/peer question or an open coding turn becomes `waiting`. A coding agent's working time still consumes that Work's execution budget; owner-dialog time does not. Idle without a dependency gets one reminder, then the Work fails.
- A work conversation whose Ghost holds `delegate` gets its delegation roster in its instructions when configured: name, id, first persona line and capability tags. The main Ghost sees every active Ghost; an installed Ghost sees only itself (as a separate fresh-context Work) and the main Ghost, and `works.delegate` refuses any other target (Ghost 3.0, owner decision 2026-11-28: work for another way of working goes through the main). Creating, changing or deleting a Ghost refreshes these rosters. `delegate` may name a reviewer Ghost (`reviewer_ghost_id`) and deterministic `checks`; without a reviewer the delegating Ghost reviews. Settled children report outcomes; mid-Work parent and same-root peer questions use `ask_parent`/`ask_peer` and `answer_question`. `work_status` lists task-local Work addresses, not other trees' transcripts.
- Model fallback: each Ghost has up to three `fallbacks`. Pi retries a failed generation itself; when the run still ends in an error assistant message caused by a retryable error, rate limit, quota, overload, network failure or a missing credential, and the conversation's model came from the Ghost or the default (not a conversation override or an explicit review model), the engine reconfigures that conversation with the next fallback whose provider has a credential and re-arms Pi's generation task over the committed context in the same transaction. No input is re-submitted, no request id is reused and completed tool tasks are never replayed. A conversation-scoped `ghost.fallback` document records the handled error entry so a restart does not continue it twice. Invalid requests and context overflow never fall back. The next turn starts at the primary model again. Each switch is logged as `fallback: <conversation> <from> -> <to> (<reason>)`; Pi's transcript records the serving provider/model per assistant message.
- Ghost's `subagent_run` helpers and [coding sessions](coding-session.md#공용-오케스트레이션) share the owner-managed `orchestration.config`. Disabling it removes both tools. Ghost admits only named read-only agents (or an unnamed helper on the parent model), honors the per-parent concurrency limit, and never allows helper recursion. Named helpers use the role's model chain and continue only the failed generation on quota errors, without a second prompt or replaying reads.
- Web research (`ghost.web`, config `reach.executable`): `web_search`, `web_read` and `reach` run the owner's read-only `agent-reach` CLI on the host by argv (no shell), with a minimal environment, a deadline, an output cap and at most four children at once. `reach` accepts only catalogued channel actions, never management commands (setup, add, login, update, …). URLs must be http(s) and must not name or resolve to loopback, private, link-local, CGNAT or `*.ts.net`/`*.local` hosts. Results are marked as untrusted evidence. Reads are never journaled. Each page `web_read` returns is also stored in `<root>/sources/sources.db` (URL, title, sha256, the first 512 KiB of text) under an id `S-<10 hex>` derived from URL and content; results carry `[S-…]`. `source_list`/`source_check` (in `ghost.sources`, shown only to Ghosts holding `web_read`, and to every reviewer) list the reads and check a quote against the snapshot, and the deterministic check `artifact_citations` fails an artifact that cites no source, cites an id never read, or puts a quote before `[S-…]` that is not in that snapshot.
- Skills (`ghost.skills`, config `skills.roots`): a Ghost's `skills` list names skill directories (with `SKILL.md`) under the configured roots. Authorized turns receive a bounded index of assigned skill names and trigger descriptions, not their bodies. Use `skill_read` with `path: "SKILL.md"` when a trigger applies. Explicit skill attachments still inline bounded bodies and are not duplicated in the index. `skill_read` lists or reads files inside an assigned or attached skill only (text, bounded, no path or symlink escape). `GET /api/skills` gives every principal the catalog for the settings picker.
- Mac operations (`ghost.host`, config `mac: { roots, watch }`; the existing `host` key stays the API bind address): read-only probes `host_status`, `host_services`, `host_disk_scan`, `host_disk_usage`, `host_list`, `host_read`, `host_nodes` run on the Mac itself with Macfra's guards. Disk probes may also measure the cache dirs. `host_list`/`host_read` share the inspection scope of `host_command_propose` (2026-11-10): paths inside the owner's home, refusing secret/private paths, the Ghost state root and symlink escapes, with sensitive text redacted; generic folder names such as `data` are private outside configured project roots only. `host_read` pages instead of refusing large text: optional `offset`/`limit` lines, pages of at most 12 KB cut at line boundaries with `nextOffset`, files up to 8 MiB. `host_command_propose` immediately runs strictly allowlisted read-only argv without an effect or decision: filesystem inspection (including `grep` read flags, print-only `sed -n`, `tail -n +N`, `find` without action predicates, `wc`, `which`), bounded process/system facts, `plutil -p`, `launchctl list/print` and Git read commands (HTTPS-only `ls-remote`, `stash list`); a bare allowlisted program name resolves to its absolute path. Its inspection cwd and path operands resolve inside the owner's home, including logs, LaunchAgents and backup mirrors; secret/private paths and symlink escapes are refused, recursive probes prune sensitive names, and Git scrubs inherited `GIT_*` environment, disables global/system configuration, credential helpers, hooks, fsmonitor, filters, pagers, external diff/textconv and non-HTTPS transports. Existing Ghost grants work unchanged because the tool name is unchanged. Other commands retain individual approval: an absolute allowlisted program without shells/interpreters and a cwd inside configured roots, a journaled pending effect, an `approve_effect` decision and a 24 h expiry. Both paths run without a shell, in their own process group with a 90 s deadline, bounded output and redaction. Ghosts inspect facts directly and batch owner questions, proposing only changes. Host tools are never in a new Ghost's default allow-list; the owner, a paired device or the main Ghost (with an owner notification) grants or revokes them. When `mac.watch` names a Ghost, `ghost serve` (never one-shot CLI commands) runs a watcher after the core has started: it samples status, services and nodes every few minutes without model calls. An issue is admitted after two consecutive samples (critical disk at once), again only after it cleared and came back and six hours passed; one sample's admitted issues, deduplicated by volume, become a single submission into that Ghost's direct conversation, plus one full review a day. State is persisted before each submission; a refused submission (no model or credential) is dropped without stopping sampling. This replaces Macfra's resident agent.
- Read-only lines in owner-PC Works (2026-11-20, owner: "ls, grep 하나하나 승인 물어봐서 일이 안 된다"): `bash` in a Work whose execution is `host` first parses the command text (`tools/read-shell.ts`) into argv: simple commands joined by `&&` or `;`, an optional leading `cd`, `echo`, `2>/dev/null`, or one command ending in `| head|tail|wc -l`. Anything a shell would expand, redirect or substitute (globs, `$`, backticks, `>`, `<`, `||`, `&`, backslash, `~`) is refused here and keeps the ordinary approval path. Each argv goes through the same `host.inspect` grammar as `host_command_propose`, admitted with `policyRead` as an unjournaled Mac read; the inspector's private-path refusals still apply, and a refusal anywhere sends the whole line to approval. The grammar also gained `uname`, `id` (`-u`, `-g`, `-un`, `-gn`), `whoami`, `hostname`, `date` (`-u` and `+format` only) and `ps -Ao`. Every other command stays an unknown irreversible write for the owner.
- Projects show coding agents under Work and open the selected agent in its own view. Both Ghost-assigned work and owner-started agents use [embedded Pi sessions](coding-session.md) in `src/coding/`. [Unscoped agents](coding-workbench.md) retain a separate workbench. Set `"coding": false` in the Host config to disable these surfaces and coding tools. Only the owner opens a terminal on demand; the same running shell is available after a Host restart.
- Embedded sessions use `/api/coding/sessions*` and `/api/coding/models`.
- Next-message suggestions in direct chat are unjournaled reads. Concurrent reads for the same reply share one billed model request; its result stays in a bounded, ten-minute cache.
  Turn suggestions off in Settings, or select a separate suggestion model there. Without one, the Host uses the default model.
- `code_agents {session?}` and `code_run {repo | session, task, agent?, branch?}` (`CODE_TOOLS`, never granted by default) use embedded sessions only and require current PC execution authority. `code_run` journals admission, reserves the turn before I/O and returns after prompt acknowledgement, not completion. The reconciler sends a frozen claim/observation report to the owning Work conversation using a deterministic turn id. It never replays a prompt after restart. Only the owner can answer dialogs; cancellation, revocation and budget holds abort the bound turn without deleting its worktree. The Ghost verifies the result with its own recorded checks. The ledger keeps historical run metadata. See [coding execution](coding-execution.md).
- Unscoped direct and Work conversations can use Host memory (`memory`, `memory_search`). Project-bound conversations keep their Pi transcript but do not read or write unscoped Ghost memory, nor contribute it to the unscoped transcript index. Review conversations have no personal memory tools.
- Host-owned `memory.db` keeps virtual Markdown paths, revisions, deletion tombstones, digest-bound operation receipts, transcript FTS and consolidation reports. `/me/` is private; `/team/<ghostId>/` is shared read-only to Ghosts and writable by the Host only for that namespace; `/owner.md` is owner-editable only. Changes use exact content-hash compare-and-swap and replay their original result transactionally.
- Search uses embedded SQLite FTS5 natural words and Hangul bigrams, with bounded UTF-8 snippets and conversation/message locators. Eligible unscoped Pi transcripts are indexed incrementally with checkpoints; originals remain in `pi.db`. Initial indexing is reported explicitly.
- Project turns can receive the owner-authored profile, not the Ghost's unpartitioned private index or notes. Unscoped turns receive the bounded private `MEMORY.md` navigation and owner profile. Agent-authored notes are untrusted data and are not part of the PDC document plane.
- The Host consolidates new material through deterministic, tool-less Pi submissions using `settings.memoryModel ?? settings.defaultModel`. It corrects, merges and deletes notes with exact source quotes and atomic CAS, then rebuilds the private index. Quotes validate provenance, not semantic truth. Idle and daily limits bound cost; failed/stale runs preserve the cursor. The owner sees files, revision history and reports in Ghost settings.
- Effect journaling covers outside changes (`write`, `edit`, `bash`, `publish_artifact`, browser actions and secret fills). Built-in memory mutations are transactional internal Host state.
- Browser (`ghost.browser`, config `browser: { executable, chrome?, idleTimeoutMinutes?, obscura?: { executable, loginOrigins? } }`): agent-browser drives Chrome or an isolated Obscura CDP engine, one session per conversation. Chrome login state is encrypted per Ghost (`--restore ghost-<id>`) under `<root>/browser` with a private HOME/config. Obscura sessions are memory-only; the macOS sandbox limits file access and sockets to the authenticated CDP listener and Host proxy. The egress proxy resolves destinations, refuses private/local/tailnet addresses and connects to the checked address; Chrome also disables WebRTC constructors in every frame. Reads are unjournaled; page mutations and file transfers are effects. `browser_propose` guards purchases, payment, sending, deleting and legal submissions; on checkout pages every click requires approval bound to Host-read merchant and total. `browser_fill_card` batches the selected card fields into one approval, rechecking page and total before filling. Uploads and downloads stay inside the Work workspace.
- Browser CLI failures retain only fixed diagnostic categories: a missing selector is `not_found`, a stale/detached element is `conflict`, and other nonzero exits are `unavailable` with the exit code. Raw child output never enters an error; stdin and owner-input batches retain generic errors. Failed mutations still use the existing uncertain-effect handling, with no automatic retry.
- Live browser: owner and paired devices use authenticated NDJSON at `/api/browser/sessions/:conversationId/live` and validated `…/input`; no browser receives the private localhost WebSocket/CDP endpoint. Obscura streams native JPEG damage. Chrome captures the exact CSS viewport through a separate, owned-target CDP renderer, with single-flight latest-damage coalescing; daemon pixels are damage triggers only. The UI waits for a decoded, dimension-matching frame before accepting input. Owner control of Obscura first promotes it to Chrome and discards that gesture; `browser_handoff` promotes before asking and holds off Ghost calls until the answer. Promotion transfers cookies, URL and viewport, never page DOM/local storage. `…/window` opens headed Chrome, still available if live capture cannot connect; a headed handoff resumes headlessly. Credential-save authority is genuine owner-edited bytes in Chrome's isolated context, never page-provided DOM values or model actions. Owner input invalidates model refs. [Tool and API contracts](agent-capabilities.md).
- Vault (`ghost.vault`; no config): items (`login`, `card`, `contact`, `secret`, `api`) live in `<root>/vault/vault.db`; secret fields and their history use AES-256-GCM under `<root>/vault/key`, outside the ledger/events. Each item has per-Ghost grants. No API or tool returns a secret value: Ghosts see metadata (`vault_list`), request a write-only secure owner form (`vault_request`), generate passwords (`vault_generate_login`) and fill secrets through stdin (`browser_fill_secret`, `browser_fill_card`). Login/secret fills require an exact HTTPS origin or an owner-set `extraOrigins` entry. Owner browser logins can be captured and saved directly to the vault without entering model context; notifications contain metadata only. Contacts expose name, phone, email, base address, address detail and postal code as granted metadata for ordinary form fills. Kind `api` holds a service key used only by Host integrations (`apiCredential`); page-fill `reveal` refuses it. Backups include the vault DB and key.
- Message codes (`host_message_codes`): read-only recent incoming verification codes from the Mac's Messages DB, including `attributedBody` text on newer macOS. Explicit host-tool grant, Full Disk Access for `Ghost Host`, and iPhone Text Message Forwarding for SMS are prerequisites; denial is reported, never worked around by changing permissions.
- Mail (`ghost.mail`): reuses owner-configured IMAP/SMTP connections and their credential epochs. Before opening a transport, the Host refreshes a managed OAuth credential; OAuth2 mail uses XOAUTH2 for both IMAP and SMTP, while app-password accounts retain password authentication over TLS. Rotation preserves the account epoch and signing key, so an approved send is not invalidated by token refresh; account identity/configuration changes, credential replacement and revocation still fail the live authority check before SMTP DATA. The owner UI browses accounts/mailboxes, searches, reads, downloads attachments, composes and organizes mail; empty-account setup opens the shared connection settings. `mail_search`/`mail_read` are unjournaled and use `BODY.PEEK`; `mail_update` journals flag/move/archive/trash operations. `mail_send` shows account, recipients, subject and body in an owner approval before SMTP; an uncertain send is never retried automatically. Owner `mail.send` and `mail.update` commands have durable request receipts. Mail tools require explicit grants and are excluded from new Ghost defaults. Message HTML is sandboxed with remote resources disabled; source content is untrusted.
- Providers: any configured provider with a credential runs any conversation with every tool the Ghost holds. There are no privacy tiers or local-only routes (owner decision, 2026-11-07).
- PC control (`ghost.desktop`): a signed `Ghost Control.app` becomes the responsible process for agent-desktop 1.2.0 (accessibility tree, semantic actions, apps/windows) and Geist 0.5.0 (window images and physical input). Its stable bundle ID and Developer ID requirement keep the owner's TCC grants across signed updates. LaunchServices registration is required before privacy checks: otherwise Settings can save an invisible permission row. The Host uses private stdio, bounded replies/deadlines and one command queue. `desktop_propose` journals an owner-approved click; the original retained element must still resolve. No role/name rebinding and no automatic physical fallback. Physical input uses a fresh Geist screen and can move the owner's pointer; screen text is untrusted evidence. These tools reach the owner's real apps and network, not the guarded browser's environment.
- Owner message attachments are rendered from immutable artifact bytes before Pi admission; Pi stores the exact input for replay. Magic-byte-verified PNG/JPEG/GIF/WebP become image content parts (4 MiB per image, 8 MiB total per message). UTF-8 text (`text/*`, JSON, or text/source filename extensions) is inlined with its filename in a fenced block (first 100 KiB per file, 200 KiB total per message). Stored sizes are checked before image reads; text reads fetch only the bounded prefix. Omitted or truncated content gets an explicit model-visible reason beside its digest reference. Model input capabilities use the same effective catalog as execution: refreshed metadata, then the SDK's offline seed; unknown manual ids default to text-only. Pi retains image parts in history while pi-ai downgrades them to an omission note for text-only model requests. Transcripts hide the model-only attachment block and retain separate attachment references.
- `conversation.create` optionally binds a project alongside its Ghost; both remain fixed. The Host inherits the binding for messages, Work and scheduled wakes. Requests cannot override a fixed scope, and a new owner message does not cancel another project's pending result. Existing unbound direct histories stay intact. They can still contain explicit project references, stored in submission-origin metadata separately from the owner text.
- Pi checks an existing submission before resolving its project references: retrying an admitted message still succeeds after the mentioned Scope is deleted, while a new request rejects a missing Scope. Companion drafts prune deleted Scopes from both visible chips and outgoing ids.
- A paused project does not accept new chat input or scheduled wakes. Occurrences due during the pause are skipped, not replayed on resume. Committed decisions and Work reports retain their separate delivery paths.
- OpenAI providers retain API-key authentication. A stored ChatGPT OAuth credential switches the same provider/model IDs to pi-ai's Codex Responses API at the fixed `https://chatgpt.com/backend-api` endpoint. Tokens never go to a configured custom URL.
- Anthropic, Kimi, OpenRouter and xAI providers gain subscription sign-in through pi-ai's browser and device flows: the Host surfaces only trusted authorization and verification addresses (`claude.ai`, `openrouter.ai`, `chat.z.ai`, `www.kimi.com/code`, `accounts.x.ai`) as the sign-in page, the loopback callback or a code pasted in the UI completes browser grants, and device grants poll like the ChatGPT one. Stored credentials refresh through pi-ai like the ChatGPT grant. Requests keep each kind's ordinary API; pi-ai turns an OAuth token into Bearer auth or the API key it stands for. A custom base URL keeps API-key-only auth, and `POST /api/providers/:id/oauth/code` delivers a pasted code to a pending browser login.
- GitHub Copilot sign-in runs GitHub's device grant against github.com (enterprise domains are not offered) and serves its three wire APIs from one provider row: each model speaks the API the SDK catalog declares — Claude models `anthropic-messages`, Gemini `openai-completions`, GPT `openai-responses` — with the Copilot token naming which of them the subscription serves. A custom base URL keeps API-key-only auth.
- Z.AI Coding Plan sign-in is a ported ZCode flow: the browser authorizes `chat.z.ai`, the pasted code exchanges at `zcode.z.ai`, and the business API provisions a durable `id.secret` API key named `ghost` that is stored as an ordinary API-key credential — no refresh, no OAuth scheduler.
- Provider device-code login is ephemeral (15 minutes, restart requires a new attempt); credentials persist in `secrets/` as canonical API-key or OAuth JSON. Legacy `{apiKey}` files remain readable. pi-ai refreshes OAuth under the store's per-provider in-process lock and persists rotated tokens; owner replacement/deletion invalidates an in-flight publication. One Host per state root remains required.
- The CLI registers pi-ai's bundled OAuth flows before startup so the standalone Bun executable can resolve login and refresh implementations without external JavaScript files.
- Standard provider models refresh from [models.dev](https://models.dev/api.json), matched to the configured official endpoint (Z.AI Coding Plan and generic API stay separate). Tool-capable text-chat models appear automatically in settings and Pi's execution registry; image input, reasoning, context and output limits travel together. Deprecated discoveries are excluded, but stored ids remain usable. Custom endpoints and OpenAI-compatible servers keep manual model entry. Refreshes never change the selected default, Ghost models, fallbacks, stored manual entries or credentials.
- Anthropic-compatible adapters translate declared `reasoningEfforts` and `reasoningToggle` into adaptive-thinking requests. If thinking cannot be disabled, the wire request uses the lowest declared effort rather than sending an unsupported `disabled` value; stored owner choices stay unchanged. Toggle-only models send no tunable effort. This follows the [MiniMax Anthropic protocol](https://platform.minimax.io/docs/api-reference/text-anthropic-api), without model-id branches.
- The Host checks catalog freshness at startup and hourly, fetching after six hours. Validated metadata is atomically cached in `<root>/models.json`; failed refreshes retain the last good snapshot and a missing cache uses the bundled SDK seed. Catalog listing reads memory, never waits for network and sends no credentials to models.dev. Settings events rebuild the registry and refresh clients without replaying conversations.
- ChatGPT OAuth discovers models from the fixed `https://chatgpt.com/backend-api/codex/models` endpoint using that provider's OAuth credential. Only model metadata is accepted, never upstream prompts or tools. `<root>/codex-models.json` binds cached entries to a hashed account identity; account replacement/logout invalidates the in-memory list and stale in-flight results cannot publish. Expired credentials retain the same-account cache until ordinary SDK token refresh and a later catalog check. The SDK's Codex list is the offline seed; API-only models never become subscription options merely because models.dev lists them.
- Owner settings expose effective `models`, original `configuredModels`, manual-only `manualModelIds`, and `automaticModels` without rewriting provider rows. Optional `authType` (`api_key` or `oauth`) and `hasCredential` come from the secret store and are not persisted. Ordinary provider edits retain credentials and saved entries; refreshed catalog metadata is authoritative for known ids.

### Agent settings and management

- Each Ghost stores an explicit `tools` allow-list. The main Ghost starts with every selectable tool except host and desktop tools (`DEFAULT_GHOST_TOOLS`); installed and hand-made Ghosts start from their package's list or from `APP_GHOST_TOOLS`, the default set without the system-configuration tools (`MANAGEMENT_TOOLS`: scopes, rules, slots, limits, MCP servers, `config_revert`). Established Ghosts kept the list from migration 3 and gain later tools only when granted; `[]` disables all optional tools. Unknown names and duplicates are rejected.
- The engine configures Pi's explicit tool selection as well as its named extensions. Pi re-resolves extensions from the registry by name; filtering a copied extension's `tools` array does not restrict a model request.
- Owners edit role instructions and tool permissions in **설정 → 팀 → Ghost 설정**, also reachable from the Ghost's conversation profile. Project access needs no separate setup; selecting a tool does not enable an unavailable integration.
- Unsaved owner tool toggles are applied to the latest observed allow-list, preserving concurrent changes to untouched tools.
- `ask_owner`, `ask_parent`, `ask_peer`, `answer_question`, `complete`, `work_status`, `evidence_read`, `artifact_read`, `effect_list` and `verdict` remain fixed lifecycle/safety tools in their conversation kinds. Team-wide inspection and `work_steer` require the current active main in a direct conversation.
- `memory`/`memory_search` are fixed in unscoped direct and Work conversations, outside Ghost tool allow-lists.
- Only the active main Ghost receives `ghost_packages`/`ghost_create`/`ghost_inspect`/`ghost_update`, in unscoped direct conversations and unscoped wakes not bound to a decision. The Host rechecks this boundary on execution. The main grows the team when a way of working splits off (owner decisions 2026-11-10, 2026-11-25 and 2026-11-28): `ghost_packages` lists the installable packages, and `ghost_create` with `package` installs one, resolving the package's persona, look, tools, skills and PC-execution request into explicit fields before the owner approves, so the approval card names the real grants; without a package it makes a Ghost from a persona (who it is and how it works; line one is its introduction in lists, then its voice, its standard of good work, what it decides alone and what it asks; facts about one project belong in that scope, a role procedure in a skill). Either way the Ghost gets a deterministic id from the tool call (a replay finds it) and a `message` notification with its reason; at most 10 Ghosts are created per 24 hours, names stay unique and a package installs once. The main may configure another Ghost's settings, including its persona, tool allow-list with host tools and direct PC execution (owner decision 2026-11-09: the owner should not have to hand-configure teammates). Every PC-execution or host-tool grant creates a `message` notification naming the Ghost and the grant. The owner or a paired device can change the main's other settings, tool allow-list and PC execution through `ghost.update`. The main designation is fixed (`ghost.set_default` was removed in 3.0); credentials and sandbox controls remain owner controls.
- `self_persona {before?, after, reason}` is discoverable in unscoped direct conversations. It replaces a unique exact passage or appends text to the caller's own persona when the owner asks. The Host checks that the current turn was submitted by the owner outside projects, writes only the persona and saves the configuration revision and same-call receipt in one transaction. Wakes, decision turns, Work and review cannot use it. It grants no tools and does not change the model, PC access, notes or a package definition.
- Ghost packages (`src/packages`) are built-in or owner `GHOST.md` files and define extensions, not loadable code. `GET /api/ghost-packages` returns installation and missing-skill status; a suitable project kind is informational. Installing a Ghost never moves an existing project. `ghost.apply_package` reapplies persona, look, tools and skills while preserving the Ghost's model, PC grant and memory.
- Local observations belong in ordinary private memory, retrieved with `memory_search` when relevant, not in standing instructions. After retiring the environment editor and `self_adapt`, Host startup copies the last non-empty legacy value for each non-deleted Ghost to `/me/legacy-local-notes-<digest>.md` as untrusted, indexed memory. The write receipt prevents duplicate imports or recreating a note deleted from memory. The original row and previous text stay in `ledger.db`; a cleared or deleted Ghost's notes are not copied. An import failure is logged without overwriting an existing file or stopping the Host. The deprecated `ghost.adapt` command refuses writes.
- Capability requests: a Ghost that lacks a tool or PC execution asks with the fixed tool `capability_request {tools?, host_execution?, reason}` instead of failing. It opens a `question` with options 허용/거절 and `proposal.capability` (`ghostId`, missing `tools`, `hostExecution`); duplicates in the same conversation while one is pending open no second card. Each other conversation retains its own waiting decision and answer. The main reviews it first and may settle it like any reversible decision; a request that opens the Mac (PC execution or host tools) has no automatic time and waits for the main or the owner. An exact affirmative answer (or approve, never a negative sentence beginning with 허용) applies the grant through `updateGhost`, with the Mac-grant notification and a `grantedAt` marker committed atomically. Retrying answer delivery never re-grants a capability revoked since. The requester's conversation re-opens before the answer is submitted, so the next turn has the tools. A Work's activity scope and immutable execution target are unchanged; the answer says so. Refusals for a missing tool or PC execution name `capability_request` as the next step.
- `ghost.delete` (owner or paired device) removes any Ghost but the main one once it has no live Work, review, decision or standing configuration reference. It retires the Ghost, removes its schedules and retains historical conversations and Work without reassigning projects.
- Permission changes refresh live conversations; execution also checks the current ledger permissions so a stale configured tool cannot bypass revocation. Work/review conversations never receive Ghost-management authority, including work assigned to the default Ghost.
- Tool permissions control which actions are exposed, not sandbox syscall permissions: allowing `bash` can still read/write files inside the existing sandbox boundary even when `write` is disabled.
- `present_ui` is a fixed, replay-safe response-format capability in direct conversations,
  not an optional action grant. It validates bounded `ghost-ui/1` data and returns JSON
  through the ordinary Pi tool-result journal. Work/review execution is refused even
  for a stale registration. It writes no ledger rows, files, effects or extra stores.
  Web/Mac widgets submit their visible input as ordinary `message.send` commands;
  existing request-ID receipts prevent duplicate wakes on retry. Static HTML has no
  script, navigation, network or privileged bridge. Text-only clients retain a concise
  ordinary assistant conclusion.

## API

`Bun.serve` on one port. Principals:

- **Owner**: bearer token from `host.json`. Used by the Mac app and the web UI.
- **Owner on the web origin**: `config.json` `cloudflareAccess` (`origin`, `teamDomain`, `audience`, `emails`) names a public HTTPS origin behind Cloudflare Access and a Cloudflare Tunnel. A request whose `Host` is that origin is refused with `401` on every path, UI and `/api/health` included, unless its `Cf-Access-Jwt-Assertion` verifies: RS256 against the team's `/cdn-cgi/access/certs` keys (an unknown `kid` refetches them at most every 30 s), the application's AUD tag, the team issuer, `exp`/`nbf` within 60 s and an allowed email. A verified request is the owner; a bearer token on that origin is ignored and the owner token is never injected into its HTML. When an expired Access session redirects an API call, the UI reloads into the Access login.
- **Owner on the tailnet origin**: `config.json` `tailscaleIdentity` (`origin`, `logins`) names the HTTPS origin `tailscale serve` publishes. `tailscaled` deletes any client-sent `Tailscale-User-*` header and sets `Tailscale-User-Login` only for user-owned tailnet nodes (Funnel and tagged nodes carry none). A request is the owner without a bearer token when its `Host` is that origin, the peer is loopback, `Sec-Fetch-Site` is not `cross-site`/`same-site` (ambient authority must not be rideable from other sites or from other `tailscale serve` ports of the same machine) and the login is allowed. A valid bearer token still resolves to its own principal (a paired device stays a device); the owner token is never injected. The Cloudflare host and every other Host ignore the header.
- **Tailnet entry page**: with both `cloudflareAccess` and `tailscaleIdentity`, `GET <web origin>/go` (exact path) is the only response the Access host gives without a verified session. It is a static page with fixed origins, a hash-pinned inline script and CSP `connect-src` limited to the tailnet origin; it probes the tailnet `/api/health` (no-cors, 3 s) and redirects to the tailnet origin on success, else to the web origin. It needs a path-scoped Access Bypass application in Cloudflare; authentication still happens at the destination.
- **Device**: bearer token issued at pairing. It hosts the same web UI as the owner and has owner-equivalent capability (owner decision, 2026-11-09): every Ghost, conversation, Work, decision, schedule, activity, connection, space, provider setting, artifact and other device, including ones created after pairing, and every command except device management. Only the owner may send `device.pairing_start` or `device.update`, or `device.revoke` another device; a device may revoke itself. Revocation closes its stream and invalidates its token. The device-management exception is not a containment boundary: a device can grant PC execution, and PC execution runs with the owner's OS account (including `host.json`), so revocation stops the device but does not undo what it already ran.

| Route | Purpose |
| --- | --- |
| `GET /api/state` | snapshot: ghosts, works (live + recent), decisions, notifications, conversations, settings |
| `GET /api/conversations/:id?before=&limit=` | transcript page (from Pi entries) |
| `GET /api/works/:id` | Work detail: tree, effects, artifacts, verdict |
| `GET /api/artifacts/:digest` | artifact bytes; every authenticated principal reads any stored digest |
| `POST /api/artifacts` | raw bytes from any authenticated principal, up to 20 MiB; `Content-Type` is the media type, `X-Ghost-File-Name` is a percent-encoded UTF-8 filename (1–256 characters); returns `201` with an `ArtifactRef` JSON object (`digest`, `name`, `mediaType`, `size`). Invalid metadata returns `400`; oversized uploads return `413`, both with the standard `invalid` error envelope. Uploads need no Work row; unregistered digest reads use `application/octet-stream`. |
| `GET /api/events?after=seq` | SSE: ledger events + live conversation deltas |
| `POST /api/commands` | `{ requestId, command }`, command is a contract union (`message.send`, `work.create`, `work.update`, `work.cancel`, `decision.resolve`, `ghost.create`, `ghost.update`, `schedule.*`, `device.*`, `settings.*`, …) |
| `POST /api/pairing/claim` | device pairing with a one-time code |
| `GET /api/providers/catalog` | provider presets and cached model metadata for every principal; public API catalogs are not account-verified, account-specific Codex models appear in settings |
| `GET /api/providers/quota` | subscription usage windows read from each provider's own account for every principal: Codex (ChatGPT login), Z.AI and MiniMax (API key) from the configured providers, Claude from the Claude Code login on this Mac (read-only, never refreshed or stored). Cached per provider (60 s, Claude 180 s; `?refresh=1` still waits 15 s between attempts); a failed read keeps the last good windows and sets `error`. Providers without a usage API are absent; no credential is returned |
| `POST /api/providers/:id/oauth` | account login start for ChatGPT, Kimi, xAI and GitHub Copilot (device code) and Claude, OpenRouter and Z.AI (browser sign-in URL), available to the owner and paired devices; a pending attempt is reused |
| `GET /api/providers/:id/oauth` | login status, verification or sign-in URL and device code; never tokens |
| `POST /api/providers/:id/oauth/code` | deliver a code pasted in the UI to a pending browser login |
| `DELETE /api/providers/:id/oauth` | cancel a pending login, not an existing credential |
| `GET /api/providers/local-auth` | credentials other agents on the Host's Mac hold (Codex CLI `auth.json`, omp `agent.db`, pi `auth.json`) that Ghost can use, each with the Ghost provider that would receive it; owner and paired devices, rejected cross-site; never secret values |
| `POST /api/providers/local-auth/import` | `{ sourceId, replace? }` copies one credential into that provider's secret file and creates the provider from its preset when none fits. Only a ChatGPT login (OpenAI) and plain API keys are offered; env-var or `!command` keys and other vendors' OAuth are not. A provider with a custom base URL never receives a key; `replace` is required over an existing credential; the source agent is never modified. A ChatGPT refresh token rotates on use, so the source agent may have to log in again |
| `GET/POST /api/vault/items`, `PATCH/DELETE /api/vault/items/:id`, `POST /api/vault/import`, `POST /api/vault/requests/:decisionId` | vault management and secure-form answers for every principal; values are accepted, never returned ([details](agent-capabilities.md#owner-api-vault)) |
| `GET /api/browser/sessions`, `GET /api/browser/sessions/:conversationId/live`, `POST …/input`, `POST …/window` | owner live browser for Chrome and Obscura, including login/CAPTCHA handoff |
| `GET /api/mail/accounts`, `GET /api/mail/:connectionId/mailboxes`, `GET …/messages`, `GET …/message`, `GET …/attachment` | IMAP account/message browsing; writes use `mail.send` / `mail.update` commands |
| `GET /api/update`, `POST /api/update/check`, `POST /api/update/install {version}`, `POST /api/update/cancel`, `PUT /api/update/settings {autoCheck?, token?}` | release update status and install for every principal; with `autoCheck` on, a check that finds a newer release starts the same install by itself (skipped for a release the owner cancelled, that failed, or that was rolled back); the token is accepted, never returned |
| `GET /api/update/shell/latest.json`, `GET /api/update/shell/Ghost.app.tar.gz` | Tauri updater document and bundle for the Mac app, from the newest verified release |
| `POST /api/update/ios/link` | a 15-minute token: `itms-services` URL for the iPhone shell and an install page URL for a QR code |
| `GET /api/update/ios/install`, `GET /api/update/ios/manifest.plist`, `GET /api/update/ios/Ghost.ipa` (`?t=` token, no bearer) | install page, OTA manifest and the sha256-checked IPA for the iOS installer |
| `GET /` | web UI |

`scope.create`, `scope.update`, `scope.attach` and `scope.delete` register and edit projects: `{ name, paths, vaultPath?, state?, attachments?, limits? }`. None grants PC access or assigns a Ghost. `document.save` is the owner's direct save; `document_propose` opens a review before writing. Document reads retain the ordinary tool and Activity restrictions.

## Import

`ghost import --from <legacy-root>` reads a pre-Bun state root without modifying it and writes a fresh state root:

- Ghost identities (registry, profiles, display names, avatars, default Ghost).
- Conversations and their turn history as Pi user/assistant entries.
- Goals/Works as terminal Works with their results, verdicts and artifacts.
- Devices, grants, provider settings and credentials, schedules.

It writes a loss report of everything it did not carry over. PDC vaults are referenced, never rewritten.

## Removed

| Removed | Why |
| --- | --- |
| Rust crate, legacy profile runtime, OMP worker/guest runtime, `apps/ghost-omp` | replaced by the single process; execution is Pi only |
| Host↔Pi JSONL + HTTP callback bridge, outbox/inbox/mailbox, delivery receipts | Pi runs in-process; wakes are submissions |
| `apps/ghost-gateway` | device API is part of the host API |
| Goal vs Work split, assignments, selected tasks, work waits, work contexts | one Work tree |
| Routing, orchestration plans, collaboration coordinator, three verifier paths | delegation is a child Work; one verification order |
| Planner, CalDAV, Google planner, Slack channel, incidents feed, integrations proposal surface | outside current product scope |
| Model-driven bot candidate/evaluation pipeline | Ghosts are created and edited by the owner |
| `workspace_objects` key-value store, command response ledger | plain tables; reads are not journaled |
| Voice routes (transcribe, synthesize, WebRTC media relay) | rebuilt 2026-11-23 as the call feature: `core/calls.ts` plus `integrations/calls-live.ts` / `calls-local.ts`; see [voice-calls](voice-calls.md) |
| Oxibrain integration, selectable `memory_recall`/`memory_retain`, memory-management Ghost | memory storage, retrieval and consolidation belong to the Host; other applications' Oxibrain executable/store are not removed |
