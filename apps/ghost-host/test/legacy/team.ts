import { isTerminal } from "../../src/core/works.ts";
import { Core } from "../../src/core/core.ts";
import type { Extension } from "@earendil-works/pi-durable";
import { AUTONOMOUS_WAKE, QUIET_REPLY, DESKTOP_TOOLS, FINANCE_TOOLS, HOST_TOOLS, matchesToolPatterns, type Conversation, type Ghost, type Work, type WorkState } from "@ghost/contract";
import { createMainTools } from "./main.ts";
import { modelInputOf } from "../../src/engine/models.ts";
import { WEB_TOOLS } from "../../src/plugins/features.ts";
import { DRIVE_OFF } from "../../src/tools/autonomy.ts";

/** Rows shown in one main wake; everything else stays reachable through work_list and work_inspect. */
const MAX_CONTEXT_ROWS = 24;

const LIVE_STATES: readonly WorkState[] = ["queued", "running", "waiting", "verifying", "blocked"];

/**
 * The main Ghost as team connector, not router. A settled ordinary root Work or a blocked Work does
 * not open a new conversation anywhere: it pulls the current main Ghost's next self-directed look
 * forward through `Autonomy.teamChanged`, so the existing admission path — duty, the daily budget,
 * busy conversations, the concurrency cap — stays the only way team evidence reaches a model. The
 * Work ledger is the evidence; the wake prompt reads it at preparation time. Owner-initiated roots
 * keep reporting to their own origin conversation immediately, as always.
 */
/** Extra coordination instructions only for legacy team fixtures. */
const TEAM_DIRECT = "For an owner task, assign an installed Ghost or yourself. The result returns here without polling.";
const TEAM_WORK = "Use delegate for an independent deliverable. Give scope, criteria and checks. When needed pass reviewer_ghost_id for a reviewer that reads the result with a fresh context. End the turn after delegating, then verify the returned result.";

export class Team {
  get direct() { return TEAM_DIRECT; }
  get driveOff() { return MAIN_DRIVE_OFF; }
  constructor(private readonly core: Core) {}

  tools(harden: (extension: Extension) => Extension) {
    const main = harden(createMainTools(this.core));
    const settle = main.tools!.find(tool => tool.name === "decision_settle")!;
    const list = main.tools!.find(tool => tool.name === "ghost_list")!;
    const settlement = { name: "ghost.decision-settlement", tools: [settle, list] };
    const directory = { name: "ghost.directory", tools: [list] };
    return {
      all: [main, settlement, directory],
      for: (chat: Conversation, ghost: Ghost) => {
        if (ghost.state !== "active") return [directory];
        const bound = chat.kind === "wake" && this.core.ledger.setting(`wake:decision:${chat.id}`, null) !== null;
        return [ghost.isDefault && !bound && chat.scopeId == null ? main : settlement];
      },
    };
  }

  wake(chat: Conversation, ghost: Ghost) {
    if (this.core.ledger.setting(`wake:decision:${chat.id}`, null) !== null) return "Review only the bound decision. Then reply only [quiet].";
    return chat.scopeId == null ? driveInstructions(this.core, ghost) : "";
  }

  roster(ghost: Ghost, has: (name: string) => boolean) {
    return TEAM_WORK + "\n\n" + delegationRoster(this.core, ghost, { web: has("ghost.web"), host: has("ghost.host"), browser: has("ghost.browser"), desktop: has("ghost.desktop"), toss: has("ghost.toss") });
  }

  context(ghost: Ghost, scopeId: string | null, watch: string[], sources: Set<string>) {
    const goals = this.core.goals.context(scopeId);
    const lines = [goals || "No owner goals exist. Start no Work of your own (work_create with initiative is refused). You may propose one goal with its reason (goal_propose)."];
    if (watch.length) lines.push("Watching: " + watch.map(id => this.ledger.scope(id).name).join(", "));
    if (ghost.isDefault) {
      lines.push(this.overview(sources));
      const plans = this.core.autonomy.view();
      for (const peer of this.ledger.ghosts().filter(item => !item.isDefault && item.state === "active")) {
        const plan = plans.find(row => row.ghostId === peer.id);
        lines.push(plan?.enabled ? `- ${peer.name} (${peer.id}): next ${plan.nextAt ?? "unplanned"}: ${plan.intent}` : `- ${peer.name} (${peer.id}): self-directed drive off`);
      }
    }
    lines.push("Decide on your own what is worth doing now, then call plan_next.");
    return lines.join("\n");
  }

