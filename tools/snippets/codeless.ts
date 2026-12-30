// 写内容的输入框：显示的是 ⟦日期⟧ 这样的名字，存的是代码。面板和片段库都用。
import { effect, type InputRef, signal, untracked } from "nsh";
import { edit, type Mark, marks, nameOf, type Names, toBody, toShown } from "./tokens";

export function codeless(body: () => string, set: (body: string) => void) {
  const names: Names = new Map();
  let box: InputRef | undefined;
  const shown = signal(untracked(() => toShown(body(), names)));
  /** 光标在哪，用来知道停在哪一块上。 */
  const caret = signal(-1);
  /** 正要换掉输入框里的字。 */
  let fixing = false;
  effect(() => {
    const next = toShown(body(), names);
    untracked(() => fixing || shown() === next || shown.set(next));
  });
  return {
    names,
    shown,
    handle: (node: InputRef) => void (box = node),
    focus: () => box?.focus(),
    moved: (event: { start: number; end: number }) => caret.set(event.start === event.end ? event.end : -1),
    change(value: string): void {
      const next = edit(untracked(body), value, names);
      fixing = next.shown !== value;
      shown.set(value);
      set(next.body);
      if (!fixing) return;
      // 先认下用户打的，再换：直接换回原来的字，输入框当作没变，不会重画
      setTimeout(() => {
        fixing = false;
        shown.set(next.shown);
        box?.setSelection(next.caret);
        caret.set(next.caret);
      });
    },
    /** 在光标处放一个变量。 */
    add(code: string): void {
      box?.insertText(`⟦${nameOf(code, names)}⟧`);
      box?.focus();
    },
    /** 光标停着的那一块。 */
    at: (): (Mark & { code: string }) | undefined => {
      const mark = marks(shown()).find(({ start, end }) => caret() > start && caret() <= end);
      const code = mark && names.get(mark.name);
      return code ? { ...mark, code } : undefined;
    },
    /** 把一块换成另一段代码。写了名字的几处是同一个，一起换；没写名字的各是各的。 */
    swap(mark: Mark & { code: string }, code: string): void {
      const text = shown();
      const label = nameOf(code, names);
      const same = marks(text).filter((one) => one.name === mark.name && (/^\{argument\s*\}$/.test(mark.code) ? one.start === mark.start : true));
      let [out, last] = ["", 0];
      for (const one of same) {
        out += `${text.slice(last, one.start)}⟦${label}⟧`;
        last = one.end;
      }
      out += text.slice(last);
      const before = same.filter((one) => one.start < mark.start).length;
      set(toBody(out, names));
      caret.set(mark.end + (before + 1) * (label.length - mark.name.length));
    },
  };
}
export type Codeless = ReturnType<typeof codeless>;
