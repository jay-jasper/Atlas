import { ask, Choices, copyText, db, Field, Form, List, look, openCommand, program, say, searchText, setChrome, TextField, toast, Toggle, tool } from "atlas-sdk";
import { resource, signal } from "nsh";
import { helper } from "../shared/helper";
import { saved } from "../shared/saved";
import { SpeechLanguage } from "../shared/speech";

const FIRST = { key: "right-option", language: "", mic: "", hints: "", pill: true, place: undefined as number[] | undefined };
const options = saved("options", FIRST);
const access = signal(true);
const changed = signal(0);
const ready = db.run([{ sql: "CREATE TABLE IF NOT EXISTS said (id INTEGER PRIMARY KEY, text TEXT, at INTEGER)" }]);
const listener = helper<{ access?: boolean; text?: string; typed?: boolean; place?: number[] }>("dictation", (m) => {
  if (m.access !== undefined) access.set(m.access);
  if (m.place) void options.set({ ...options(), place: m.place });
  if (m.text) void keep(m.text, m.typed ?? false);
});
/** 说过的字先存下来再说别的，打错地方也找得回来。 */
async function keep(text: string, typed: boolean): Promise<void> {
  if (!typed) toast(say("已复制，按 ⌘V 粘贴。要直接打出来，请给 Atlas“辅助功能”权限", "Copied. Press ⌘V to paste. To type it directly, turn on Accessibility for Atlas"));
  await ready;
  await db.run([{ sql: "INSERT INTO said (text, at) VALUES (?, ?)", params: [text, Date.now()] }, { sql: "DELETE FROM said WHERE id NOT IN (SELECT id FROM said ORDER BY id DESC LIMIT 500)" }]);
  changed.update((n) => n + 1);
}
const now = () => ({ ...FIRST, ...options() });
const send = () => {
  const o = now();
  return listener.send({ ...o, language: o.language || (look().chinese ? "zh-CN" : "en-US"), hints: o.hints.split(/[,，、\n]/).map((s) => s.trim()).filter(Boolean) });
};
async function change(next: Partial<typeof FIRST>): Promise<void> {
  await options.set({ ...now(), ...next });
  await send();
}
function Setup() {
  setChrome({ search: false, title: say("语音输入设置", "Dictation settings") });
  const mics = resource(() => program.json<{ id: string; name: string }[]>("dictation", ["mics"]));
  const pick = (label: string, value: string, all: [string, string][], onChange: (v: string) => void, note?: string) => (
    <Field label={label} note={note}><Choices label={label} value={value} options={all.map(([v, title]) => ({ value: v, title }))} onChange={onChange} /></Field>
  );
  return (
    <Form>
      {pick(
        say("按住哪个键说话", "Hold to talk"), now().key,
        [["right-option", say("右边的 ⌥", "Right ⌥")], ["right-command", say("右边的 ⌘", "Right ⌘")], ["right-control", say("右边的 ⌃", "Right ⌃")], ["fn", "Fn 🌐"], ["", say("不用，只用命令", "None, use the command")]],
        (key) => void change({ key }),
        access() ? say("松开就打出来，说的时候按 Esc 取消", "Let go to type it. Press Esc to cancel") : say("还没有“辅助功能”权限，按住不管用。在系统设置里给了，马上能用", "This needs Accessibility. Turn it on in System Settings and it works right away"),
      )}
      <SpeechLanguage program="dictation" value={now().language || (look().chinese ? "zh-CN" : "en-US")} onChange={(language) => void change({ language })} />
      {pick(say("麦克风", "Microphone"), now().mic, [["", say("自动，连着蓝牙耳机时用电脑的", "Automatic, avoids Bluetooth headsets")], ...(mics() ?? []).map((m): [string, string] => [m.id, m.name])], (mic) => void change({ mic }))}
      <TextField testID="hints" label={say("会说到的人名、术语", "Names and terms you use")} value={now().hints} onChange={(hints) => void change({ hints })} placeholder={say("用逗号隔开", "Separate with commas")} lines={3} />
      <Toggle label={say("说话时显示小条", "Show the bar while listening")} value={now().pill} onChange={(pill) => void change({ pill })} />
    </Form>
  );
}
function History() {
  const rows = resource(async () => (changed(), await ready, db.query<{ id: number; text: string; at: number }>("SELECT id, text, at FROM said ORDER BY id DESC")));
  return (
    <List
      items={(rows() ?? []).filter((r) => r.text.toLowerCase().includes(searchText().trim().toLowerCase()))}
      loading={rows.loading()}
      id={(r) => String(r.id)}
      title={(r) => r.text}
      detail={(r) => new Date(r.at).toLocaleString([], { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })}
      selectFirst={searchText() !== ""}
      placeholder={say("找说过的话", "Find something you said")}
      empty={say("还没有说过", "Nothing yet")}
      actions={(r) => [
        { title: say("复制", "Copy"), run: () => copyText(r.text) },
        { title: say("删除", "Delete"), shortcut: "mod+backspace", run: async () => { await db.run([{ sql: "DELETE FROM said WHERE id = ?", params: [r.id] }]); changed.update((n) => n + 1); } },
        {
          title: say("全部删除", "Delete all"),
          async run() {
            if ((await ask(say("删除全部记录？找不回来", "Delete everything? This can’t be undone"), [say("删除", "Delete"), say("取消", "Cancel")])) !== 0) return;
            await db.run([{ sql: "DELETE FROM said" }]);
            changed.update((n) => n + 1);
          },
        },
        { title: say("设置", "Settings"), run: () => openCommand("setup") },
      ]}
    />
  );
}
tool({
  talk: { async run() { await send(); await listener.send({ do: "toggle" }); } },
  history: { view: () => <History /> },
  setup: { view: () => <Setup /> },
}, async () => { await options.ready; await send(); });
