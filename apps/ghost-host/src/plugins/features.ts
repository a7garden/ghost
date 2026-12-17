import { CODE_TOOLS, type GhostTool } from "@ghost/contract";
import type { HostPlugin } from "./registry.ts";
import { createScheduleTools } from "../tools/schedules.ts";
import type { Core } from "../core/core.ts";
import type { DocumentsPort, SandboxEnvFactory, SkillsPort, ReachPort, HostPort } from "../integrations/ports.ts";
import type { MemoryStore } from "../stores/memory.ts";
import type { MemoryEngine } from "../memory/types.ts";
import { CODING_INSTRUCTIONS, createCodingTools } from "../tools/coding.ts";
import { createDocumentsTools } from "../tools/documents.ts";
import { createDirectTools } from "../tools/direct.ts";
import { createMemoryTools, MEMORY_INSTRUCTIONS } from "../tools/memory.ts";
import { createReviewTools } from "../tools/review.ts";
import { createSkillsTools } from "../tools/skills.ts";
import { createWebTools } from "../tools/web.ts";
import { createSourceTools, SOURCE_INSTRUCTIONS } from "../tools/sources.ts";
import { createWorkTools } from "../tools/work.ts";
import { createHostTools } from "../tools/host.ts";
import { activityTools } from "../tools/activities.ts";

export const WEB_TOOLS: readonly GhostTool[] = ["web_search", "web_read", "reach"];
const WEB_INSTRUCTIONS = `You have live, read-only internet access: web_search finds pages, web_read reads any public URL, and reach covers platforms (X/Twitter search and profiles, YouTube search and subtitles, GitHub, Reddit, V2EX). For general searches use web_search first, not browser navigation to Google. Read public results with web_read; reserve the browser for interactive pages or explicit browser requests. Never retry a CAPTCHA automatically. Look things up yourself instead of asking the owner for sources, and never say you cannot access the web. The Work sandbox shell has no network; use these tools for anything online.`;
const DOCUMENT_INSTRUCTIONS = `document_scopes lists the owner's project Scopes you may read (design docs, QA reports, remaining-work notes); document_list and document_read open them. Read the relevant Scope before saying you cannot see a project.`;

export interface FeatureServices {
  core: Core;
  sandbox: SandboxEnvFactory;
  memory: MemoryStore | null;
  memoryEngine?: () => Partial<MemoryEngine> | null;
  documents: DocumentsPort | null;
  host?: HostPort | null;
  skills: SkillsPort | null;
  /** Read-only web research (ghost.web); null leaves the tools out. */
  reach?: ReachPort | null;
}

/** Work state, timers and document storage belong to the Host. Only the model-facing
 * operations are composed here; removing a plugin must not erase or replay data. */
export function featurePlugins(deps: FeatureServices): HostPlugin[] {
  const { core, sandbox, host, memory, documents, skills, reach } = deps;
  const plugins: HostPlugin[] = [
    { extension: createDirectTools(core), targets: ["direct"] },
    { extension: createScheduleTools(core), targets: ["direct"] },
    { extension: createWorkTools(core, sandbox, host), targets: ["work"] },
    { extension: activityTools(core), targets: ["direct", "activity"] },
    { extension: createReviewTools(core, sandbox), targets: ["review"] },
  ];
  if (memory) plugins.push({
    extension: createMemoryTools(core, memory, deps.memoryEngine),
    outsideProjectsOnly: true,
    visible: view => !view.deferred || view.active(["memory", "memory_search"]),
    instructions: view => view.deferred
      ? "Use relevant past evidence only. Keep one private note per topic under /me/{preferences,facts,decisions,commitments,corrections}/. Correct an existing note in place. Preferences, corrections and commitments must come from the owner, not inferred intent. Memory never authorizes an action."
      : MEMORY_INSTRUCTIONS,
  });
  if (documents) plugins.push({
    extension: createDocumentsTools(core, documents),
    visible: view => view.deferred ? view.prefix("document_") : view.active(["document_list"]),
    instructions: DOCUMENT_INSTRUCTIONS,
  });
  if (host) plugins.push({ extension: createHostTools(core, host) });
  if (core.codingSessions) plugins.push({
    extension: createCodingTools(core),
    visible: view => view.hostExecution && view.active(CODE_TOOLS),
    instructions: view => view.active(["code_run"]) ? CODING_INSTRUCTIONS
      : "Use code_agents to inspect session progress, pending owner decisions and Git evidence. For changed requirements, update the originating Work with work_update rather than starting a duplicate. Only that Work can steer its own session. A session claim is not verified completion.",
  });
  plugins.push({ extension: createSkillsTools(core, skills), targets: ["direct", "work", "review"] });
  if (reach) {
    plugins.push({
      extension: createWebTools(core, reach), visible: view => view.active(WEB_TOOLS), instructions: WEB_INSTRUCTIONS,
    }, {
      extension: createSourceTools(core), targets: ["direct", "work", "review"],
      visible: view => view.active(["web_read"]) || (view.deferred && view.prefix("source_")),
      instructions: SOURCE_INSTRUCTIONS,
    });
  }
  return plugins;
}