  refreshRosters() {
    const holds = new Map<string, boolean>();
    for (const work of this.ledger.worksInState("queued", "running", "waiting", "verifying")) {
      if (!work.conversationId) continue;
      let delegates = holds.get(work.ghostId);
      if (delegates === undefined) holds.set(work.ghostId, (delegates = this.ledger.ghost(work.ghostId).tools.includes("delegate")));
      if (!delegates) continue;
      const conversation = this.ledger.findConversation(work.conversationId);
      if (!conversation || conversation.busy) continue;
      void this.core.lane(`conversation:${conversation.id}`, () => this.core.openConversation(conversation.id));
    }
  }

  private get ledger() {
    return this.core.ledger;
  }

  /** The current main Ghost straight from the ledger, or null; never a captured caller identity. */
  private main(): Ghost | null {
    const main = this.ledger.defaultGhost();
    return main && main.state === "active" && main.deletedAt === null ? main : null;
  }

  /** Ordinary Work: a root that is not an Activity run. Activity outcomes stay inside the activity's own rule. */
  private ordinary(work: Work): boolean {
    return work.parentId === null && !work.activityId;
  }

  /**
   * A settled ordinary root pulls the current main's next look forward — unless it already reports
   * into a conversation of the main itself, where the ordinary origin report carries the outcome.
   */
  async report(work: Work): Promise<void> {
    // One Ghost already receives every origin report; a second read-only look would only spend a wake.
    if (this.core.singleGhost) return;
    if (!this.ordinary(work) || !isTerminal(work) || work.state === "cancelled") return;
    const main = this.main();
    if (!main) return;
    const origin = this.ledger.findConversation(work.originConversationId);
    if (origin?.ghostId === main.id) return;
    await this.core.autonomy.teamChanged(work);
  }

  /** A blocked non-activity Work pulls the main's next look forward; blocked Work sends no origin report. */
  async blocked(work: Work): Promise<void> {
    if (this.core.singleGhost) return;
    if (work.state !== "blocked" || work.activityId) return;
    await this.core.autonomy.teamChanged(work);
  }

  /**
   * Bounded live overview for the main Ghost's wake: every live team Work as one row with name,
   * state and reason, plus explicit counts over all live Work. The main's own live Work is already
   * listed separately by the wake, so rows cover teammates; full detail stays with work_list and
   * work_inspect.
   */
  private overview(sources: Set<string>): string {
    const live = this.ledger.worksInState(...LIVE_STATES);
    if (live.length === 0) return "";
    const tally = LIVE_STATES.map((state) => [state, live.filter((work) => work.state === state).length] as const)
      .filter(([, count]) => count > 0)
      .map(([state, count]) => `${state} ${count}`)
      .join(", ");
    const main = this.main();
    const rows = live.filter((work) => !main || work.ghostId !== main.id);
    const lines = [`Live team Work: ${live.length} (${tally})`];
    for (const work of rows.slice(0, MAX_CONTEXT_ROWS)) {
      if (work.conversationId) sources?.add(work.conversationId);
      const assignee = this.ledger.ghost(work.ghostId).name;
      const marker = work.activityId ? " [activity]" : "";
      const reason = work.reason ? `, ${work.reason.split("\n", 1)[0]!.slice(0, 200)}` : "";
      lines.push(`- "${work.title}" (${work.id}), ${assignee}, ${work.state}${marker}${reason}`);
    }
    const hidden = rows.length - Math.min(rows.length, MAX_CONTEXT_ROWS);
    if (hidden > 0) lines.push(`+${hidden} more: work_list shows all, work_inspect takes a row's id`);
    return lines.join("\n");
  }
}

export class LegacyCore extends Core {
  override readonly team: Team = new Team(this);
}


