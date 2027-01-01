import { Button, colors, Form, List, menuBar, openCommand, say, searchText, setChrome, TextField, toast, tool } from "atlas-sdk";
import { cleanup, effect, Text, View } from "nsh";
import { KeyField, keepKeys } from "../shared/keyField";
import { clock } from "../shared/units";
import { keepBar } from "./bar";
import { Glance } from "./Glance";
import type { Output } from "./link";
import { connect, holdRecord, host, now, PASSWORD, record, show, stream, watch, where, why } from "./remote";

interface Row {
  id: string;
  title: string;
  detail: string;
  run: () => Promise<void>;
  go: string;
}
function Remote() {
  cleanup(watch());
  effect(() => setChrome({ status: why(now().state), actions: [{ title: say("连接设置…", "Connection settings…"), shortcut: "mod+shift+c", run: () => openCommand("setup") }] }));
  const line = (o?: Output, kind?: string) => (!o?.on ? say("未开始", "Off") : `${o.paused ? (kind === "record" ? say("已暂停", "Paused") : say("正在重新连接", "Reconnecting")) : say("进行中", "On")} ${clock(o.seconds)}`);
  const rows = (): Row[] =>
    now().state !== "connected"
      ? []
      : [
          { id: "record", title: say("录制", "Recording"), detail: line(now().record, "record"), run: record, go: now().record?.on ? say("停止录制", "Stop recording") : say("开始录制", "Start recording") },
          { id: "stream", title: say("直播", "Streaming"), detail: line(now().stream), run: stream, go: now().stream?.on ? say("停止直播…", "Stop streaming…") : say("开始直播…", "Go live…") },
          ...(now().scenes ?? []).map((name) => ({ id: `scene ${name}`, title: name, detail: name === now().current ? say("正在使用", "Current") : say("场景", "Scene"), run: () => show(name), go: say("切换到此场景", "Switch to this scene") })),
        ];
  return (
    <List
      items={rows().filter((r) => r.title.toLowerCase().includes(searchText().trim().toLowerCase()))}
      id={(r) => r.id}
      title={(r) => r.title}
      detail={(r) => r.detail}
      selectFirst={searchText() !== ""}
      placeholder={say("搜索场景", "Search scenes")}
      empty={why(now().state) || say("未找到场景", "No matching scenes")}
      actions={(r) => [
        { title: r.go, run: r.run },
        ...(r.id === "record" && now().record?.on ? [{ title: now().record!.paused ? say("继续录制", "Resume recording") : say("暂停录制", "Pause recording"), shortcut: "mod+shift+p", run: holdRecord }] : []),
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
      <KeyField testID="password" label={say("密码", "Password")} name={PASSWORD} home={host()} note={say("可在 OBS 的“工具 › WebSocket 服务器设置 › 显示连接信息”中查看", "You’ll find it in OBS, under Tools › WebSocket Server Settings › Show Connect Info")} />
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
        <Button title={say("连接", "Connect")} onPress={() => void go()} />
        <Text style={{ flex: 1, fontSize: 13, color: colors().text }}>{now().state === "connected" ? say("已连接", "Connected") : why(now().state)}</Text>
      </View>
    </Form>
  );
}
menuBar.panel(() => <Glance />, { width: 300 });
tool({ open: { view: () => <Remote /> }, record: { run: record }, stream: { run: stream }, setup: { view: () => <Setup /> } }, keepBar);
