import type { ToolExecutionApi, ToolExecutionResult } from "@earendil-works/pi-durable";
import type { Static, TSchema } from "typebox";
import { Check } from "typebox/value";
import { NoEffect } from "../core/effects.ts";
import { invalid } from "../core/errors.ts";
import { defineTool } from "./define.ts";
import { errorResult } from "./shared.ts";

/** Bound by the Host to its real ledger conversation and the current coding turn. Never model arguments. */
export interface CodingUiCall {
  hostConversationId: string;
  callId: string;
  taskId: string;
  assertCurrent: () => void;
}

export type CodingUiRegistry = Map<string, {
  description: string;
  parameters: TSchema;
  execute(args: Record<string, unknown>, call: CodingUiCall, signal?: AbortSignal): Promise<ToolExecutionResult>;
}>;

export type UiToolCall = (Pick<ToolExecutionApi, "conversationId" | "callId" | "taskId"> | CodingUiCall) & { signal?: AbortSignal };

const immediateOnly = { deferApproval: false };
export const uiEffectOptions = (call: UiToolCall) => "hostConversationId" in call ? immediateOnly : undefined;

/** The adapter has not dispatched yet, so permission failures here never make an effect uncertain. */
export function uiDispatch(check: () => void): () => void {
  return () => {
    try { check(); }
    catch (error) {
      if (error instanceof NoEffect) throw error;
      throw new NoEffect(error instanceof Error ? error.message : String(error));
    }
  };
}

/** One implementation for both runtimes; only the caller identity and schema validation adapters differ. */
export function defineUiTool<T extends TSchema>(registry: CodingUiRegistry | undefined, tool: {
  name: string;
  description: string;
  codingDescription?: string;
  parameters: T;
  replay: "safe" | "unsafe";
  execute(args: Static<T>, call: UiToolCall): Promise<ToolExecutionResult>;
}) {
  const { name, description, codingDescription, parameters, execute, replay } = tool;
  registry?.set(name, {
    description: codingDescription ?? description, parameters,
    async execute(args, call, signal) {
      try {
        if (!Check(parameters, args)) throw invalid(`Invalid arguments for ${name}`);
        return await execute(args, {
          ...call, signal,
          assertCurrent: uiDispatch(() => {
            if (signal?.aborted) throw new NoEffect("Coding UI call was cancelled");
            call.assertCurrent();
          }),
        });
      } catch (error) { return errorResult(error); }
    },
  });
  return defineTool({ name, description, parameters, replay, execute: (args, api, context) => execute(args, {
    conversationId: api.conversationId, taskId: api.taskId, callId: api.callId, signal: context?.abortSignal,
  }) });
}
