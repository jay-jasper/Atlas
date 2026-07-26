export type DebateStage = "opening" | "arguing" | "closing";
export type DebateSide = 0 | 1;

export interface DebatePromptInput {
  readonly topic: string;
  readonly round: number;
  readonly side: DebateSide;
  readonly totalRounds: number;
  readonly opposingSpeech: string;
}

export function resolveDebateStage(
  round: number,
  totalRounds: number,
): DebateStage {
  const lastRound = Math.max(0, totalRounds - 1);
  if (round === 0) return "opening";
  if (round === lastRound) return "closing";
  return "arguing";
}

const STAGE_LABEL: Record<DebateStage, string> = {
  opening: "立论",
  arguing: "交锋",
  closing: "结辩",
};

export function buildDebatePrompt(input: DebatePromptInput): string {
  const {
    topic,
    round,
    side,
    totalRounds,
    opposingSpeech,
  } = input;
  if (!topic.trim()) throw new Error("debate-topic-empty");
  if (
    !Number.isInteger(totalRounds)
    || totalRounds < 1
    || totalRounds > 10
    || !Number.isInteger(round)
    || round < 0
    || round >= totalRounds
    || (side !== 0 && side !== 1)
  ) {
    throw new Error("debate-prompt-position");
  }
  const stage = resolveDebateStage(round, totalRounds);
  const role = side === 0 ? "正方" : "反方";
  const header = `你是辩论的${role}。辩论主题：${topic.trim()}\n`
    + `本轮为第 ${round + 1} 轮（共 ${totalRounds} 轮），当前阶段：${STAGE_LABEL[stage]}。\n\n`;
  const speech = opposingSpeech.trim();
  const quoted = speech
    ? `${side === 0 ? "反方" : "正方"}的发言：\n"""\n${speech}\n"""\n\n`
    : "";

  if (stage === "opening") {
    if (side === 0) {
      return `${header}请作为正方进行立论开场：明确核心立场，给出 2-3 条支撑论据，并简要界定关键概念。要求逻辑清晰、立场鲜明，300 字以内。`;
    }
    return `${header}${quoted}请作为反方进行立论：先亮明你的核心反方立场与论据，再针对正方立论中最薄弱的一处进行首次交锋。300 字以内。`;
  }
  if (stage === "arguing") {
    if (side === 0) {
      return `${header}${quoted}请进入交锋阶段：直接反驳反方最关键的一处论点，随后提出一条新的正向论据巩固本方立场，并可向反方抛出一个追问。300 字以内。`;
    }
    return `${header}${quoted}请进入交锋阶段：指出正方论证中的逻辑跳跃或论据不足，给出反方的新论据，并以一个尖锐的反问收尾。300 字以内。`;
  }
  if (side === 0) {
    return `${header}${quoted}请进入结辩阶段：总结本方核心立场与最强论据，正面回应反方最具威胁的一处反驳，并以一句有力的结语收束。不要引入全新论点。300 字以内。`;
  }
  return `${header}${quoted}请作为反方进行结辩：概括反方立场与最强反驳，正面回应正方本场最有力的一处论证，并以一句有力的结语收束全场。不要引入全新论点。300 字以内。`;
}
