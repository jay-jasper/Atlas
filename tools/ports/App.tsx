import { colors, copyText, List, openCommand, program, results, say, searchText, setSearchText, toast, tool } from "atlas-sdk";
import { Image, signal, Text, View } from "nsh";
import { endProcess } from "../shared/end";
import { type Listening, matches, portsIn, short, sorted } from "./ports";

const list = () => program.json<Listening[]>("ports", ["list"], { seconds: 20 });
const nameOf = (one: Listening) => (one.app && one.app !== one.name ? `${one.name || one.command.split(" ")[0]}（${one.app}）` : one.name || one.command.split(" ")[0]!);
const portText = (one: Listening) => one.ports.map((port) => `:${port}`).join(" ");

async function end(one: Listening): Promise<void> {
  const done = await endProcess("ports", nameOf(one), one.pid, one.started);
  if (done !== null) toast(done ? say(`${portText(one)} 空出来了`, `${portText(one)} is free`) : say("还是没能结束它", "It’s still running"), !done);
}

function Detail(props: { one: Listening }) {
  const rows = () => [
    [say("命令", "Command"), props.one.command], [say("文件夹", "Folder"), short(props.one.folder)], [say("进程号", "Process ID"), String(props.one.pid)], [say("用户", "User"), props.one.user],
    [say("谁能连", "Who can connect"), props.one.everyone ? say("局域网里的其他设备也能", "Other devices on your network too") : say("只有这台电脑", "Only this Mac")],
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
      status={all() ? say(`${all()!.length} 个程序在监听`, `${all()!.length} programs listening`) : ""}
      empty={all() === null ? "" : /^\s*:?\d+\s*$/.test(searchText()) ? say("这个端口没有人用", "Nothing is using this port") : say("没有找到", "Nothing found")}
      actions={(one) => [
        { title: say("结束进程", "End process"), run: () => end(one).finally(load) },
        { title: say("在浏览器里打开", "Open in browser"), shortcut: "mod+enter", run: () => program.run("ports", ["open", `http://localhost:${one.ports[0]}`]) },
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
    return one ? [{ title: `:${port}  ${nameOf(one)}`, note: say("占着这个端口", "using this port"), run: () => openCommand("list", { text: `:${port}` }) }] : [];
  });
});
tool({ list: { view: (input) => <Ports text={input.text} /> } });
