import { type Action, activity, copyText, files as dialogs, List, menuBar, notify, openCommand, program, type Running, say, searchText, selection, setProblem, setSearchText, setting, toast, tool, widget, colors, setChrome } from "atlas-sdk";
import { effect, Scroll, signal, Text, untracked, View } from "nsh";
import { nameOf } from "../shared/files";
import { saved } from "../shared/saved";
import { sizeText } from "../shared/units";
import { barNow, menuOf } from "./bar";

interface Device { id: string; alias: string; model: string; address: string }
interface Incoming { incoming: string; from: string; count: number; size: number; names: string[]; words: string | null }
type Message = Partial<Incoming> & { devices?: Device[]; progress?: string; at?: number; text?: string; sent?: string; to?: string; received?: string; files?: string[]; failed?: string; gone?: string; found?: string; problem?: string; me?: string; addresses?: string[]; port?: number };
/** 用过一次以后，打开 Atlas 就能收。没用过就不开端口，也不让系统来问。 */
const used = saved("used", false);
const devices = signal<Device[]>([]);
const incoming = signal<Incoming | null>(null);
const jobs = signal<Record<string, { title: string; at: number; text: string }>>({});
const mine = signal("");
/** 在等用户回答的那一次；答应了就不算，`incoming` 要留到收完。 */
const asking = signal("");
const settle = (id: string) => { if (asking() === id) asking.set(""); };
/** 刚传完，菜单栏图标打几秒勾。 */
const finished = signal(false);
const STAY_MS = 4000;
let back: ReturnType<typeof setTimeout> | undefined;
function finish(): void {
  finished.set(true);
  clearTimeout(back);
  back = setTimeout(() => finished.set(false), STAY_MS);
}
/** 上次收到的。 */
const last = saved<{ from: string; files: string[]; words: string }[]>("last", []);
const drop = (id: string) => { const { [id]: _, ...rest } = jobs(); jobs.set(rest); activity.end(id); };
let helper: Promise<Running> | undefined;
/** 程序重启以后什么都不记得，正在传的、等着回答的都没有了。 */
let greeted = false;
function forget(): void {
  Object.keys(jobs()).forEach(drop);
  const id = asking();
  if (!id) return;
  activity.end(id);
  notify.close(id);
  asking.set("");
  incoming.set(null);
}
const connect = () =>
  (helper ??= program.start<Message>("lan", ["stay"], {
    message(m) {
      if (m.devices) devices.set(m.devices);
      if (m.me) mine.set(say(`其他人会看到“${m.me}”，地址 ${m.addresses?.join("、")}${m.port === 53317 ? "" : `:${m.port}`}`, `Others see “${m.me}” at ${m.addresses?.join(", ")}${m.port === 53317 ? "" : `:${m.port}`}`));
      if (m.incoming) {
        incoming.set(m as Incoming);
        asking.set(m.incoming);
        activity.set({ id: m.incoming, title: say(`${m.from} 想向你发送内容`, `${m.from} wants to send you something`), waiting: true, command: "answer" });
        void notify({ id: m.incoming, title: say(`${m.from} 想向你发送${m.words !== null ? "一段文字" : ` ${m.count} 个文件`}`, `${m.from} wants to send you ${m.words !== null ? "some text" : `${m.count} file${m.count === 1 ? "" : "s"}`}`), body: m.words !== null ? say("点击查看", "Click to view") : `${sizeText(m.size!)}  ${m.names!.join("  ")}`, command: "answer" });
      }
      if (m.progress) { const old = jobs()[m.progress]; const title = old?.title ?? say(`正在接收 ${incoming()?.from ?? ""} 发来的文件`, `Receiving from ${incoming()?.from ?? ""}`); jobs.set({ ...jobs(), [m.progress]: { title, at: m.at ?? 0, text: m.text ?? "" } }); activity.set({ id: m.progress, title, progress: m.at ?? 0, note: m.text, command: "list" }); }
      if (m.sent) { drop(m.sent); finish(); void notify({ id: m.sent, title: say(`已发送给 ${m.to}`, `Sent to ${m.to}`) }); }
      if (m.received) { drop(m.received); settle(m.received); finish(); incoming.set(null); void last.ready.then(() => last.set([{ from: m.from!, files: m.files!, words: "" }, ...last()].slice(0, 20))); show(); void notify({ id: m.received, title: say(`已收到 ${m.from} 发来的 ${m.files!.length} 个文件`, `Received ${m.files!.length} file${m.files!.length === 1 ? "" : "s"} from ${m.from}`), body: m.files!.slice(0, 3).map(nameOf).join("  "), command: "got" }); }
      if (m.failed) { drop(m.failed); settle(m.failed); if (m.text) toast(m.text, true); }
      if (m.gone) { drop(m.gone); settle(m.gone); notify.close(m.gone); if (incoming()?.incoming === m.gone) incoming.set(null); if (m.text) toast(m.text); }
      if (m.found) setSearchText("");
      if (m.problem) toast(m.problem, true);
    },
    end({ err }) { helper = undefined; greeted = false; forget(); if (err.trim()) setProblem(err.trim()); },
    keep: true,
    // 用过一次、又没关掉接收的，重启以后接着收
    first: () => {
      if (greeted) forget();
      greeted = true;
      return used() && setting<boolean>("receive") !== false ? { alias: String(setting("alias") ?? "") } : undefined;
    },
  }));
