import { colors, copyText, List, type Listening, openCommand, openLink, processes, results, say, searchText, setSearchText, toast, tool } from "atlas-sdk";
import { Image, signal, Text, View } from "nsh";
import { endProcess } from "../shared/end";
import { matches, portsIn, short, sorted } from "./ports";

const list = () => processes.ports();
const nameOf = (one: Listening) => (one.app && one.app !== one.name ? say(`${one.name || one.command.split(" ")[0]}（${one.app}）`, `${one.name || one.command.split(" ")[0]} (${one.app})`) : one.name || one.command.split(" ")[0]!);
const portText = (one: Listening) => one.ports.map((port) => `:${port}`).join(" ");

async function end(one: Listening): Promise<void> {
  const done = await endProcess(nameOf(one), one);
  if (done !== null) toast(done ? say(`${portText(one)} 已释放`, `${portText(one)} is free`) : say("未能结束进程", "Couldn’t end the process"), !done);
}

function Detail(props: { one: Listening }) {
  const rows = () => [
    [say("命令", "Command"), props.one.command], [say("文件夹", "Folder"), short(props.one.folder)], [say("进程号", "Process ID"), String(props.one.pid)], [say("用户", "User"), props.one.user],
    [say("可连接的设备", "Who can connect"), props.one.everyone ? say("局域网内的其他设备也可以", "Other devices on your network too") : say("仅这台 Mac", "Only this Mac")],
  ].filter(([, value]) => value);
  return (
    <View style={{ padding: 16, gap: 12 }}>
      <Each of={rows()}>
        {(row) => (
          <View style={{ gap: 2 }}>
            <Text style={{ fontSize: 12, color: colors().sub }}>{row()[0]}</Text>
            <Text style={{ fontSize: 13, lineHeight: 18, color: colors().text }}>{row()[1]!.slice(0, 600)}</Text>
          </View>
        )}
      </Each>
    </View>
  );
}

function Ports(props: { text?: string }) {
  const all = signal<Listening[] | null>(null);
  const load = async () => all.set(sorted(await list()));
  void load();
  const wanted = props.text ? portsIn(props.text) : [];
  if (wanted.length) setSearchText(String(wanted[0]));
  const shown = () => (all() ?? []).filter((one) => matches(one, searchText()));
  return (
    <List
      items={shown()}
      loading={all() === null}
      id={(one) => `${one.pid} ${one.started}`}
      title={(one) => `${portText(one)}  ${nameOf(one)}`}
      detail={(one) => short(one.folder)}
      icon={(one) => <If when={one.icon}><Image src={one.icon} style={{ width: 24, height: 24 }} /></If>}
      preview={(one) => <Detail one={one} />}
      selectFirst={searchText() !== ""}
      placeholder={say("端口、应用或文件夹", "Port, app or folder")}
      status={all() ? say(`${all()!.length} 个程序在监听`, `${all()!.length} ${all()!.length === 1 ? "program" : "programs"} listening`) : ""}
      empty={all() === null ? "" : /^\s*:?\d+\s*$/.test(searchText()) ? say("没有程序使用这个端口", "Nothing is using this port") : say("没有找到", "Nothing found")}
      actions={(one) => [
        { title: say("结束进程", "End process"), run: () => end(one).finally(load) },
        { title: say("在浏览器里打开", "Open in browser"), shortcut: "mod+enter", run: () => openLink(`http://localhost:${one.ports[0]}`) },
        { title: say("复制命令", "Copy command"), run: () => copyText(one.command) },
      ]}
      always={[{ title: say("刷新", "Refresh"), shortcut: "mod+r", run: load }]}
    />
  );
}

results(async (text) => {
  const wanted = portsIn(text);
  if (!wanted.length) return [];
  const all = await list();
  return wanted.slice(0, 3).flatMap((port) => {
    const one = all.find((o) => o.ports.includes(port));
    return one ? [{ title: `:${port}  ${nameOf(one)}`, note: say("正在占用此端口", "using this port"), run: () => openCommand("list", { text: `:${port}` }) }] : [];
  });
});
tool({ list: { view: (input) => <Ports text={input.text} /> } });
