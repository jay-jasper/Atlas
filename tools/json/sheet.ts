// 和读表格的小程序说话。整张表在它那边，界面只拿看得见的几行，所以几十万行也不卡。
import { program, type Running, say } from "atlas-sdk";

export interface Column {
  name: string;
  /** 整列都是数，靠右写。 */
  number: boolean;
}
export interface About {
  kind: "table";
  name: string;
  rows: number;
  columns: Column[];
  json: boolean;
  /** 也能按层看。 */
  tree: boolean;
  /** 表格在 JSON 的哪个键里。 */
  base: string;
  encoding: string;
  delimiter: string;
  /** 有几行的格数和标题不一样。 */
  odd: number;
  openQuote: number | null;
}
/** 排不成表的 JSON，或者写错了的。 */
export interface Tree {
  kind: "tree";
  name: string;
  text: string;
}
export type Format = "csv" | "excel" | "tsv" | "json" | "markdown";
export interface Filter {
  column: number;
  how: How;
  text: string;
}
export type How = "has" | "hasnt" | "is" | "isnt" | "over" | "under" | "empty" | "filled";
export const HOWS: { value: How; title: () => string; bare?: boolean }[] = [
  { value: "has", title: () => say("包含", "contains") }, { value: "hasnt", title: () => say("不包含", "doesn’t contain") },
  { value: "is", title: () => say("等于", "is") }, { value: "isnt", title: () => say("不等于", "isn’t") },
  { value: "over", title: () => say("大于", "is over") }, { value: "under", title: () => say("小于", "is under") },
  { value: "empty", title: () => say("是空的", "is empty"), bare: true }, { value: "filled", title: () => say("不是空的", "isn’t empty"), bare: true },
];
/** 用户自己定的读法；空的是自动认。 */
export interface Reading {
  encoding: string;
  delimiter: string;
  headless: boolean;
}

/** 一问一答。`ended` 是它意外停了，表要重新打开。 */
export function reader(ended: () => void) {
  const waiting = new Map<number, { resolve: (value: never) => void; reject: (error: Error) => void }>();
  let running: Promise<Running> | undefined;
  let last = 0;
  let stopped = false;
  const start = () =>
    program.start<{ id: number; value?: unknown; error?: string }>("json", [], {
      message: ({ id, value, error }) => {
        const one = waiting.get(id);
        waiting.delete(id);
        if (error !== undefined) one?.reject(new Error(error));
        else one?.resolve(value as never);
      },
      end: () => {
        running = undefined;
        for (const one of waiting.values()) one.reject(new Error(say("没读完就停了，再打开一次", "It stopped before finishing. Open the file again")));
        waiting.clear();
        ended();
      },
    });
  return {
    async ask<T>(what: string, more: object = {}): Promise<T> {
      running ??= start();
      const now = await running.catch((error: unknown) => { running = undefined; throw error; });
      if (stopped) { void now.stop(); throw new Error("stopped"); }
      const id = ++last;
      const answer = new Promise<T>((resolve, reject) => waiting.set(id, { resolve: resolve as never, reject }));
      if (!(await now.send({ id, do: what, ...more }))) waiting.get(id)?.reject(new Error(say("没读完就停了，再打开一次", "It stopped before finishing. Open the file again")));
      return answer;
    },
    stop() {
      stopped = true;
      void running?.then((one) => one.stop(), () => {});
    },
  };
}

const wide = /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6]/g;
/** 大约多宽，按 13 号字。 */
const spanOf = (text: string) => text.length * 7.4 + (text.match(wide)?.length ?? 0) * 5.8;
/** 照标题和头几行定列宽，太长的截住，用户能自己拖。 */
export const widthOf = (name: string, rows: string[][], at: number) => Math.round(Math.min(320, Math.max(64, spanOf(name) + 52, ...rows.slice(0, 100).map((row) => spanOf(row[at] ?? "") + 32))));

/** 粘贴的一段像不像表格：头几行用同一种分隔符切出来一样多。真正怎么切由小程序定。 */
export function looksTable(text: string): boolean {
  if (/^\s*[[{"]/.test(text) && !/^\s*"[^"\n]*"\s*[,;\t|]/.test(text)) return false;
  const lines = text.split(/\r?\n/).filter((line) => line.trim()).slice(0, 5);
  if (lines.length < 2) return false;
  return ["\t", ",", ";", "|"].some((mark) => {
    const [first, ...rest] = lines.map((line) => line.replace(/"[^"]*"/g, "").split(mark).length);
    return first! > 1 && rest.every((count) => count === first);
  });
}
