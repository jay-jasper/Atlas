// 监控台的“网络”：先说网络好不好，再是总的网速，下面是各应用用了多少。按应用记要一直开着一个程序，所以没打开时只有上面。
import { accent, Act, fade, Nothing, page, perform, say, saveSetting, SearchBox, Segments, setting, Sheet, Symbol } from "atlas-sdk";
import { cleanup, computed, effect, Image, type InputRef, keymap, platform, resource, Scroll, signal, Text, View } from "nsh";
import { sizeText, speedText } from "../shared/units";
import { ago, Big, Pair, Plot, text, type Time, second } from "./Desk";
import { Health } from "./Health";
import type { Timed } from "./history";
import { busy, hosts, icons, month, recording, since, stopped, today, using } from "./net";
import type { Use } from "./usage";

const sum = (all: Use[]) => all.reduce((n, one) => ({ down: n.down + one.down, up: n.up + one.up }), { down: 0, up: 0 });
const SHOWN = 60;

/** `find` 是从别处点“只看它的网络”带来的应用名。 */
export function Network(props: { time: Time; now: Timed; find: string }) {
  const { range, line, read, plot } = props.time;
  const down = () => text(read((s) => s.down, (m) => m.down), speedText);
  const up = () => text(read((s) => s.up, (m) => m.up), speedText);
  const months = signal<Use[]>([]);
  effect(() => {
    if (!recording()) return;
    setting("day");
    const load = () => void month().then(months.set, () => {}); // 读不到就留着刚才的，一分钟后再读
    load();
    const timer = setInterval(load, 60_000);
    cleanup(() => clearInterval(timer));
  });
  const total = (name: string, all: () => Use[]) => (
    <View role="group" style={{ gap: 2 }}>
      <Text style={{ fontSize: 12, color: page().sub }}>{name}</Text>
      <Big>{sizeText(sum(all()).down + sum(all()).up)}</Big>
      <Text style={{ fontSize: 12, numberOfLines: 1, fontVariant: ["tabular-nums"], color: page().sub }}>{`↓ ${sizeText(sum(all()).down)}   ↑ ${sizeText(sum(all()).up)}`}</Text>
    </View>
  );
  return (
    <Scroll style={{ flex: 1 }}>
      <View style={{ paddingHorizontal: 20, paddingBottom: 24, gap: 14 }}>
        <Health />
        <View style={{ flexDirection: "row", gap: 14 }}>
          <Sheet style={{ flex: 1, height: 250, padding: 18, gap: 12 }}>
            <View style={{ width: 300 }}><Pair one={[say("下载", "Down"), down()]} two={[say("上传", "Up"), up()]} /></View>
            <Plot
              {...plot()} label={say("网速的走势", "Network over time")} format={speedText} value={say(`下载 ${down()}，上传 ${up()}`, `Down ${down()}, up ${up()}`)}
              lines={[{ points: line((s) => s.down, (m) => m.down) }, { points: line((s) => s.up, (m) => m.up) }]}
            />
            <View style={{ flexDirection: "row", gap: 12 }}>
              <Text style={{ fontSize: 11, color: page().sub }}>{ago(range())}</Text>
              <Text style={{ flex: 1, fontSize: 11, textAlign: "center", userSelect: "text", color: page().sub }}>{props.now.address ? say(`本地地址 ${props.now.address}`, `Local address ${props.now.address}`) : ""}</Text>
              <Text style={{ fontSize: 11, color: page().sub }}>{say("现在", "Now")}</Text>
            </View>
          </Sheet>
          <If when={recording()}>
            <Sheet style={{ width: 216, height: 250, padding: 18, gap: 22, justifyContent: "center" }}>
              {total(say("今天", "Today"), () => [...today().values()])}
              {total(say("本月", "This month"), months)}
            </Sheet>
          </If>
        </View>
        <If when={recording()} else={platform.os === "windows" ? null : (
          <Sheet>
            <Nothing symbol="list.bullet.rectangle" title={say("查看使用网络的应用", "See which apps use the network")} note={say("打开后，会记录每个应用今天和本月的用量。需要持续运行系统自带的 nettop，约占一个核心的 0.5%，因此默认关闭。", "Once on, it records how much each app uses today and this month. It keeps the system’s nettop running, about 0.5% of one core, so it’s off by default.")}>
              <Act strong title={say("开始记录", "Start recording")} onPress={() => perform(() => saveSetting("usage", true))} />
            </Nothing>
          </Sheet>
        )}>
          <Apps months={months()} find={props.find} />
        </If>
      </View>
    </Scroll>
  );
}

