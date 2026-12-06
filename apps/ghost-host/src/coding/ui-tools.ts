import { defineTool } from "@earendil-works/pi-coding-agent";
import type { OrchestrationAgent } from "@ghost/contract";
import { forbidden } from "../core/errors.ts";
import { idFor, newId } from "../core/ids.ts";
import type { CodingUiRegistry } from "../tools/ui-call.ts";
import type { CodingRequester } from "./ports.ts";
import type { CodingUiAuthority } from "./ui-authority.ts";

export interface CodingUi {
  registry: CodingUiRegistry;
  authority: Pick<CodingUiAuthority, "catalog" | "bind">;
}

const observation = ["browser_read", "browser_snapshot", "browser_screenshot", "desktop_apps", "desktop_snapshot", "desktop_screenshot"];
export function roleAllowsUi(role: OrchestrationAgent, name: string): boolean {
  return role.tools.includes(name.startsWith("browser_") ? "browser" : "desktop") && (!role.readOnly || observation.includes(name));
}

export function codingUiTools(ui: CodingUi, names: string[], id: string, requester: CodingRequester, currentTurn: (name: string) => number | null) {
  const agentId = newId(); // The provider's tool call ID is not unique across agents or turns.
  return names.map(name => {
    const tool = ui.registry.get(name)!;
    return defineTool({ name, label: name, description: tool.description, parameters: tool.parameters, executionMode: "sequential",
      async execute(callId, args, signal) {
        signal?.throwIfAborted();
        const turn = currentTurn(name);
        if (turn === null) throw forbidden("This coding turn does not allow this UI tool");
        const check = () => {
          signal?.throwIfAborted();
          if (currentTurn(name) !== turn) throw forbidden("This coding turn no longer allows this UI tool");
        };
        const binding = ui.authority.bind(id, requester, name);
        const taskId = idFor(agentId, String(turn));
        const result = await tool.execute(args as Record<string, unknown>, { hostConversationId: binding.hostConversationId, taskId, callId: idFor(taskId, callId),
          assertCurrent() { check(); binding.assertCurrent(); } }, signal);
        if (result.isError) throw new Error(result.output?.flatMap(part => part.type === "text" ? [part.text] : []).join("\n") || `${name} failed`);
        return { content: result.output ?? [], details: undefined };
      },
    });
  });
}
