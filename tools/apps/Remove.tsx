// 卸载：先把会清掉的列出来，每一项写明凭什么说是它的，点了“移到废纸篓”才动手。卸过的在这里放回去。
import { accent, Act, apps, copyText, fade, files, type Job, type Leftover as Item, type Leftovers, page, perform, type Removed, say, Symbol, toast, why } from "atlas-sdk";
import { cleanup, Image, Scroll, signal, Text, untracked, View } from "nsh";
import { Check } from "../shared/Controls";
import { sizeText } from "../shared/units";
import { clockOf, type Row } from "./list";
import { busyMoving, pasts, remove } from "./store";
import { dearOf, proofOf, unsureOf, whatOf } from "./words";

const small = () => ({ fontSize: 12, lineHeight: 17, color: page().sub }) as const;
const tilde = (path: string) => path.replace(/^\/Users\/[^/]+/, "~");

/** 要卸掉的清单。只有最下面那个按钮会动手。 */
export function PlanList(props: { row: Row; back: () => void; gone: () => void }) {
  const found = signal<Leftovers | null>(null);
  const picked = signal<Record<string, boolean>>({});
  const problem = signal("");
  /** 移走了的，和没动成的原因。 */
  const went = signal<Record<string, true | string>>({});
  const asking = signal(false);
  const fetching = signal(false);
  const { path } = untracked(() => props.row);
  let looking: Job<Leftovers> | undefined;
  cleanup(() => looking?.stop());
  /** `list` 是先下载 Homebrew 的公开清单。 */
  const read = (list = false) => (looking = apps.leftovers(path, { list })).then((all) => {
    // 用户改过的听用户的；Homebrew 装的、查不清的，应用不在这里卸
    picked.set({ ...Object.fromEntries(all.items.map((i) => [i.path, i.sure && !(all.brew && (i.path === path || !all.brew.token))])), ...picked() });
    found.set(all);
  });
  read().catch((error: Error) => problem.set(error.message));
  const items = () => found()?.items ?? [];
  const locked = (item: Item) => item.path === path && found()?.brew !== undefined;
  const chosen = () => items().filter((i) => picked()[i.path] && went()[i.path] !== true);
  const sum = (some: Item[]) => {
    const text = sizeText(some.reduce((all, i) => all + (i.size ?? 0), 0));
    return some.some((i) => i.size === undefined) ? (some.some((i) => i.size) ? say(`至少 ${text}`, `at least ${text}`) : say("大小不知道", "size unknown")) : text;
  };
  const go = async () => {
    const some = chosen();
    const app = picked()[path] === true;
    const { name } = props.row;
    went.set(Object.fromEntries(Object.entries(went()).filter(([, one]) => one === true)));
    try {
      const gone = await remove(path, some.map((i) => i.path), (told) => {
        if ("asking" in told) asking.set(true);
        else if ("moved" in told) went.set({ ...went(), [told.moved]: true });
        else went.set({ ...went(), [told.failed]: why(told.why) || say("没有动成", "It didn’t work") });
      });
      const failed = some.filter((i) => typeof went()[i.path] === "string").length;
      if (app && gone && !failed) return props.gone();
      if (app && !gone) toast(say(`“${name}”没有卸掉`, `“${name}” wasn’t removed`), true);
      else if (failed) toast(app ? say(`应用卸了，还有 ${failed} 项没动成`, `The app is gone, but ${failed} items weren’t moved`) : say(`${failed} 项没动成`, `${failed} items weren’t moved`), true);
      else toast(say(`清掉了 ${some.length} 项，应用还在`, `Removed ${some.length} items. The app is still here`));
    } finally {
      asking.set(false);
    }
  };
  const words = () => {
    if (busyMoving()) return asking() ? say("有的要管理员密码，系统会问你", "Some need an admin password. macOS will ask") : say(`正在移走，好了 ${Object.values(went()).filter((one) => one === true).length} 项`, `Moving. ${Object.values(went()).filter((one) => one === true).length} done`);
    if (!chosen().length) return say("一项都没勾", "Nothing is ticked");
    const what = say(`${chosen().length} 项，${sum(chosen())}，移到废纸篓，能放回去。`, `${chosen().length} items, ${sum(chosen())}, go to the Trash. You can put them back.`);
    return what + (props.row.running ? say("它开着，会先退出。", " It’s open and will quit first.") : "") + (chosen().some((i) => i.admin) ? say("有的要管理员密码。", " Some need an admin password.") : "");
  };
  const fetchList = () => perform(async () => {
    fetching.set(true);
    try {
      await read(true);
    } finally {
      fetching.set(false);
    }
  });
  const parts = (): { sort: Item["sort"]; title: string }[] => [
    { sort: "own" as const, title: say("一定是它的", "Definitely its own") },
    { sort: "maybe" as const, title: say("多半是它的，没替你勾", "Probably its own, left unticked") },
    { sort: "shared" as const, title: say("还有别人在用，没替你勾", "Used by others too, left unticked") },
  ].filter((part) => items().some((i) => i.sort === part.sort));
  return (
    <View style={{ flex: 1 }}>
      <If when={found()} else={<Text style={{ flex: 1, paddingHorizontal: 18, ...small() }}>{problem() || say("正在找它留下的东西…", "Looking for what it left behind…")}</Text>}>
        <Scroll style={{ flex: 1 }}>
          <View style={{ paddingHorizontal: 18, paddingBottom: 14, gap: 16 }}>
            <If when={found()?.brew}>{(brew) => <Brewed {...brew()} />}</If>
            <Each of={parts()} key={(part) => part.sort}>
              {(part) => {
                const some = () => items().filter((i) => i.sort === part().sort);
                return (
                  <View style={{ gap: 2 }}>
                    <View style={{ paddingBottom: 4, gap: 10, flexDirection: "row", alignItems: "center" }}>
                      <Text role="header" style={{ flex: 1, fontSize: 12, fontWeight: 600, color: page().text }}>{part().title}</Text>
                      <Text style={{ fontSize: 12, fontVariant: ["tabular-nums"], color: page().sub }}>{sum(some())}</Text>
                    </View>
                    <Each of={some()} key={(i) => i.path}>
                      {(item) => <Leftover item={item()} on={picked()[item().path] === true} locked={locked(item())} went={went()[item().path]} onChange={(on) => picked.set({ ...picked(), [item().path]: on })} />}
                    </Each>
                  </View>
                );
              }}
            </Each>
            <If when={!found()?.list}>
              <View style={{ paddingTop: 12, gap: 8, alignItems: "flex-start", borderTopWidth: 1, borderColor: page().shore }}>
                <Text style={small()}>{say("Homebrew 有一份公开的清单，写着很多应用会把东西放在哪。下载它，能认得更准。", "Homebrew keeps a public list of where many apps leave things. With it, more leftovers can be recognized.")}</Text>
                <Act symbol="arrow.down.circle" disabled={fetching()} title={fetching() ? say("正在下载…", "Downloading…") : say("下载清单，2 MB", "Download the list, 2 MB")} onPress={fetchList} />
              </View>
            </If>
          </View>
        </Scroll>
      </If>
      <View style={{ padding: 16, gap: 11, borderTopWidth: 1, borderColor: page().shore }}>
        <If when={found()}><Text accessibilityLiveRegion="polite" style={{ fontSize: 12, lineHeight: 17, color: page().text }}>{words()}</Text></If>
        <View style={{ gap: 8, flexDirection: "row" }}>
          <Act title={say("先不卸", "Not now")} disabled={busyMoving()} onPress={props.back} />
          <If when={found()}><Act strong symbol="trash" title={say("移到废纸篓", "Move to Trash")} disabled={busyMoving() || !chosen().length} onPress={() => perform(go)} /></If>
        </View>
      </View>
    </View>
  );
}

