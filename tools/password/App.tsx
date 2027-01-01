import { clipboard, List, say, searchText, setting, toast, tool } from "atlas-sdk";
import { signal } from "nsh";
import { password, passwordBits, phrase, phraseBits, pin, type Rules } from "./make";

/** 搜索框里打数字就是要多长。 */
function Make() {
  const again = signal(0);
  const typed = () => Number(/^\s*(\d+)\s*$/.exec(searchText())?.[1] ?? 0);
  const rules = (): Rules => ({ length: typed() || Number(setting("length") ?? 20), symbols: setting<boolean>("symbols") ?? true, clear: setting<boolean>("clear") ?? true });
  const strength = (bits: number) => (bits >= 100 ? say("非常强", "very strong") : bits >= 70 ? say("强", "strong") : bits >= 45 ? say("一般", "fair") : say("弱", "weak"));
  const rows = () => {
    again();
    const words = typed() ? Math.min(12, Math.max(3, Math.round(typed() / 5))) : 5;
    return [
      ...[1, 2, 3].map((n) => ({ id: `password${n}`, value: password(rules()), note: strength(passwordBits(rules())) })),
      { id: "phrase", value: phrase(words), note: `${say("易读易输入", "easy to say and type")}${say("，", ", ")}${strength(phraseBits(words))}` },
      { id: "pin", value: pin(typed() >= 4 && typed() <= 12 ? typed() : 6), note: say("纯数字，仅适合锁屏密码", "digits only, suitable just for lock screens") },
    ];
  };
  const copy = async (text: string) => {
    await clipboard.write({ text, secret: true });
    toast(say("已复制，不会记入剪贴板历史", "Copied. Clipboard history won’t keep it."));
  };
  return (
    <List
      items={rows()}
      id={(row) => row.id}
      title={(row) => row.value}
      detail={(row) => row.note}
      selectFirst={searchText() !== ""}
      placeholder={say("长度（输入数字）", "Length (type a number)")}
      empty=""
      actions={(row) => [{ title: say("复制", "Copy"), run: () => copy(row.value) }]}
      always={[{ title: say("重新生成", "Generate new ones"), shortcut: "mod+r", run: () => again.update((n) => n + 1) }]}
    />
  );
}

tool({ make: { view: () => <Make /> } });