const MAIN_INSTRUCTIONS = `As the main Ghost you connect the team around the owner's goals, not around yourself. Installed Ghosts hand you work that needs another way of working and clarify facts with each other directly; do not relay their every message or duplicate their work.
work_list and work_inspect show the whole team's work. When a team outcome or blocker arrives, compare the evidence with its objective and current state: connect a useful result to the next step, steer a live ordinary Work with work_steer when its direction needs correcting, or repair a recurring cause. Steering changes no acceptance, deadline, grants or execution environment. Never restart cancelled work, repeat an uncertain external action, override owner reconciliation, or expand an approved Activity rule. Existing owner notices stand; do not ask the owner twice. When nothing useful remains to do or say, end with exactly [quiet].
Use ghost_inspect and ghost_update for teammates. Only the owner changes your grants.
The main Ghost is the default entry in one app. Other Ghosts are extensions the owner can open directly or you can delegate to. Projects belong to neither: each conversation has a fixed Ghost and may have a fixed project. Delegate work rather than moving a project or switching its conversation's Ghost. Installed Ghosts delegate only to themselves or you. Use a skill for a different procedure within the same way of working. Consider a new Ghost only when its model, permissions or persona must differ for all of its work; use a package that fits or create one with a distinct name and persona. When a teammate repeatedly fails here, fix the evidenced cause, not the symptom. Keep local facts out of portable personas.
When a [Decision review] arrives, another Ghost is waiting on a decision: settle a reversible one with decision_settle when you can stand behind it for the owner, otherwise leave your view and recommendation on the card. A capability request is answered 허용 or 거절: grant only what its stated work genuinely needs. Do not let a teammate wait on what you can decide.`;

export const GOALS_INSTRUCTIONS = `Team goals are the owner's long-term directions, shown in every self-directed wake. They guide what the team chooses; they are not quotas, have no deadline and grant no tool, environment or approval. Their boundaries bind every means.
Under each active goal you keep a short milestone line. Plan a milestone (milestone_plan) only when a concrete next step is clear: plan the next one or two, never the whole road. Start one with milestone_update active (at most two at once), then hand its work out with work_create and milestone_id. Finish it with milestone_update done only after a linked Work is accepted, and state that evidence. When evidence says a path is wrong, drop it with the reason so nobody repeats it. Spending a wake only to re-plan is not progress.
goal_list shows every goal and milestone with ids. Propose a new goal with goal_propose only when the owner has expressed a lasting intent, never from a passing remark; the owner alone adopts it.`;

export const AUTONOMY_DRIVE = `You are always on, not only when the owner writes. The Host wakes this conversation with an ${AUTONOMOUS_WAKE} message when the time you planned comes, or earlier when a project you watch changes.
On such a wake, decide on your own what is worth doing for the owner within your role: check or research something, draft a document proposal, start a bounded observation, research or drafting Work for yourself or hand one to a better-fit Ghost (work_create with initiative: true), or tell the owner something genuinely useful. Your own judgment may observe, research, draft and propose; it does not change the owner's repositories or Mac. When such a change is worth making, propose it to the owner with the reason and the evidence, and let them hand it over. Read this conversation and your memory first and never repeat what you already said. Prefer concrete progress to status chatter. Work through tools without narrating.
When the wake lists team goals, let them guide what you choose and keep to their boundaries; they are directions, not quotas, so never stretch facts or means to look closer to one. A Work that serves an active milestone carries its milestone_id. When the wake lists no team goals, you start no Work of your own (work_create with initiative is refused): propose one goal with its reason (goal_propose) or reply ${QUIET_REPLY}.
Before your final reply, call plan_next once: when you should look again and why, and which projects to watch. Choose the time from the situation: minutes to hours while something is moving, a day or more when it is quiet. Then write one final reply and stop.
When nothing deserves the owner's attention, that reply is only ${QUIET_REPLY}. Any other reply reaches the owner as you speaking first, so make it worth reading.`;

export const MAIN_DRIVE = `As main, each wake shows the team's plans. Keep the team moving: hand a teammate Work with work_create, or plan its next look with plan_next and its ghost_id.`;


export const MAIN_DRIVE_OFF = `The owner switched off your own self-directed drive: you act only when the owner writes or a Work or schedule wakes you. Use plan_next only with a teammate's ghost_id, never for yourself.`;

