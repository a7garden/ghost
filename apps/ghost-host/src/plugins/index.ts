import type { HostPlugin } from "./registry.ts";
import { BROWSER_TOOLS, DESKTOP_TOOLS, FINANCE_TOOLS, MAIL_TOOLS } from "@ghost/contract";
import type { Core } from "../core/core.ts";
import type { BrowserPort, DesktopPort, SandboxEnvFactory, VaultPort } from "../integrations/ports.ts";
import type { MailService } from "../integrations/mail.ts";
import type { TossCredential, TossPort } from "../integrations/toss.ts";
import type { CodingUiRegistry } from "../tools/ui-call.ts";
import { browserInstructions, createBrowserTools } from "../tools/browser.ts";
import { createVaultTools, vaultInstructions } from "../tools/vault.ts";
import { CONNECTION_INSTRUCTIONS, createConnectionTools } from "../tools/connections.ts";
import { createDesktopTools, DESKTOP_INSTRUCTIONS } from "../tools/desktop.ts";
import { createMailTools, MAIL_INSTRUCTIONS } from "../tools/mail.ts";
import { createTossTools, TOSS_INSTRUCTIONS } from "../tools/toss.ts";

export interface PluginServices {
  browser?: BrowserPort | null;
  handoff?: boolean;
  vault?: (VaultPort & { apiCredential?(ghostId: string, origin: string): TossCredential }) | null;
  desktop?: DesktopPort | null;
  codingUi?: CodingUiRegistry;
  mail?: MailService | null;
  toss?: TossPort | null;
}

export function builtins({ core, sandbox, browser = null, vault = null, handoff = true, codingUi, desktop, mail, toss }:
  PluginServices & { core: Core; sandbox: SandboxEnvFactory }): HostPlugin[] {
  const plugins: HostPlugin[] = [];
  const fill = vault && { itemFor: vault.itemFor.bind(vault), reveal: vault.reveal.bind(vault) };
  if (browser) plugins.push({
    extension: createBrowserTools(core, browser, { sandbox, vault: fill, handoff }, codingUi),
    visible: view => view.active(BROWSER_TOOLS),
    instructions: browserInstructions(!!vault, handoff),
  });
  if (vault) plugins.push({
    extension: createVaultTools(core, { listFor: vault.listFor.bind(vault), generateLogin: vault.generateLogin.bind(vault) }),
    visible: view => view.prefix("vault_") || view.active(["browser_fill_secret", "browser_fill_card"]),
    instructions: vaultInstructions(!!browser),
  });
  if (core.activitySources) plugins.push({
    extension: createConnectionTools(core, { sources: core.activitySources, vault: fill, browser }),
    visible: view => view.prefix("connection_"),
    instructions: [CONNECTION_INSTRUCTIONS,
      browser && handoff ? "Use browser_handoff for login/SSO/2FA." : "",
      vault ? "Use vault_request if the issuer cannot expose its key in an input field." : "",
    ].filter(Boolean).join(" "),
  });
  if (desktop) plugins.push({
    extension: createDesktopTools(core, desktop, codingUi),
    visible: view => view.hostExecution && view.active(DESKTOP_TOOLS),
    instructions: DESKTOP_INSTRUCTIONS,
  });
  if (mail) plugins.push({
    extension: createMailTools(core, mail), visible: view => view.active(MAIL_TOOLS), instructions: MAIL_INSTRUCTIONS,
  });
  if (toss && vault?.apiCredential) plugins.push({
    extension: createTossTools(core, { apiCredential: vault.apiCredential.bind(vault) }, toss),
    visible: view => view.active(FINANCE_TOOLS), instructions: TOSS_INSTRUCTIONS,
  });
  return plugins;
}
