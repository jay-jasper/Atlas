// 把一个脚本说成 AI 能用的一项。脚本什么都做得到，所以都算“会改东西”，每次都问用户。
import type { AbilityInfo, AbilityInput } from "atlas-sdk";
import type { Header } from "./header";

const key = (n: number) => `value${n + 1}`;
export function offer(script: Header & { id: string }): AbilityInfo {
  const input = Object.fromEntries(script.arguments.map((a, n) => {
    const name = a.placeholder || key(n);
    const options = [...new Set(a.options.map((one) => one.value))];
    return [key(n), { type: options.length ? ("choice" as const) : ("text" as const), title: { zh: name, en: name }, describe: name, ...(options.length && { options }), ...(a.optional && { optional: true }) }];
  }));
  return {
    id: script.id, title: { zh: script.title, en: script.title }, effect: "change", private: true, input, output: { code: "number", output: "text", errors: "text" },
    describe: `Run the user's own script "${script.title}". ${script.description}`.trim().slice(0, 500),
  };
}
export const valuesOf = (script: Header, input: AbilityInput) => script.arguments.map((a, n) => { const value = String(input[key(n)] ?? ""); return a.encoded ? encodeURIComponent(value) : value; });
