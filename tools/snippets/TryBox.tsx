// 试打框：在里面打缩写，看它展开。只在这个框里演，不读剪贴板，也不碰别的应用。
import { accent, fade, look, page, say, setting } from "atlas-sdk";
import { signal } from "nsh";
import { Input } from "nsh/base";
import { recase } from "./fill";
import { preview } from "./preview";
import { byName, type Draft } from "./store";
import { typed, type When } from "./typed";

/** 展开以后的样子；剪贴板和要填的写上说明。 */
export const sample = (draft: Pick<Draft, "body" | "rich">, uuid = "0000-0000") =>
  preview(draft, { now: new Date(), chinese: look().chinese, clipboard: say("现在复制着的文字", "what you copied last"), uuid: () => uuid, snippet: byName }, say("插入前填的", "what you fill in"));

export function TryBox(props: { label: string; all: () => { keyword: string; draft: Pick<Draft, "body" | "rich" | "cased"> }[]; done?: () => void }) {
  const now = signal("");
  const focused = signal(false);
  const change = (value: string) => {
    for (const { keyword, draft } of props.all()) {
      const hit = typed(value, keyword, setting<When | undefined>("when") ?? "now", setting("inside") === true);
      if (!hit) continue;
      try {
        now.set(hit.before + recase(sample(draft).plain, draft.cased ? hit.manner : "as") + hit.tail);
        return props.done?.();
      } catch {
        break; // 片段互相套成圈，上面的预览已经说了
      }
    }
    now.set(value);
  };
  return (
    <Input
      testID="try"
      multiline
      autoCorrect={false}
      autoCapitalize="none"
      accessibilityLabel={props.label}
      placeholder={props.label}
      value={now()}
      onChange={({ value }) => change(value)}
      onFocus={() => focused.set(true)}
      onBlur={() => focused.set(false)}
      style={{ height: 58, paddingVertical: 9, paddingHorizontal: 12, borderRadius: 10, fontSize: 14, lineHeight: 20, color: page().text, placeholderColor: page().sub, backgroundColor: page().panel, boxShadow: `0 0 0 ${focused() ? 2 : 1}px ${focused() ? fade(accent(), 0.55) : page().shore}` }}
    />
  );
}
