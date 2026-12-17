import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

// This is the only registered tool. No real Host, project, connector or file access.
export default function (pi: ExtensionAPI) {
  const definition = JSON.parse(process.env.GHOST_PROBE_SEARCH!);
  pi.registerTool({
    ...definition, label: "Tool choice",
    async execute() {
      return { content: [{ type: "text", text: "This is a first-action evaluation. The search has been recorded. Stop here." }], details: {} };
    },
  });
}