type Span = "now" | "today" | "month";
const SPANS: Span[] = ["now", "today", "month"];
function Apps(props: { months: Use[]; find: string }) {
  const span = signal<Span>("today");
  const words = signal(props.find);
  const open = signal<string | null>(null);
  let box: InputRef | undefined;
  const here = { when: "always", scope: "window" } as const;
  keymap.bind("mod+t", () => span.set(SPANS[(SPANS.indexOf(span()) + 1) % 3]!), here);
  keymap.bind("mod+f", () => box?.focus(), here);
  const all = computed(() => busy(span() === "now" ? (using() ?? []) : span() === "today" ? [...today().values()] : props.months));
  const found = computed(() => all().filter((one) => one.app.toLowerCase().includes(words().trim().toLowerCase())).slice(0, SHOWN));
  const most = () => Math.max(1, ...found().map((one) => Math.max(one.down, one.up)));
  const write = (n: number) => (span() === "now" ? speedText(n) : sizeText(n));
  const nothing = () =>
    words().trim() ? say("没有找到", "Nothing found")
    : stopped() ? say(`记录已停止：${stopped()}。请在设置里关闭“按应用记录网络用量”后重新打开。`, `Recording stopped: ${stopped()}. Turn “Record network use by app” off and on again in settings.`)
    : span() === "now" ? (using() ? say("目前没有应用使用网络", "No apps are using the network right now") : say("正在检测，约需十秒…", "Checking, about ten seconds…"))
    : say("还没有记录。仅在 Atlas 打开时记录。", "Nothing recorded yet. Usage is recorded only while Atlas is open.");
  return (
    <Sheet>
      <View style={{ height: 52, paddingLeft: 16, paddingRight: 12, gap: 10, flexDirection: "row", alignItems: "center", borderBottomWidth: 1, borderColor: page().shore }}>
        <Text role="header" style={{ fontSize: 13, fontWeight: 600, color: page().text }}>{say("各应用", "By app")}</Text>
        <Text style={{ flex: 1, fontSize: 12, numberOfLines: 1, color: page().sub }}>{stopped() && all().length ? say(`记录已停止：${stopped()}`, `Recording stopped: ${stopped()}`) : say("点击一行，查看应用当前的连接", "Click a row to see the app’s connections")}</Text>
        <SearchBox label={say("查找应用", "Find an app")} value={words()} onChange={words.set} width={170} handle={(input) => (box = input)} />
        <Segments label={say("时间段", "Period")} value={span()} options={[{ value: "now", title: say("现在", "Now") }, { value: "today", title: say("今天", "Today") }, { value: "month", title: say("本月", "This month") }]} onChange={span.set} />
      </View>
      <If when={found().length} else={<Text style={{ padding: 24, fontSize: 13, lineHeight: 19, textAlign: "center", color: page().sub }}>{nothing()}</Text>}>
        <View role="list" style={{ paddingVertical: 6 }}>
          <Each of={found()} key={(one) => one.app}>
            {(one) => {
              const on = () => open() === one().app;
              return (
                <View>
                  <View
                    role="button" accessibilityLabel={say(`${one().app}，下载 ${write(one().down)}，上传 ${write(one().up)}`, `${one().app}, down ${write(one().down)}, up ${write(one().up)}`)} accessibilityState={{ expanded: on() }}
                    onPress={() => open.set(on() ? null : one().app)} hoverStyle={{ backgroundColor: page().selected }}
                    style={{ height: 36, paddingLeft: 8, paddingRight: 16, gap: 8, flexDirection: "row", alignItems: "center" }}
                  >
                    <View style={{ width: 12, alignItems: "center" }}><Symbol name={on() ? "chevron.down" : "chevron.right"} size={9} /></View>
                    <Picture app={one().app} />
                    <Text style={{ flex: 1, fontSize: 13, numberOfLines: 1, color: page().text }}>{one().app}</Text>
                    <Amount share={one().down / most()} color={accent()} text={`↓ ${write(one().down)}`} />
                    <Amount share={one().up / most()} color={second()} text={`↑ ${write(one().up)}`} />
                  </View>
                  <If when={on()}><Hosts app={one().app} /></If>
                </View>
              );
            }}
          </Each>
        </View>
      </If>
    </Sheet>
  );
}
export function Picture(props: { app: string }) {
  return (
    <View style={{ width: 20, height: 20, alignItems: "center", justifyContent: "center" }}>
      <If when={icons()[props.app]} else={<Symbol name="gearshape" size={15} />}>{(src) => <Image src={src()} style={{ width: 20, height: 20 }} />}</If>
    </View>
  );
}
function Amount(props: { share: number; color: string; text: string }) {
  return (
    <View style={{ width: 170, marginLeft: 12, flexDirection: "row", alignItems: "center", gap: 8 }}>
      <View style={{ width: 60, height: 5, borderRadius: 2.5, overflow: "hidden", backgroundColor: fade(page().text, 0.08) }}>
        <View style={{ height: 5, width: `${Math.min(100, props.share * 100)}%`, borderRadius: 2.5, backgroundColor: props.color }} />
      </View>
      <Text style={{ flex: 1, fontSize: 12, textAlign: "right", numberOfLines: 1, fontVariant: ["tabular-nums"], color: page().text }}>{props.text}</Text>
    </View>
  );
}

/** 展开的一行：什么时候第一次记到它，现在连着谁。 */
function Hosts(props: { app: string }) {
  const failed = signal("");
  const all = resource(() => hosts(props.app).catch((error: Error) => (failed.set(error.message), [])));
  const first = resource(() => since(props.app));
  return (
    <View style={{ paddingLeft: 56, paddingRight: 16, paddingTop: 2, paddingBottom: 12, gap: 5 }}>
      <Text style={{ fontSize: 12, color: page().sub }}>
        {[
          first() ? say(`首次记录到联网：${first()}`, `First recorded on ${first()}`) : "",
          failed() ? say(`无法查询连接：${failed()}`, `Couldn’t look up connections: ${failed()}`) : !all() ? say("正在查询连接…", "Looking up connections…") : all()!.length ? say("当前连接", "Connected to") : say("目前没有连接", "No connections right now"),
        ].filter(Boolean).join(say("。", ". "))}
      </Text>
      <If when={all()?.length}>
        <View style={{ flexDirection: "row", flexWrap: "wrap", columnGap: 20, rowGap: 3 }}>
          <Each of={all()!.slice(0, 14)} key={(host) => `${host.address}:${host.port}`}>
            {(host) => <Text style={{ width: 300, flexGrow: 1, fontSize: 12, numberOfLines: 1, userSelect: "text", color: page().text }}>{`${host().name || host().address}:${host().port}`}</Text>}
          </Each>
        </View>
      </If>
    </View>
  );
}
