// 从 Claude Code 和 Codex 的记录里数用量。Atlas 只给点名的几个数，对话不过来。
/** 每天每个模型用了多少。`write` 是写缓存（5 分钟的），`long` 是写一小时的缓存，`read` 是读缓存。 */
export interface Used {
  fresh: number;
  write: number;
  long: number;
  read: number;
  out: number;
}
/** 存进数据库的一行：编号、哪天、模型，和上面五个数。 */
export type Line = [id: string, day: string, model: string, fresh: number, write: number, long: number, read: number, out: number];
export interface CodexLimits {
  at: string;
  plan: string;
  rows: { used: number; minutes: number; resets: number }[];
}
/** 读到一个文件的哪了，接着读要记得的。 */
export interface Place {
  model: string;
  total: number;
}
type Row = Record<string, unknown>;

export const CLAUDE = {
  has: ['"usage"'],
  pick: ["type", "timestamp", "requestId", "message.id", "message.model", "message.usage.input_tokens", "message.usage.output_tokens", "message.usage.cache_creation_input_tokens", "message.usage.cache_read_input_tokens", "message.usage.cache_creation.ephemeral_1h_input_tokens"],
};
export const CODEX = {
  has: ['"token_count"', '"turn_context"'],
  pick: ["type", "timestamp", "payload.type", "payload.model", "payload.info.last_token_usage", "payload.info.total_token_usage.total_tokens", "payload.rate_limits"],
};
const int = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? Math.trunc(value) : 0);
const text = (value: unknown) => (typeof value === "string" ? value : "");
/** 按用户这里的日期算哪天。 */
export function dayOf(at: Date): string {
  return `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, "0")}-${String(at.getDate()).padStart(2, "0")}`;
}
function dayIn(row: Row): string | null {
  const at = new Date(text(row.timestamp));
  return Number.isNaN(at.getTime()) ? null : dayOf(at);
}

/** 同一条回答会写好几行，接着聊时还会抄到新文件里：编号一样的只算一次，留最后的数（存的时候比）。`from` 给没有编号的用。 */
export function claudeLines(rows: Row[], from: string): Line[] {
  return rows.flatMap((row, n): Line[] => {
    const [model, day] = [text(row["message.model"]), dayIn(row)];
    if (row.type !== "assistant" || !model || model === "<synthetic>" || !day || !CLAUDE.pick.slice(5).some((name) => name in row)) return [];
    const long = int(row["message.usage.cache_creation.ephemeral_1h_input_tokens"]);
    const id = `${text(row["message.id"])} ${text(row.requestId)}`;
    return [[id.length > 1 ? id : `${from} ${n}`, day, model, int(row["message.usage.input_tokens"]), int(row["message.usage.cache_creation_input_tokens"]) - long, long, int(row["message.usage.cache_read_input_tokens"]), int(row["message.usage.output_tokens"])]];
  });
}

/** 返回每天每个模型要加多少，和最新的额度。`place` 跟着变。 */
export function codexLines(rows: Row[], place: Place): { lines: Line[]; limits: CodexLimits | null } {
  const sums = new Map<string, Line>();
  let limits: CodexLimits | null = null;
  for (const row of rows) {
    if (row.type === "turn_context") {
      place.model = text(row["payload.model"]) || place.model;
      continue;
    }
    const day = dayIn(row);
    if (row["payload.type"] !== "token_count" || !day) continue;
    const said = (row["payload.rate_limits"] ?? {}) as Record<string, any>;
    const parts = [said.primary, said.secondary].filter((one) => typeof one === "object" && one !== null).map((one) => ({ used: Number(one.used_percent) || 0, minutes: int(one.window_minutes), resets: (Number(one.resets_at) || 0) * 1000 }));
    if (parts.length && (!limits || text(row.timestamp) > limits.at)) limits = { at: text(row.timestamp), plan: text(said.plan_type), rows: parts };
    // 同一个数会报好几遍，总数没变就不算
    const last = row["payload.info.last_token_usage"] as Record<string, unknown> | null | undefined;
    const total = int(row["payload.info.total_token_usage.total_tokens"]);
    if (typeof last !== "object" || last === null || total === place.total) continue;
    place.total = total;
    const [read, write, model] = [int(last.cached_input_tokens), int(last.cache_write_input_tokens), place.model || "codex"];
    const id = `codex ${day} ${model}`;
    const sum = sums.get(id) ?? [id, day, model, 0, 0, 0, 0, 0];
    sum[3] += Math.max(0, int(last.input_tokens) - read - write);
    sum[4] += write;
    sum[6] += read;
    sum[7] += int(last.output_tokens);
    sums.set(id, sum);
  }
  return { lines: [...sums.values()], limits };
}

/** 公开价格表里的一行，每个 token 多少美元。 */
export interface Price {
  input: number;
  output: number;
  read?: number | null;
  write?: number | null;
  long?: number | null;
}
/** 去掉最后的 `[1m]` 和 `-20260101` 这样的日期。 */
export function names(model: string): string[] {
  const plain = model.endsWith("]") ? model.split("[")[0]! : model;
  const short = plain.replace(/-20\d{6}$/, "");
  return [plain, short, `anthropic/${short}`, `openai/${short}`];
}
/** 不知道价格就是 `undefined`，不写 0。 */
export function cost(model: string, used: Used, table: Map<string, Price>): number | undefined {
  const price = names(model).map((name) => table.get(name)).find(Boolean);
  if (!price) return undefined;
  const write = price.write ?? price.input;
  return used.fresh * price.input + used.out * price.output + used.read * (price.read ?? price.input) + used.write * write + used.long * (price.long ?? write);
}
