// 贴进来的是什么：像时间的换成时间，像编码的解开。选中文字打开 Atlas 时直接给答案，也是用它。
import { type Result, say } from "atlas-sdk";
import { times } from "./clock";
import { convert, readJwt } from "./codes";

/** 和清单里的 `results` 是同一条，写成两半，免得时间也拿去当编码猜。 */
export const CODE = String.raw`^\s*eyJ[\w-]+\.[\w-]+\.[\w-]*\s*$|%[0-9A-Fa-f]{2}|^\s*https?://\S+\?\S+=|&(#\d+|#x[0-9a-fA-F]+|[a-z]+);|\\u[0-9a-fA-F]{4}|^\s*[A-Za-z0-9+/_-]{12,}={0,2}\s*$`;
export const TIME = String.raw`^\s*\d{9,19}\s*$|\d{1,2}[:：]\d{2}|\d{4}-\d{1,2}-\d{1,2}|\b\d{1,2}\s*[ap]m\b|\d\s*[点點]|^\s*([\d*/,\-]+\s+){4}[\d*/,\-a-z]+\s*$`;
const isCode = new RegExp(CODE);
const isTime = new RegExp(TIME, "i");

const rows = (text: string, all: boolean): Result[] => convert(text, all).map(({ title, zh, en }) => ({ title, note: say(zh, en) }));
/** 解开以后是什么。令牌带着过期时间的，也写出来。 */
export function opened(text: string): Result[] {
  const found = rows(text, false);
  const expires = readJwt(text)?.expires;
  if (expires === undefined) return found;
  return [...found, { title: new Date(expires).toLocaleString(), note: expires < Date.now() ? say("已过期", "Expired") : say("到这时过期", "Expires") }];
}
/** 编码成别的写法。 */
export function encoded(text: string): Result[] {
  const seen = new Set(rows(text, false).map((row) => row.title));
  return rows(text, true).filter((row) => !seen.has(row.title));
}
export const both = (text: string) => [...opened(text), ...encoded(text)];
export const guess = (text: string): Result[] => [...(isTime.test(text) ? times(text, false) : []), ...(isCode.test(text) ? opened(text) : [])];