/** Homebrew 装的由它自己卸；查不清的先停下来说明，不硬删。 */
function Brewed(props: NonNullable<Leftovers["brew"]>) {
  const unsure = () => (props.why ? unsureOf(props.why) : "");
  return (
    <View style={{ padding: 14, gap: 9, borderRadius: 14, backgroundColor: fade(accent(), 0.1) }}>
      <Text style={{ fontSize: 13, lineHeight: 18, fontWeight: 600, color: page().text }}>{props.token ? say("这是用 Homebrew 装的", "Installed with Homebrew") : say("先停一下，没查清是不是 Homebrew 装的", "Not sure whether Homebrew installed this")}</Text>
      <Text style={small()}>{props.token
        ? say("要让 Homebrew 来卸，不然它一直以为还装着。留下的东西可以先在这里清掉，再到终端里运行：", "Let Homebrew uninstall it, or it will think the app is still there. Clear the leftovers here first if you like, then run this in Terminal:")
        : say(`${unsure()}。弄清楚以前不替你卸。到终端里运行这条，看看清单里有没有它：`, `${unsure()}. It won’t be uninstalled here until that’s clear. Run this in Terminal to see whether it’s on the list:`)}</Text>
      <Text style={{ fontSize: 12, lineHeight: 17, fontFamily: "ui-monospace", userSelect: "text", color: page().text }}>{props.command}</Text>
      <View style={{ alignItems: "flex-start" }}><Act strong={props.token !== undefined} symbol="doc.on.doc" title={props.token ? say("复制卸载命令", "Copy the uninstall command") : say("复制命令", "Copy the command")} onPress={() => perform(() => copyText(props.command))} /></View>
    </View>
  );
}

