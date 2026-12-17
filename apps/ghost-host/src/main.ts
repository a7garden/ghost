#!/usr/bin/env bun
import { resolve } from "node:path";
import { registerBunOAuthFlows } from "@earendil-works/pi-ai/bun-oauth";
import { openApp, serve } from "./app.ts";
import { toolHealth, toolChecks } from "./tool-health.ts";
import { backup } from "./backup.ts";
import { loadConfig } from "./config.ts";
import { runImport } from "./import/index.ts";
import { buildIdentity } from "./update/identity.ts";
import { execResponsible } from "./integrations/responsible.ts";
import { installService } from "./update/service.ts";
import { serveTerminalBroker } from "./terminal/broker-server.ts";

const USAGE = `ghost — one process for every Ghost

  ghost serve                      run the host (state root: $GHOST_ROOT or ~/Library/Application Support/Ghost)
  ghost import --from <old-root> [--artifacts <worker-root>]...
                                   copy a pre-Bun state root into an empty state root
  ghost backup <dir>               consistent ledger.db + pi.db copies, coding session records and backup.json, safe while serving
  ghost doctor                     check the state root and configuration
  ghost tool-health [--days 7]     read-only local tool diagnostics and failure rates (1-90 days)
  ghost version                    print release identity JSON
  ghost service install [--no-load] install the Host launchd service

  --root <dir>                     override the state root`;

function option(args: string[], name: string): string | undefined {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
}

async function main(argv: string[]) {
  const [command, ...args] = argv;
  // Internal: a launcher the Host writes for programs that must answer to macOS privacy themselves.
  // Runs before configuration, since it replaces this process with the program.
  if (command === "exec-responsible" && args[0]) execResponsible(args[0], args.slice(1));
  if (command === "terminal-broker") {
    const root = option(args, "--root");
    if (!root) throw new Error("missing terminal broker root");
    await serveTerminalBroker(resolve(root));
    return;
  }
  const config = loadConfig(process.env, option(args, "--root"));

  switch (command) {
    case "version":
      console.log(JSON.stringify(buildIdentity));
      return;

    case "service":
      if (args[0] !== "install" || args.slice(1).some((arg, index, all) => arg !== "--no-load" && arg !== "--root" && all[index - 1] !== "--root")) throw new Error("ghost service install [--no-load] [--root <dir>]");
      console.log(JSON.stringify(await installService({ root: config.root, noLoad: args.includes("--no-load") })));
      return;

    case "serve":
      await serve(config);
      return;

    case "import": {
      const from = option(args, "--from");
      if (!from) throw new Error("ghost import needs --from <old-root>");
      if (resolve(from) === config.root) throw new Error("import into a different state root than the source");
      const app = await openApp(config);
      try {
        const artifactRoots = args.flatMap((arg, index) => (arg === "--artifacts" && args[index + 1] ? [resolve(args[index + 1]!)] : []));
        const report = await runImport({ from: resolve(from), artifactRoots, ledger: app.ledger, engine: app.engine, core: app.core, log: (line) => console.log(line) });
        console.log(JSON.stringify(report, null, 2));
      } finally {
        await app.close();
      }
      return;
    }

    case "backup": {
      const target = args.find((arg) => !arg.startsWith("--") && arg !== option(args, "--root"));
      if (!target) throw new Error("ghost backup needs a target directory");
      console.log(JSON.stringify(backup(config.root, resolve(target)), null, 2));
      return;
    }

    case "tool-health": {
      const report = toolHealth(config, args.includes("--days") ? Number(option(args, "--days")) : 7);
      console.log(JSON.stringify(report, null, 2));
      if (report.coverage.host === "unreadable") process.exitCode = 1;
      return;
    }

    case "doctor": {
      const app = await openApp(config);
      try {
        const status = app.engine.status();
        const ghosts = app.ledger.ghosts();
        console.log(JSON.stringify({ root: config.root, port: config.port, sandbox: config.sandbox.kind, memory: "built-in", ghosts: ghosts.length, engine: status, toolChecks: toolChecks(config) }, null, 2));
        if (!status.ready) process.exitCode = 1;
      } finally {
        await app.close();
      }
      return;
    }

    default:
      console.log(USAGE);
      if (command && command !== "help" && command !== "--help") process.exitCode = 2;
  }
}

// pi-ai's default OAuth loader uses runtime paths, which do not exist inside a standalone binary.
registerBunOAuthFlows();

main(process.argv.slice(2)).catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
