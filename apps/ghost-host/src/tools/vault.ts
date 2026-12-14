import { defineTool } from "./define.ts";
import { Type } from "typebox";
import { defineExtension, type Extension } from "@earendil-works/pi-durable";
import { SecureFormRequest, VaultItemKind, validate } from "@ghost/contract";
import type { Core } from "../core/core.ts";
import { idFor } from "../core/ids.ts";
import type { VaultPort } from "../integrations/ports.ts";
import { normalizeOrigin } from "../stores/vault.ts";
import { invalid } from "../core/errors.ts";
import { errorResult, requireAllowed } from "./shared.ts";

export const vaultInstructions = (browser: boolean) => "Use vault_list by exact HTTPS origin and hints. Use vault_request for a secure owner form, never credentials in chat. vault_generate_login saves generated passwords without revealing them (200 Ghost-created items per Ghost)." + (browser ? " Fill credentials with browser_fill_secret and cards with browser_fill_card. Contact items hold the owner's name, phone, email, address, addressDetail and postalCode for forms; these are not secrets, so use browser_fill." : "");

export function createVaultTools(core: Core, vault: Pick<VaultPort, "listFor" | "generateLogin">): Extension {
  return defineExtension({
    name: "ghost.vault",
    tools: [
      defineTool({
        name: "vault_list", description: "List granted vault metadata only. Exact HTTPS origin filter; owner hints help choose an item. No secret values are returned.",
        parameters: Type.Object({ origin: Type.Optional(Type.String({ maxLength: 2048 })), kind: Type.Optional(VaultItemKind) }), replay: "safe",
        async execute(args, api) {
          try {
            const scope = requireAllowed(core, api, "vault_list");
            const items = vault.listFor(scope.ghost.id, { ...args, origin: args.origin === undefined ? undefined : normalizeOrigin(args.origin) });
            return { output: [{ type: "text", text: items.length ? items.map((item) => JSON.stringify(item)).join("\n") : "No granted vault items." }] };
          } catch (error) { return errorResult(error); }
        },
      }),
      defineTool({
        name: "vault_request", description: "Ask the owner for credentials using a secure form, never chat. The answer contains only the new item id, kind and title.",
        parameters: Type.Object({ kind: VaultItemKind, origin: Type.Optional(Type.String({ maxLength: 2048 })), title: Type.Optional(Type.String({ minLength: 1, maxLength: 256 })), reason: Type.String({ minLength: 1, maxLength: 2048 }) }), replay: "unsafe",
        async execute(args, api) {
          try {
            const scope = requireAllowed(core, api, "vault_request");
            const secureForm = { kind: args.kind, origin: args.origin === undefined ? null : normalizeOrigin(args.origin), title: args.title ?? null, reason: args.reason };
            if (!validate(SecureFormRequest, secureForm)) throw invalid("invalid secure form request");
            const decision = core.decisions.ask(scope.conversation.id, args.title ?? `Provide ${args.kind}`, args.reason, [], idFor(scope.conversation.id, api.callId), { secureForm });
            return { output: [{ type: "text", text: `Secure form requested (${decision.id}). The owner answers in the vault, not chat.` }] };
          } catch (error) { return errorResult(error); }
        },
      }),
      defineTool({
        name: "vault_generate_login", description: "Reuse an existing granted login for the exact HTTPS origin and username, otherwise save a cryptographically generated password. At most 200 Ghost-created items per Ghost; owner items do not count. Returns metadata only, never the password.",
        parameters: Type.Object({ origin: Type.String({ maxLength: 2048 }), username: Type.String({ maxLength: 512 }), title: Type.Optional(Type.String({ minLength: 1, maxLength: 256 })) }), replay: "unsafe",
        async execute(args, api) {
          try {
            const scope = requireAllowed(core, api, "vault_generate_login");
            const saved = await core.effects.run({ conversationId: scope.conversation.id, callId: api.callId, tool: "vault_generate_login", input: args, summary: "Generate login without revealing credentials" }, async () => {
              requireAllowed(core, api, "vault_generate_login");
              const item = vault.generateLogin(scope.ghost.id, { ...args, origin: normalizeOrigin(args.origin) }, idFor(scope.conversation.id, api.callId));
              return JSON.stringify(item);
            });
            return { output: [{ type: "text", text: saved }] };
          } catch (error) { return errorResult(error); }
        },
      }),
    ],
  });
}
