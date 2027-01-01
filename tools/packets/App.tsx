import { colors, copyText, List, program, type Running, say, searchText, setSearchText, toast, tool } from "atlas-sdk";
import { cleanup, Scroll, signal, Text, View } from "nsh";
import { sizeText } from "../shared/units";

interface Host {
  ip: string;
  name: string;
  down: number;
  up: number;
  apps: string[];
}
interface Message {
  on?: boolean;
  why?: string;
  bytes?: number;
  port?: string;
  problem?: string;
  count?: number;
  hosts?: Host[];
  recent?: string[];
}
function Show() {
  const on = signal(false);
  const waiting = signal(false);
  const kept = signal(false);
  const now = signal<{ count: number; hosts: Host[]; recent: string[] }>({ count: 0, hosts: [], recent: [] });
  let helper: Running | undefined;
  let gone = false;
  const ready = program.start<Message>("packets", ["stay"], {
    message(m) {
      if (m.problem) { waiting.set(false); toast(m.problem, true); }
      else if (m.on !== undefined) {
        on.set(m.on);
        waiting.set(false);
        if (!m.on) kept.set((m.bytes ?? 0) > 0);
        if (m.why === "full") toast(say("已达到 200 MB，已停止", "Stopped at 200 MB"));
      } else if (m.hosts) now.set({ count: m.count!, hosts: m.hosts, recent: m.recent! });
    },
    end({ err }) { on.set(false); waiting.set(false); if (err.trim()) toast(err.trim(), true); },
  }).then((one) => { if (gone) void one.stop(); else helper = one; });
  cleanup(() => { gone = true; void helper?.stop(); });
  const start = async () => {
    await ready;
    waiting.set(true);
    now.set({ count: 0, hosts: [], recent: [] });
    await helper?.send({ start: searchText().trim() });
    setSearchText("");
  };
  const started = () => on() || now().hosts.length > 0;
  return (
    <List
      items={now().hosts.filter((h) => !on() && !kept() ? true : `${h.ip} ${h.name} ${h.apps.join(" ")}`.toLowerCase().includes(searchText().trim().toLowerCase()))}
      id={(h) => h.ip}
      title={(h) => h.name || h.ip}
      detail={(h) => `${h.apps.slice(0, 2).join(say("、", ", "))}  ↓ ${sizeText(h.down)}  ↑ ${sizeText(h.up)}`}
      preview={(h) => (
        <Scroll style={{ flex: 1 }}>
          <View style={{ padding: 16, gap: 10 }}>
            <Text style={{ fontSize: 14, fontWeight: 600, color: colors().text }}>{h.ip}</Text>
            <Text style={{ fontSize: 13, lineHeight: 19, color: colors().sub }}>{[h.name, h.apps.join(say("、", ", "))].filter(Boolean).join("\n")}</Text>
            <Each of={now().recent.filter((line) => line.includes(`${h.ip} `)).slice(-20).reverse()}>{(line) => <Text style={{ fontFamily: "Menlo, ui-monospace", fontSize: 11, color: colors().text }}>{line()}</Text>}</Each>
          </View>
        </Scroll>
      )}
      selectFirst={started() && searchText() !== ""}
      placeholder={started() ? say("查找地址或应用", "Find an address or app") : say("过滤条件（可选），例如 port 443 或 host 1.1.1.1", "Filter (optional), such as port 443 or host 1.1.1.1")}
      status={on() ? say(`正在监控，${now().count} 个数据包`, `Monitoring, ${now().count} ${now().count === 1 ? "packet" : "packets"}`) : waiting() ? say("等待输入密码", "Waiting for your password") : started() ? say(`已停止，共 ${now().count} 个数据包`, `Stopped after ${now().count} ${now().count === 1 ? "packet" : "packets"}`) : ""}
      empty={on() ? say("还没有数据包", "No packets yet") : waiting() ? "" : say("开始后，这里会按流量列出这台 Mac 在和谁通信。只显示地址和大小，不显示内容。", "Start to see who your Mac is talking to, ranked by traffic. Only addresses and sizes are shown, never contents.")}
      actions={(h) => [{ title: say("复制地址", "Copy address"), run: () => copyText(h.ip) }]}
      always={[
        on() ? { title: say("停止", "Stop"), shortcut: "mod+s", run: () => helper?.send({ stop: true }) } : { title: started() ? say("重新开始", "Start again") : say("开始", "Start"), shortcut: "mod+s", run: start },
        ...(!on() && kept() ? [{ title: say("保存为 Wireshark 文件…", "Save for Wireshark…"), run: () => helper?.send({ save: true }) }] : []),
      ]}
    />
  );
}
tool({ show: { view: () => <Show /> } });
