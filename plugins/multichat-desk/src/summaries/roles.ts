import rawAssets from "./prompts/roles.json";

export type SummaryRoleId =
  | "comprehensive-best"
  | "fact-checker"
  | "debate-verdict"
  | "final-draft";

export interface SummaryRole {
  readonly upstreamId: string;
  readonly id: SummaryRoleId;
  readonly name: string;
  readonly description: string;
  readonly schemaVersion: 1;
  readonly systemPrompt: string;
}

const approvedIds: Readonly<Record<string, SummaryRoleId>> = Object.freeze({
  "1": "comprehensive-best",
  "2": "fact-checker",
  "3": "debate-verdict",
  "4": "final-draft",
});

export function parsePromptAsset(value: unknown): SummaryRole {
  if (!value || typeof value !== "object") throw new Error("summary-role-asset");
  const candidate = value as Record<string, unknown>;
  if (
    typeof candidate.upstreamId !== "string"
    || typeof candidate.id !== "string"
    || typeof candidate.name !== "string"
    || !candidate.name.trim()
    || typeof candidate.description !== "string"
    || !candidate.description.trim()
    || candidate.schemaVersion !== 1
    || typeof candidate.systemPrompt !== "string"
    || !candidate.systemPrompt.includes("# Output Format")
  ) {
    throw new Error("summary-role-asset");
  }
  const approved = approvedIds[candidate.upstreamId];
  if (!approved || candidate.id !== approved) throw new Error("summary-role-id");
  return {
    upstreamId: candidate.upstreamId,
    id: approved,
    name: candidate.name,
    description: candidate.description,
    schemaVersion: 1,
    systemPrompt: candidate.systemPrompt,
  };
}

export const SUMMARY_ROLES: readonly SummaryRole[] = Object.freeze(
  rawAssets.map((asset) => Object.freeze(parsePromptAsset(asset))),
);

export const DEFAULT_SUMMARY_ROLE_ID: SummaryRoleId = "comprehensive-best";

const rolesById = new Map(SUMMARY_ROLES.map((role) => [role.id, role]));

export function summaryRoleById(id: SummaryRoleId): SummaryRole {
  const role = rolesById.get(id);
  if (!role) throw new Error(`summary-role-missing:${id}`);
  return role;
}
