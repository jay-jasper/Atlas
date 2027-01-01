// 填密钥的一格。存好以后只说“存好了”，工具自己也读不出来；换了地址要重填。
import { say, secrets, TextField } from "atlas-sdk";
import { cleanup, effect, signal } from "nsh";

export interface KeyFieldProps {
  label: string;
  /** 存成什么名字。 */
  name: string;
  /** 用在哪个地址。 */
  home: string;
  note?: string;
  testID?: string;
  /** 存以前收拾一下，例如去掉多贴的字。 */
  tidy?: (value: string) => string;
}
/** 打了还没存的，和它们归哪里。一个工具里同时最多一页在填。 */
const drafts = new Map<string, { value: string; home: string }>();
/** 存过几次，界面跟着看有没有。 */
const saved = signal(0);
/** 把打好的存起来。要用密钥以前先叫一下；离开那一页时自己会存。 */
export async function keepKeys(): Promise<void> {
  for (const [name, { value, home }] of drafts) {
    if (value.trim() && home.trim()) await secrets.set(name, value.trim(), { for: home });
    drafts.delete(name);
  }
  saved.update((n) => n + 1);
}
export function KeyField(props: KeyFieldProps) {
  const typed = signal("");
  const has = signal(false);
  effect(() => {
    const [name, home] = [props.name, props.home, saved()];
    typed.set(drafts.get(name)?.value ?? "");
    if (drafts.has(name)) drafts.set(name, { ...drafts.get(name)!, home });
    secrets.has(name, { for: home }).then((yes) => name === props.name && has.set(yes), () => has.set(false));
  });
  cleanup(() => void keepKeys().catch((error: unknown) => console.warn(String(error))));
  return (
    <TextField
      testID={props.testID}
      label={props.label}
      value={typed()}
      secret
      placeholder={has() ? say("已保存。如需更换，请在此输入新的内容。", "Saved. Type here to replace it.") : ""}
      note={props.note}
      onChange={(value) => {
        typed.set(value);
        if (value) drafts.set(props.name, { value: props.tidy?.(value.trim()) ?? value, home: props.home });
        else drafts.delete(props.name);
      }}
    />
  );
}
