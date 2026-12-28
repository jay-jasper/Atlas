import { ask, Button, colors, Form, List, openCommand, say, searchText, setChrome, TextField, toast, tool } from "atlas-sdk";
import { effect, signal, Text, View } from "nsh";
import { helper } from "../shared/helper";
import { saved } from "../shared/saved";
import { clock } from "../shared/Timeline";

interface Output {
  on: boolean;
  /** 录制暂停了，或者直播在重连。 */
  paused: boolean;
  seconds: number;
}
interface State {
  state: "connecting" | "connected" | "none" | "password" | "address";
  scenes?: string[];
  current?: string;
  record?: Output;
  stream?: Output;
}
/** 密码跟着设置存在这个工具自己的加密数据库里。 */
const where = saved("where", { host: "127.0.0.1", port: "4455", password: "" });
const now = signal<State>({ state: "connecting" });
const program = helper<State>("obs", (m) => now.set(m));
const why = (s: State["state"]) =>
  ({
    connecting: say("正在连 OBS", "Connecting to OBS"),
    connected: "",
    none: say("连不上。看看 OBS 开了没有，以及“工具 › WebSocket 服务器设置”里有没有打开服务器", "Can’t connect. Check that OBS is open and that the server is on in Tools › WebSocket Server Settings"),
    password: say("密码不对，或者还没填", "The password is wrong or missing"),
    address: say("地址写得不对", "The address isn’t valid"),
  })[s];
async function connect(again = false): Promise<void> {
  await where.ready;
  if (program.on() && !again) return;
  now.set({ state: "connecting" });
  await program.send({ do: "open", host: where().host.trim() || "127.0.0.1", port: Number(where().port) || 4455, password: where().password });
}
/** 不开界面也能用：等到连上，或者知道为什么连不上。 */
async function ready(): Promise<State> {
  await connect();
  for (let i = 0; i < 50 && (now().state === "connecting" || (now().state === "connected" && !now().stream)); i++) await new Promise((done) => setTimeout(done, 100));
  if (now().state !== "connected") throw new Error(why(now().state) || why("none"));
  return now();
}
async function record(): Promise<void> {
  const on = (await ready()).record?.on;
  await program.send({ do: "record" });
  toast(on ? say("OBS 停止录制", "OBS stopped recording") : say("OBS 开始录制", "OBS started recording"));
}
/** 开播别人马上看得到，停播会断掉观众，都先问。 */
async function stream(): Promise<void> {
  const on = (await ready()).stream?.on;
  const go = on ? say("停止直播", "Stop streaming") : say("开始直播", "Go live");
  if ((await ask(on ? say("停止直播？观众会断开", "Stop streaming? Viewers will be disconnected") : say("开始直播？观众马上能看到", "Go live? Viewers will see it right away"), [go, say("取消", "Cancel")])) !== 0) return;
  await program.send({ do: "stream" });
}
interface Row {
  id: string;
  title: string;
  detail: string;
  run: () => Promise<void>;
  go: string;
}
function Remote() {
  void connect();
  effect(() => setChrome({ status: why(now().state), actions: [{ title: say("连接设置", "Connection settings"), shortcut: "mod+shift+c", run: () => openCommand("setup") }] }));
  const line = (o?: Output, kind?: string) => (!o?.on ? say("没有开", "Off") : `${o.paused ? (kind === "record" ? say("暂停", "Paused") : say("正在重连", "Reconnecting")) : say("开着", "On")} ${clock(o.seconds)}`);
  const rows = (): Row[] =>
    now().state !== "connected"
      ? []
      : [
          { id: "record", title: say("录制", "Recording"), detail: line(now().record, "record"), run: record, go: now().record?.on ? say("停止录制", "Stop recording") : say("开始录制", "Start recording") },
          { id: "stream", title: say("直播", "Streaming"), detail: line(now().stream), run: stream, go: now().stream?.on ? say("停止直播", "Stop streaming") : say("开始直播", "Go live") },
          ...(now().scenes ?? []).map((name) => ({ id: `scene ${name}`, title: name, detail: name === now().current ? say("正在用", "Live") : say("场景", "Scene"), run: () => program.send({ do: "scene", name }), go: say("切到这个场景", "Switch to this scene") })),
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
        ...(r.id === "record" && now().record?.on ? [{ title: now().record!.paused ? say("继续录", "Resume") : say("暂停录制", "Pause recording"), shortcut: "mod+shift+p", run: () => program.send({ do: "pause" }) }] : []),
      ]}
    />
  );
}
function Setup() {
  setChrome({ search: false, title: say("连接 OBS", "Connect to OBS") });
  const change = (next: Partial<ReturnType<typeof where>>) => void where.set({ ...where(), ...next });
  return (
    <Form>
      <View style={{ flexDirection: "row", gap: 12 }}>
        <View style={{ flex: 3 }}><TextField testID="host" label={say("地址", "Address")} value={where().host} onChange={(host) => change({ host })} /></View>
        <View style={{ flex: 1 }}><TextField testID="port" label={say("端口", "Port")} value={where().port} onChange={(port) => change({ port })} /></View>
      </View>
      <TextField testID="password" label={say("密码", "Password")} note={say("在 OBS 的“工具 › WebSocket 服务器设置 › 显示连接信息”里", "In OBS, under Tools › WebSocket Server Settings › Show Connect Info")} value={where().password} secret onChange={(password) => change({ password })} />
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
        <Button title={say("连上试试", "Connect")} onPress={() => void connect(true)} />
        <Text style={{ flex: 1, fontSize: 13, color: colors().text }}>{!program.on() ? "" : now().state === "connected" ? say("连上了", "Connected") : why(now().state)}</Text>
      </View>
    </Form>
  );
}
tool({ open: { view: () => <Remote /> }, record: { run: record }, stream: { run: stream }, setup: { view: () => <Setup /> } });