const send = async (message: object) => (await connect()).send(message);
async function begin(): Promise<void> { await used.ready; if (!used()) await used.set(true); await send({ scan: true, alias: String(setting("alias") ?? "") }); }
function show(): void {
  widget.set({ rows: last().slice(0, 5).map((l, n) => ({ id: String(n), title: l.files.length ? l.files.slice(0, 3).map(nameOf).join("  ") : l.words.slice(0, 60), note: l.from })), empty: say("收到的文件和文字会显示在这里", "Files and text you receive appear here") });
}
const looksLikeAddress = (t: string) => /^(https?:\/\/)?(\d{1,3}(\.\d{1,3}){3}|[a-z0-9-]+\.local)(:\d+)?$/i.test(t.trim());
function Devices(props: { files?: string[]; text?: string }) {
  const files = signal(props.files ?? []);
  const text = signal(props.text ?? "");
  untracked(() => void begin());
  const pick = async () => { const got = await dialogs.pick({ many: true, folders: true, files: true }); if (got.length) { files.set(got); text.set(""); } };
  const go = async (d: Device) => {
    if (!files().length && !text()) await pick();
    if (!files().length && !text()) return;
    const id = `send-${Date.now()}`;
    jobs.set({ ...jobs(), [id]: { title: say(`正在发送给 ${d.alias}`, `Sending to ${d.alias}`), at: 0, text: "" } });
    await send({ send: id, to: d.id, files: files(), text: text() });
  };
  const what = () => (files().length ? say(`待发送：${files().slice(0, 3).map(nameOf).join("、")}${files().length > 3 ? ` 等 ${files().length} 项` : ""}`, `To send: ${files().slice(0, 3).map(nameOf).join(", ")}${files().length > 3 ? ` and ${files().length - 3} more` : ""}`) : text() ? say(`待发送的文字：${text().slice(0, 60)}`, `Text to send: ${text().slice(0, 60)}`) : say("先选择设备，再选择文件", "Choose a device, then choose files"));
  return (
    <List
      items={devices().filter((d) => looksLikeAddress(searchText()) || `${d.alias} ${d.address}`.toLowerCase().includes(searchText().trim().toLowerCase()))}
      id={(d) => d.id}
      title={(d) => d.alias}
      detail={(d) => [d.model, d.address].filter(Boolean).join("  ")}
      selectFirst={searchText() !== ""}
      placeholder={say("查找设备，或输入设备地址", "Find a device, or enter its address")}
      header={
        <View style={{ paddingHorizontal: 16, paddingVertical: 10, gap: 6 }}>
          <Text style={{ fontSize: 13, color: colors().text, numberOfLines: 1 }}>{what()}</Text>
          <Text style={{ fontSize: 12, color: colors().sub }}>{mine()}</Text>
          <Each of={Object.entries(jobs())} key={([id]) => id}>{(job) => <Text accessibilityLiveRegion="polite" style={{ fontSize: 13, color: colors().text }}>{`${job()[1].title}  ${Math.round(job()[1].at * 100)}%  ${job()[1].text}`}</Text>}</Each>
        </View>
      }
      empty={looksLikeAddress(searchText()) ? say("按 ⌘N 连接到此地址", "Press ⌘N to connect to this address") : say("还没有找到设备。请在同一网络中的另一台设备上打开 Atlas 或 LocalSend。", "No devices found yet. Open Atlas or LocalSend on another device on the same network.")}
      actions={(d): Action[] => [{ title: say(`发送给 ${d.alias}`, `Send to ${d.alias}`), run: () => go(d) }]}
      always={[
        ...(looksLikeAddress(searchText()) ? [{ title: say("连接到此地址", "Connect to this address"), shortcut: "mod+n", run: () => send({ address: searchText().trim() }) }] : []),
        { title: say("选择文件或文件夹…", "Choose files or folders…"), shortcut: "mod+o", run: pick },
        ...Object.keys(jobs()).slice(0, 1).map((id) => ({ title: say("取消传输", "Cancel transfer"), shortcut: "mod+.", run: () => send({ cancel: id }) })),
        { title: say("重新搜索", "Search again"), shortcut: "mod+r", run: () => send({ scan: true }) },
        { title: say("收到的文件", "Received files"), run: () => openCommand("got") },
      ]}
    />
  );
}
function Answer() {
  const answer = async (ok: boolean) => {
    const one = incoming();
    if (!one) return;
    await send({ answer: one.incoming, ok });
    settle(one.incoming);
    activity.end(one.incoming);
    notify.close(one.incoming);
    if (ok && one.words !== null) { await last.ready; await last.set([{ from: one.from, files: [], words: one.words }, ...last()].slice(0, 20)); show(); await copyText(one.words); incoming.set(null); return openCommand("got"); }
    if (!ok) incoming.set(null);
    await openCommand("list");
  };
  effect(() => setChrome({ search: false, title: say("接收请求", "Incoming request"), actions: incoming() ? [{ title: incoming()!.words !== null ? say("接收并复制", "Accept and copy") : say("接收", "Accept"), run: () => answer(true) }, { title: say("拒绝", "Decline"), shortcut: "mod+backspace", run: () => answer(false) }] : [] }));
  return (
    <Scroll style={{ flex: 1 }}>
      <View style={{ padding: 24, gap: 10 }}>
        <If when={incoming()} else={<Text style={{ fontSize: 14, color: colors().sub }}>{say("没有待接收的内容。对方可能已取消。", "Nothing to receive. The sender may have canceled.")}</Text>}>
          {(one) => (
            <>
              <Text style={{ fontSize: 18, fontWeight: 600, color: colors().text }}>{one().words !== null ? say(`${one().from} 发来一段文字`, `${one().from} sent some text`) : say(`${one().from} 想发送 ${one().count} 个文件，共 ${sizeText(one().size)}`, `${one().from} wants to send ${one().count} file${one().count === 1 ? "" : "s"}, ${sizeText(one().size)}`)}</Text>
              <Text style={{ fontSize: 14, lineHeight: 22, color: colors().text }}>{one().words ?? one().names.join("\n") + (one().count > one().names.length ? say(`\n另有 ${one().count - one().names.length} 个`, `\nand ${one().count - one().names.length} more`) : "")}</Text>
              <Text style={{ fontSize: 12, lineHeight: 18, color: colors().sub }}>{one().words !== null ? "" : say("文件将保存到“下载”文件夹。请勿接收陌生人发来的文件。", "Files are saved to Downloads. Decline anything from people you don’t know.")}</Text>
            </>
          )}
        </If>
      </View>
    </Scroll>
  );
}
function Got() {
  return (
    <List
      items={last().filter((l) => `${l.from} ${l.files.join(" ")} ${l.words}`.toLowerCase().includes(searchText().trim().toLowerCase())).map((l, n) => ({ ...l, n }))}
      id={(l) => String(l.n)}
      title={(l) => (l.files.length ? l.files.map(nameOf).join("  ") : l.words)}
      detail={(l) => l.from}
      selectFirst={searchText() !== ""}
      placeholder={say("搜索收到的文件和文字", "Search received files and text")}
      empty={say("还没有收到文件或文字", "Nothing received yet")}
      actions={(l) => (l.files.length ? [{ title: say("在访达中显示", "Show in Finder"), run: () => program.json("lan", ["reveal", ...l.files]) }] : [{ title: say("复制", "Copy"), run: () => copyText(l.words) }])}
    />
  );
}
widget.onPick((n) => { const one = last()[Number(n)]; return one?.files.length ? program.json("lan", ["reveal", ...one.files]) : openCommand("got"); });
// 有人在等就先看那个，不然去选设备
menuBar.onPress(() => openCommand(asking() ? "answer" : "list"));
menuBar.onDrop((files) => openCommand("list", { files }));
menuBar.onItem(() => Promise.all(Object.keys(jobs()).map((id) => send({ cancel: id }))));
tool({
  list: { view: (input) => <Devices files={input.files} text={input.text} /> },
  send: { async run(input) { const got = input.files?.length || input.text ? input : await selection.read(); await openCommand("list", { files: got.files, text: got.files?.length ? undefined : got.text }); } },
  answer: { view: () => <Answer /> },
  got: { view: () => <Got /> },
}, () => {
  const from = () => (asking() ? (incoming()?.from || say("一台设备", "A device")) : "");
  effect(() => { if (menuBar.on()) menuBar.set(barNow(from(), Object.values(jobs()).map((one) => one.at), finished())); });
  effect(() => { if (menuBar.on()) menuBar.menu(menuOf(from(), Object.keys(jobs()).length > 0)); });
  void last.ready.then(show);
  void used.ready.then(() => { if (used() && setting<boolean>("receive") !== false) void connect(); });
});
