export const BROADCAST_MODES = [
  "normal",
  "deepResearch",
  "imageGeneration",
] as const;

export type BroadcastMode = (typeof BROADCAST_MODES)[number];

export interface BroadcastPreparationOptions {
  readonly label: string;
  readonly mode: BroadcastMode;
}

export function assertBroadcastMode(value: string): asserts value is BroadcastMode {
  if (!(BROADCAST_MODES as readonly string[]).includes(value)) {
    throw new Error(`invalid-broadcast-mode:${value}`);
  }
}
