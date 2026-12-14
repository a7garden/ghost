import type { Core } from "../core/core.ts";
import { createLiveCallEngine } from "../integrations/calls-live.ts";
import { createLocalCallEngine } from "../integrations/calls-local.ts";

/** Voice is a serving-time provider, not a tool or a dependency of a headless session. */
export function startVoice(core: Core, speechUrl: string | undefined, log: (message: string, error: unknown) => void) {
  const live = createLiveCallEngine({ core });
  const engines: { stop(): void }[] = [live];
  core.calls.register("realtime", live);
  try {
    const local = createLocalCallEngine({ core, speechUrl: speechUrl ?? "http://127.0.0.1:62076" });
    engines.push(local);
    local.start();
    core.calls.register("local", local);
  } catch (error) {
    log("로컬 음성 통화 엔진을 시작하지 못했습니다.", error);
  }
  return {
    stop() {
      const errors: unknown[] = [];
      for (const engine of engines) {
        try { engine.stop(); } catch (error) { errors.push(error); }
      }
      if (errors.length) throw new AggregateError(errors, "failed to stop voice engines");
    },
  };
}
