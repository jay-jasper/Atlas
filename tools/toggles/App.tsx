import { colors, List, program, say, searchText, toast, tool } from "atlas-sdk";
import { signal, View } from "nsh";

interface Switch {
  id: string;
  name: string;
  on: boolean;
}
const set = (id: string) => program.json<{ name: string; on: boolean }>("toggles", ["set", id], { seconds: 15 });
const flip = async (id: string) => {
  const { name, on } = await set(id);
  toast(on ? say(`${name}：开`, `${name}: on`) : say(`${name}：关`, `${name}: off`));
};

function All() {
  const all = signal<Switch[] | null>(null);
  const load = async () => all.set(await program.json<Switch[]>("toggles", ["list"], { seconds: 15 }));
  void load();
  const shown = () => (all() ?? []).filter((s) => s.name.toLowerCase().includes(searchText().trim().toLowerCase()));
  return (
    <List
      items={shown()}
      loading={all() === null}
      id={(s) => s.id}
      title={(s) => s.name}
      detail={(s) => (s.on ? say("开", "On") : say("关", "Off"))}
      icon={(s) => (
        <View style={{ width: 28, height: 16, borderRadius: 8, padding: 2, alignItems: s.on ? "flex-end" : "flex-start", backgroundColor: s.on ? "#34c759" : colors().selected }}>
          <View style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: "#ffffff" }} />
        </View>
      )}
      selectFirst={searchText() !== ""}
      placeholder={say("找一个开关", "Find a switch")}
      empty={all() === null ? "" : say("没有这个开关", "No such switch")}
      actions={(s) => [{ title: s.on ? say("关掉", "Turn off") : say("打开", "Turn on"), run: async () => (await set(s.id).finally(load), undefined) }]}
    />
  );
}
tool({ all: { view: () => <All /> }, dark: { run: () => flip("dark") }, mic: { run: () => flip("mic") }, desktop: { run: () => flip("desktop") } });