function Leftover(props: { item: Item; on: boolean; locked: boolean; went?: true | string; onChange: (on: boolean) => void }) {
  const item = () => props.item;
  const moved = () => props.went === true;
  const care = () => (props.locked ? "" : item().dear ? say(`${dearOf(item())}，没替你勾`, `It ${dearOf(item())}, so it’s left unticked`) : item().size === undefined ? say("没有权限看里面，没替你勾", "Can’t look inside without permission, so it’s left unticked") : "");
  return (
    <View style={{ paddingVertical: 7, gap: 10, flexDirection: "row", alignItems: "flex-start", opacity: moved() ? 0.45 : 1, transitionProperty: "opacity", transitionDuration: 180 }}>
      <View style={{ width: 16, paddingTop: 1 }}>
        <If when={!moved()} else={<Symbol name="checkmark.circle.fill" size={14} color={accent()} />}><Check on={props.on} disabled={busyMoving() || props.locked} label={item().path} onChange={props.onChange} /></If>
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <View style={{ gap: 8, flexDirection: "row" }}>
          <Text style={{ flex: 1, fontSize: 13, lineHeight: 17, numberOfLines: 1, color: page().text }}>{[whatOf(item()), item().admin ? say("要管理员密码", "needs an admin password") : ""].filter(Boolean).join(say("，", ", "))}</Text>
          <Text style={{ fontSize: 12, lineHeight: 17, fontVariant: ["tabular-nums"], color: page().sub }}>{item().size === undefined ? say("大小不知道", "size unknown") : sizeText(item().size!)}</Text>
        </View>
        <If when={props.locked || proofOf(item())}><Text style={small()}>{props.locked ? say("不在这里卸", "Not removed here") : proofOf(item())}</Text></If>
        <If when={care()}>{(text) => <Text style={{ ...small(), color: page().text }}>{text()}</Text>}</If>
        <View role="button" accessibilityLabel={say(`在访达里显示 ${item().path}`, `Show ${item().path} in Finder`)} onPress={() => perform(() => files.reveal(item().path))} hoverStyle={{ opacity: 0.65 }}><Text style={{ fontSize: 11, lineHeight: 15, numberOfLines: 2, color: page().sub }}>{tilde(item().path)}</Text></View>
        <If when={typeof props.went === "string" && props.went}>{(why) => <Text role="alert" style={{ fontSize: 12, lineHeight: 17, fontWeight: 600, color: page().text }}>{why()}</Text>}</If>
      </View>
    </View>
  );
}

/** 卸过的，一次一行。废纸篓里还有的都能放回去。 */
export function PastList(props: { close: () => void; back: (past: Removed) => void }) {
  return (
    <View style={{ width: 336, backgroundColor: page().water, borderLeftWidth: 1, borderColor: page().shore }}>
      <View style={{ paddingTop: 16, paddingLeft: 18, paddingRight: 14, paddingBottom: 6, flexDirection: "row", alignItems: "center" }}>
        <Text role="header" style={{ flex: 1, fontSize: 16, fontWeight: 700, color: page().text }}>{say("卸过的", "Uninstalled")}</Text>
        <Act bare symbol="xmark" title={say("关上", "Close")} onPress={props.close} />
      </View>
      <Text style={{ paddingHorizontal: 18, paddingBottom: 8, ...small() }}>{say("东西还在废纸篓里的，都能放回原来的地方。用这里的“放回去”，访达里的不一定管用。清空废纸篓以后就找不回来了。", "Anything still in the Trash can go back where it was. Use the button here, because Finder’s own Put Back doesn’t always work. Once the Trash is emptied, it’s gone.")}</Text>
      <Scroll style={{ flex: 1 }}>
        <View style={{ paddingHorizontal: 18, paddingBottom: 18 }}>
          <Each of={pasts()} key={(one) => one.id}>
            {(one) => (
              <View style={{ minHeight: 60, gap: 11, flexDirection: "row", alignItems: "center" }}>
                <If when={one().icon} else={<Symbol name="app.dashed" size={24} />}>{(src) => <Image src={src()} style={{ width: 30, height: 30 }} accessibilityLabel="" />}</If>
                <View style={{ flex: 1, gap: 1 }}>
                  <Text style={{ fontSize: 13, fontWeight: 500, numberOfLines: 1, color: page().text }}>{one().name}</Text>
                  <Text style={{ ...small(), numberOfLines: 1 }}>{clockOf(one().at)}</Text>
                  <Text style={{ ...small(), numberOfLines: 1 }}>{[one().left < one().all ? say(`${one().all} 项里 ${one().left} 项还在`, `${one().left} of ${one().all} still there`) : say(`${one().all} 项`, `${one().all} items`), one().unknown ? say(`至少 ${sizeText(one().size)}`, `at least ${sizeText(one().size)}`) : sizeText(one().size)].join(say("，", ", "))}</Text>
                </View>
                <Act title={say("放回去", "Put back")} disabled={busyMoving()} onPress={() => props.back(one())} />
              </View>
            )}
          </Each>
        </View>
      </Scroll>
    </View>
  );
}
