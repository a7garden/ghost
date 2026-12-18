import { statSync } from "node:fs";
import { dirname, join } from "node:path";
import { SettingsManager } from "@earendil-works/pi-coding-agent";
import { getSupportedThinkingLevels } from "@earendil-works/pi-ai";
import type { CodingSession, CodingThinking, PiContextUsage, PiSettings, PiSettingsOverrides } from "@ghost/contract";
import { invalid } from "../core/errors.ts";
import type { Ledger } from "../ledger/ledger.ts";
import type { CodingModels } from "./models.ts";

// Mirror the Pi coding profile without loading CLI credentials, packages or workspace settings.
const sdk = SettingsManager.inMemory({ compaction: { modelOverrides: {
  "openai-codex/gpt-6.3-astra": { reserveTokens: 40_960, keepRecentTokens: 32_768 },
} } });
const retry = sdk.getRetrySettings();
const defaults: PiSettings = {
  model: null, thinking: null,
  compaction: sdk.getCompactionSettings(),
  retry: { enabled: retry.enabled, maxRetries: retry.maxRetries, baseDelayMs: retry.baseDelayMs },
  steeringMode: sdk.getSteeringMode(), followUpMode: sdk.getFollowUpMode(),
  toolAllowlist: null, imageAutoResize: false,
};

// Pi's standalone loader looks for Photon next to the executable or in cwd.
// Do not turn it on when a compiled Host has no sidecar: Pi would omit the image.
const compiled = /\$bunfs|~BUN|%7EBUN/.test(import.meta.url);
const wasm = "photon_rs_bg.wasm";
const binaryDirectory = dirname(process.execPath);
const imageResizeAvailable = !compiled || [join(binaryDirectory, wasm), join(binaryDirectory, "photon", wasm), join(process.cwd(), wasm)]
  .some(path => statSync(path, { throwIfNoEntry: false })?.isFile());

function merge(base: PiSettings, overrides: PiSettingsOverrides): PiSettings {
  return { ...base, ...overrides, compaction: { ...base.compaction, ...overrides.compaction }, retry: { ...base.retry, ...overrides.retry } };
}

export function sdkPiSettings(config: PiSettings): NonNullable<Parameters<typeof SettingsManager.inMemory>[0]> {
  return { compaction: config.compaction, retry: config.retry, steeringMode: config.steeringMode,
    followUpMode: config.followUpMode, images: { autoResize: config.imageAutoResize }, cacheWarming: "off" };
}

export class PiConfig {
  constructor(private readonly ledger: Ledger, private readonly models: CodingModels) {}

  readonly imageResizeAvailable = imageResizeAvailable;

  defaults(model?: CodingSession["model"]): PiSettings {
    const config = merge(defaults, this.ledger.setting<PiSettingsOverrides>("pi.settings", {}));
    if (model && this.models.usesCodex(model.provider)) {
      const profile = sdk.getCompactionSettings({ provider: "openai-codex", id: model.model });
      // The global settings form saves all fields, even when only an unrelated option changed.
      for (const key of ["reserveTokens", "keepRecentTokens"] as const) {
        if (config.compaction[key] === defaults.compaction[key]) config.compaction[key] = profile[key];
      }
    }
    if (!this.imageResizeAvailable) config.imageAutoResize = false;
    return config;
  }

  overrides(id: string): PiSettingsOverrides {
    const config = this.ledger.setting<PiSettingsOverrides>(`pi.session.settings:${id}`, {});
    if (!this.imageResizeAvailable) delete config.imageAutoResize;
    return config;
  }
  effective(session: Pick<CodingSession, "id" | "model">): PiSettings {
    return merge(this.defaults(session.model), this.overrides(session.id));
  }

  toolAllowlist(id: string): PiSettings["toolAllowlist"] {
    const { toolAllowlist } = this.overrides(id);
    return toolAllowlist === undefined ? this.defaults().toolAllowlist : toolAllowlist;
  }

  preserveLegacySession(session: CodingSession): void {
    if (this.ledger.setting<PiSettingsOverrides | null>(`pi.session.settings:${session.id}`, null) === null) {
      this.saveOverrides(session.id, { model: session.model, thinking: session.thinking });
    }
  }

  context(id: string): PiContextUsage | null { return this.ledger.setting(`pi.session.context:${id}`, null); }

  saveContext(id: string, context?: PiContextUsage): void {
    if (context) this.ledger.putSetting(`pi.session.context:${id}`, context);
  }

  assertImageResize(enabled: boolean | undefined): void {
    if (enabled && !this.imageResizeAvailable) throw invalid("이 Host에서는 이미지를 자동 축소할 수 없습니다.");
  }

  /** `model` and `thinking` are the owner's last choice, written only by `remember`; an edit of the other defaults keeps them. */
  async saveDefaults(settings: PiSettings): Promise<PiSettings> {
    this.assertImageResize(settings.imageAutoResize);
    const { model, thinking } = this.defaults();
    const saved = { ...settings, model, thinking };
    this.ledger.putSetting("pi.settings", saved);
    return saved;
  }

  remember(model: NonNullable<PiSettings["model"]>, thinking: CodingThinking): void {
    this.ledger.putSetting("pi.settings", { ...this.ledger.setting<PiSettingsOverrides>("pi.settings", {}), model, thinking });
  }

  saveOverrides(id: string, overrides: PiSettingsOverrides): void {
    this.ledger.putSetting(`pi.session.settings:${id}`, overrides);
  }
  async selection(model?: PiSettings["model"], thinking?: PiSettings["thinking"], strict = false) {
    // An unsupported inherited level falls back to that model's default; an
    // explicit override is rejected by the same validation as session creation.
    const remembered = this.defaults().model;
    if (strict) return this.models.use(model ?? undefined, thinking ?? undefined, remembered);
    const selected = await this.models.use(model ?? undefined, undefined, remembered);
    if (thinking && getSupportedThinkingLevels(selected.model).includes(thinking)) selected.thinking = thinking;
    return selected;
  }
}