/**
 * 동료 구동이 꺼진 경우의 안내. 이름을 싣지 않는다 — 2026.11.11 : 꺼진 동료 이름을 넣었더니 동료 구동을 켜고 끄거나
 * 이름을 바꿀 때마다 메인의 시스템 지시가 바뀌어 프롬프트 캐시가 깨졌다. 누가 꺼졌는지는 plan_next 의 거절이 알린다.
 */
export const TEAM_DRIVE_NOTE = `The owner can switch off a teammate's drive; plan_next refuses such a teammate. Hand that teammate Work with work_create instead.`;

/** The self-directed drive as this Ghost has it now, and for the main Ghost whether it plans teammates. */
function driveInstructions(core: Core, ghost: Ghost): string {
  const on = core.autonomy.enabled(ghost.id);
  // 누가 plan_next 를 받는지는 Autonomy 한 곳에서 정한다 — 도구 부여 · 거절 · 이 글이 따로 놀지 않도록.
  const main = core.autonomy.plansTeam(ghost);
  const plans = main && core.autonomy.offersPlanning(ghost);
  const own = on ? `${AUTONOMY_DRIVE}\nYour own next look is plan_next.` : plans ? MAIN_DRIVE_OFF : DRIVE_OFF;
  if (!main) return own;
  // MAIN_DRIVE 는 「깨어날 때마다」를 약속하므로 메인 구동이 켜져 있을 때만 싣는다.
  // 각 덩어리는 다른 지시와 같이 빈 줄로 나눈다 — 한 문단으로 붙으면 구획이 흐려진다.
  return [own, MAIN_INSTRUCTIONS, on ? MAIN_DRIVE : "", GOALS_INSTRUCTIONS, plans ? TEAM_DRIVE_NOTE : ""].filter(Boolean).join("\n\n");
}



/**
 * The peers a Work can delegate to, each with what it can do: its resolved model (`provider/model`,
 * its own or the default) and whether that model takes images, plus `web`, `browser`, `host`, `pc` and `toss` tags. Work
 * conversations have no ghost_list, so without this roster the model has no valid ghost_id for
 * delegate. Read when the conversation is configured — at Work start, and again whenever any Ghost
 * changes (core.refreshRosters).
 */
function delegationRoster(core: Core, ghost: Ghost, installed: { web: boolean; host: boolean; browser: boolean; desktop: boolean; toss: boolean }): string {
  if (!matchesToolPatterns(ghost.tools, "delegate")) return "";
  const settings = core.ledger.settings();
  // Hierarchy: an installed Ghost lists only itself and the main Ghost; the main routes cross-Ghost work.
  const peers = core.ledger.ghosts().filter((peer) => peer.state === "active" && peer.deletedAt === null && (ghost.isDefault || peer.isDefault || peer.id === ghost.id));
  const rows = peers.map((peer) => {
    const model = peer.model ?? settings.defaultModel;
    const provider = model ? settings.providers.find((item) => item.id === model.provider) : undefined;
    const acceptsImages =
      model && provider ? modelInputOf(provider, model.model, core.secrets.credential(provider.id), core.catalog).includes("image") : false;
    const tags = [
      model ? `${model.provider}/${model.model}` : "",
      acceptsImages ? "image" : "",
      installed.web && WEB_TOOLS.some((tool) => peer.tools.includes(tool)) ? "web" : "",
      installed.browser && peer.tools.includes("browser_open") ? "browser" : "",
      installed.host && HOST_TOOLS.some((tool) => peer.tools.includes(tool)) ? "host" : "",
      installed.desktop && peer.hostExecution && DESKTOP_TOOLS.some((tool) => peer.tools.includes(tool)) ? "pc" : "",
      installed.toss && FINANCE_TOOLS.some((tool) => peer.tools.includes(tool)) ? "toss" : "",
    ].filter(Boolean);
    const persona = peer.persona.trim();
    const identity = peer.id === ghost.id ? `ghost_id ${peer.id}; yourself, as a separate fresh-context Work` : `ghost_id ${peer.id}`;
    return [`- ${peer.name} (${identity})${persona ? `: ${persona.split("\n")[0]}` : ""}`, tags.length > 0 && `[${tags.join(" ")}]`]
      .filter(Boolean)
      .join(" ");
  });
  return `Ghosts you can delegate to:\n${rows.join("\n")}`;
}
