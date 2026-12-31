import { addAddress, ask, Button, colors, Form, List, openCommand, say, searchText, secrets, setChrome, TextField, toast, tool } from "atlas-sdk";
import { cleanup, effect, signal, Text, View } from "nsh";
import { KeyField, keepKeys } from "../shared/keyField";
import { saved } from "../shared/saved";
import { clock } from "../shared/Timeline";
import { type Link, open, type Output, type State } from "./link";

const HERE = "127.0.0.1";
const PASSWORD = "password";
const where = saved("where", { host: HERE, port: "4455" });
const host = () => { const typed = where().host.trim().toLowerCase(); return typed === "" || typed === "localhost" ? HERE : typed; };
const now = signal<State>({ state: "idle" });
let link: Link | undefined;
let again: ReturnType<typeof setTimeout> | undefined;
/** 有人看着才隔一秒问一次、断了再连。 */
let watching = false;
const why = (s: State["state"]) =>
  ({
    idle: "",
    connecting: say("正在连 OBS", "Connecting to OBS"),
    connected: "",
    none: say("连不上。看看 OBS 开了没有，以及“工具 › WebSocket 服务器设置”里有没有打开服务器", "Can’t connect. Check that OBS is open and that the server is on in Tools › WebSocket Server Settings"),
    password: say("密码不对，或者还没填。换过地址也要重新填", "The password is wrong or missing. Enter it again if you changed the address"),
    address: say("地址写得不对", "The address isn’t valid"),
    denied: say("没有允许连这个地址", "Connecting to this address wasn’t allowed"),
  })[s];
async function connect(anew = false): Promise<void> {
  await where.ready;
  if (["connecting", "connected"].includes(now().state) && !anew) return;
  link?.close();
  clearTimeout(again);
  now.set({ state: "connecting" });
  const at = host();
  if (!/^[a-z0-9.-]+$/.test(at)) return now.set({ state: "address" });
  if (at !== HERE && !(await addAddress(at))) return now.set({ state: "denied" });
  try {
    link = open(`ws://${at}:${Number(where().port) || 4455}`, (salt, challenge) => secrets.answer(PASSWORD, { for: at, salt, challenge }), (next) => {
      now.set(next);
      // 密码不对就不再试，等用户改
      if (next.state === "none" && watching) again = setTimeout(() => void connect(), 3000);
    }, (reason) => toast(say("OBS 没有照做：", "OBS refused: ") + reason, true));
  } catch {
    now.set({ state: "none" });
  }
}
/** 不开界面也能用：等到连上，或者知道为什么连不上。 */
async function ready(): Promise<State> {
  await connect();
  for (let i = 0; i < 60 && (now().state === "connecting" || (now().state === "connected" && !now().stream)); i++) await new Promise((done) => setTimeout(done, 100));
  if (now().state !== "connected") throw new Error(why(now().state) || why("none"));
  return now();
}
async function record(): Promise<void> {
  const on = (await ready()).record?.on;
  link?.ask("ToggleRecord");
  toast(on ? say("OBS 停止录制", "OBS stopped recording") : say("OBS 开始录制", "OBS started recording"));
}
/** 开播别人马上看得到，停播会断掉观众，都先问。 */
async function stream(): Promise<void> {
  const on = (await ready()).stream?.on;
  const go = on ? say("停止直播", "Stop streaming") : say("开始直播", "Go live");
  if ((await ask(on ? say("停止直播？观众会断开", "Stop streaming? Viewers will be disconnected") : say("开始直播？观众马上能看到", "Go live? Viewers will see it right away"), [go, say("取消", "Cancel")])) !== 0) return;
  await ready(); // 问的时候可能断过
  link?.ask("ToggleStream");
}
interface Row {
  id: string;
  title: string;
  detail: string;
  run: () => Promise<void>;
  go: string;
}
function Remote() {
  watching = true;
  void connect();
  const timer = setInterval(() => link?.poll(), 1000);
  cleanup(() => { watching = false; clearInterval(timer); clearTimeout(again); });
  effect(() => setChrome({ status: why(now().state), actions: [{ title: say("连接设置", "Connection settings"), shortcut: "mod+shift+c", run: () => openCommand("setup") }] }));
  const line = (o?: Output, kind?: string) => (!o?.on ? say("没有开", "Off") : `${o.paused ? (kind === "record" ? say("暂停", "Paused") : say("正在重连", "Reconnecting")) : say("开着", "On")} ${clock(o.seconds)}`);
  const rows = (): Row[] =>
    now().state !== "connected"
      ? []
      : [
          { id: "record", title: say("录制", "Recording"), detail: line(now().record, "record"), run: record, go: now().record?.on ? say("停止录制", "Stop recording") : say("开始录制", "Start recording") },
          { id: "stream", title: say("直播", "Streaming"), detail: line(now().stream), run: stream, go: now().stream?.on ? say("停止直播", "Stop streaming") : say("开始直播", "Go live") },
          ...(now().scenes ?? []).map((name) => ({ id: `scene ${name}`, title: name, detail: name === now().current ? say("正在用", "Live") : say("场景", "Scene"), run: async () => link?.ask("SetCurrentProgramScene", { sceneName: name }), go: say("切到这个场景", "Switch to this scene") })),
        ];
  return (
    <List
      items={rows().filter((r) => r.title.toLowerCase().includes(searchText().trim().toLowerCase()))}
      id={(r) => r.id}
      title={(r) => r.title}
      detail={(r) => r.detail}
      selectFirst={searchText() !== ""}
      placeholder={say("找场景", "Find a scene")}
      empty={why(now().state) || say("没有这个场景", "No such scene")}
      actions={(r) => [
        { title: r.go, run: r.run },
        ...(r.id === "record" && now().record?.on ? [{ title: now().record!.paused ? say("继续录", "Resume") : say("暂停录制", "Pause recording"), shortcut: "mod+shift+p", run: () => link?.ask("ToggleRecordPause") }] : []),
      ]}
    />
  );
}
function Setup() {
  setChrome({ search: false, title: say("连接 OBS", "Connect to OBS") });
  const go = async () => {
    try {
      await keepKeys();
      await connect(true);
    } catch (error) {
      toast((error as Error).message, true);
    }
  };
  const change = (next: Partial<ReturnType<typeof where>>) => void where.set({ ...where(), ...next });
  return (
    <Form>
      <View style={{ flexDirection: "row", gap: 12 }}>
        <View style={{ flex: 3 }}><TextField testID="host" label={say("地址", "Address")} value={where().host} onChange={(host) => change({ host })} /></View>
        <View style={{ flex: 1 }}><TextField testID="port" label={say("端口", "Port")} value={where().port} onChange={(port) => change({ port })} /></View>
      </View>
      <KeyField testID="password" label={say("密码", "Password")} name={PASSWORD} home={host()} note={say("在 OBS 的“工具 › WebSocket 服务器设置 › 显示连接信息”里", "In OBS, under Tools › WebSocket Server Settings › Show Connect Info")} />
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
        <Button title={say("连上试试", "Connect")} onPress={() => void go()} />
        <Text style={{ flex: 1, fontSize: 13, color: colors().text }}>{now().state === "connected" ? say("连上了", "Connected") : why(now().state)}</Text>
      </View>
    </Form>
  );
}
tool({ open: { view: () => <Remote /> }, record: { run: record }, stream: { run: stream }, setup: { view: () => <Setup /> } });
