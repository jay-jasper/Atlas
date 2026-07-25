import type { ProviderId } from "../providers/schema.js";

export type DiagnosticOperation =
  | "prepare"
  | "send"
  | "collect"
  | "retry"
  | "cancel";

export interface DiagnosticInput {
  readonly timestamp: number;
  readonly pluginVersion: string;
  readonly providerId: ProviderId;
  readonly selectorVersion: number;
  readonly operation: DiagnosticOperation;
  readonly completedSteps: number;
  readonly durationMs: number;
  readonly error: unknown;
}

export interface DiagnosticRecord {
  readonly timestamp: number;
  readonly pluginVersion: string;
  readonly providerId: ProviderId;
  readonly selectorVersion: number;
  readonly operation: DiagnosticOperation;
  readonly completedSteps: number;
  readonly durationMs: number;
  readonly errorCode: string;
}

function codeFrom(error: unknown): string {
  if (
    error
    && typeof error === "object"
    && "code" in error
    && typeof error.code === "string"
  ) {
    return error.code;
  }
  return "automation-failed";
}

export function createDiagnostic(input: DiagnosticInput): DiagnosticRecord {
  return Object.freeze({
    timestamp: input.timestamp,
    pluginVersion: input.pluginVersion,
    providerId: input.providerId,
    selectorVersion: input.selectorVersion,
    operation: input.operation,
    completedSteps: input.completedSteps,
    durationMs: input.durationMs,
    errorCode: codeFrom(input.error),
  });
}
