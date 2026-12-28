import { clipboard, List, say, searchText, toast, tool } from "atlas-sdk";
import { signal } from "nsh";
import { KINDS } from "./ids";

const MOST = 1000;

/** 搜索框里打数字就是要几个。 */
function Make() {
  const again = signal(0);
  const count = () => Math.min(MOST, Math.max(1, Number(/^\s*(\d+)\s*$/.exec(searchText())?.[1] ?? 1)));
  const rows = () => {
    again();
    return KINDS.map((kind) => ({ ...kind, value: Array.from({ length: count() }, kind.make).join("\n") }));
  };
  const copy = async (text: string) => {
    await clipboard.write({ text });
    toast(count() > 1 ? say(`已复制 ${count()} 个`, `Copied ${count()}`) : say("已复制", "Copied"));
  };
  return (
    <List
      items={rows()}
      id={(row) => row.id}
      title={(row) => (count() > 1 ? say(`${count()} 个 ${row.name}`, `${count()} × ${row.name}`) : row.value)}
      detail={(row) => `${row.name}，${say(row.zh, row.en)}`}
      selectFirst={searchText() !== ""}
      placeholder={say("要几个？打数字", "How many? Type a number")}
      empty=""
      actions={(row) => [
        { title: say("复制", "Copy"), run: () => copy(row.value) },
        { title: say("复制大写的", "Copy in uppercase"), shortcut: "shift+enter", run: () => copy(row.value.toUpperCase()) },
      ]}
      always={[{ title: say("换一批", "Make new ones"), shortcut: "mod+r", run: () => again.update((n) => n + 1) }]}
    />
  );
}

tool({ make: { view: () => <Make /> } });
