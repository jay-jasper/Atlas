// 卸载：先把会清掉的列出来，每一项写明凭什么说是它的，点了“移到废纸篓”才动手。卸过的在这里放回去。
import { accent, Act, apps, copyText, fade, files, type Job, type Leftover as Item, type Leftovers, page, perform, type Removed, say, Symbol, toast, why } from "atlas-sdk";
import { cleanup, Image, Scroll, signal, Text, untracked, View } from "nsh";
import { Check } from "../shared/Controls";
import { sizeText } from "../shared/units";
import { clockOf, type Row } from "./list";
import { busyMoving, pasts, remove } from "./store";
import { dearOf, isFile, proofOf, unsureOf, whatOf, windows } from "./words";

const small = () => ({ fontSize: 12, lineHeight: 17, color: page().sub }) as const;
const tilde = (path: string) => path.replace(/^\/Users\/[^/]+/, "~");

/** 要卸掉的清单。只有最下面那个按钮会动手。Windows 上应用由自带的卸载程序卸，卸完再清它留下的。 */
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
  /** Windows 上这里动不了的，写明为什么：装它的文件夹要等应用卸了才能动，要管理员的不提权。 */
  const blocked = (item: Item) => (!windows || item.path === path ? "" : item.admin ? say("需要管理员权限，无法在这里移除", "Needs an administrator, so it can’t be removed here") : item.what === "app" && !picked()[path] ? say("只能与应用一起移除", "Can only be removed together with the app") : "");
  const on = (item: Item) => picked()[item.path] === true && !blocked(item);
  const chosen = () => items().filter((i) => on(i) && went()[i.path] !== true);
  /** Windows 上应用已经卸了，还有没移除的：应用不在了，不能再来一次。 */
  const over = () => windows && went()[path] === true && !busyMoving();
  const sum = (some: Item[]) => {
    const text = sizeText(some.reduce((all, i) => all + (i.size ?? 0), 0));
    return some.some((i) => i.size === undefined) ? (some.some((i) => i.size) ? say(`至少 ${text}`, `at least ${text}`) : say("大小未知", "size unknown")) : text;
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
        else went.set({ ...went(), [told.failed]: why(told.why) || (windows ? say("未能移除", "It couldn’t be removed") : say("未能移动", "It couldn’t be moved")) });
      });
      const failed = some.filter((i) => typeof went()[i.path] === "string").length;
      if (app && gone && !failed) return props.gone();
      if (app && !gone) toast(say(`未能卸载“${name}”`, `Couldn’t uninstall “${name}”`), true);
      else if (failed && windows) toast(app ? say(`应用已卸载，但有 ${failed} 项未能移除`, `The app was uninstalled, but ${failed} ${failed === 1 ? "item" : "items"} couldn’t be removed`) : say(`${failed} 项未能移除`, `${failed} ${failed === 1 ? "item" : "items"} couldn’t be removed`), true);
      else if (failed) toast(app ? say(`应用已卸载，但有 ${failed} 项未能移动`, `The app was uninstalled, but ${failed} ${failed === 1 ? "item" : "items"} couldn’t be moved`) : say(`${failed} 项未能移动`, `${failed} ${failed === 1 ? "item" : "items"} couldn’t be moved`), true);
      else toast(say(`已移除 ${some.length} 项，应用仍保留`, `Removed ${some.length} ${some.length === 1 ? "item" : "items"}. The app is still installed`));
    } finally {
      asking.set(false);
    }
  };
  const onWindows = () => {
    const [some, app] = [chosen().filter((i) => i.path !== path), picked()[path] === true];
    if (busyMoving()) return app && went()[path] !== true ? say("正在卸载。如果卸载程序打开了窗口，请按提示操作。需要管理员权限时，系统会提示你。", "Uninstalling. If the uninstaller opens a window, follow its steps. Windows asks if it needs an administrator.") : say("正在移除应用留下的文件和设置", "Removing the files and settings the app left behind");
    if (over()) return say("应用已卸载。未能移除的项目需要你自行处理。", "The app was uninstalled. You’ll need to remove the remaining items yourself.");
    if (!chosen().length) return say("未选择任何项目", "Nothing is selected");
    const count = some.length;
    const rest = !count ? "" : app
      ? say(`随后移除另外 ${count} 项（${sum(some)}），这些可以放回原处。`, ` Then ${count} other ${count === 1 ? "item" : "items"} (${sum(some)}) will be removed. You can put ${count === 1 ? "it" : "those"} back later.`)
      : say(`将移除 ${count} 项（${sum(some)}），之后可以放回原处。`, `${count} ${count === 1 ? "item" : "items"} (${sum(some)}) will be removed. You can put ${count === 1 ? "it" : "them"} back later.`);
    return (app ? say("将打开应用自带的卸载程序。应用卸载后无法撤销，需要时只能重新安装。", "This opens the app’s own uninstaller. Uninstalling can’t be undone. You’d have to install the app again.") : "") + rest + (props.row.running ? say("应用正在运行，会先请求退出。", " The app is open and will be asked to quit first.") : "");
  };
  const words = () => {
    if (windows) return onWindows();
    if (busyMoving()) return asking() ? say("部分项目需要管理员密码，系统会提示你输入", "Some items need an admin password. macOS will ask") : say(`正在移到废纸篓，已完成 ${Object.values(went()).filter((one) => one === true).length} 项`, `Moving to the Trash. ${Object.values(went()).filter((one) => one === true).length} done`);
    if (!chosen().length) return say("未选择任何项目", "Nothing is selected");
    const what = say(`${chosen().length} 项（${sum(chosen())}）将移到废纸篓，之后可以放回原处。`, `${chosen().length} ${chosen().length === 1 ? "item" : "items"} (${sum(chosen())}) will move to the Trash. You can put ${chosen().length === 1 ? "it" : "them"} back later.`);
    return what + (props.row.running ? say("应用正在运行，会先退出。", " The app is open and will quit first.") : "") + (chosen().some((i) => i.admin) ? say("部分项目需要管理员密码。", " Some items need an admin password.") : "");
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
    { sort: "own" as const, title: say("确定属于此应用", "Definitely belongs to this app") },
    { sort: "maybe" as const, title: say("可能属于此应用，默认不选", "Probably belongs to this app, not selected") },
    { sort: "shared" as const, title: say("其他应用也在使用，默认不选", "Also used by other apps, not selected") },
  ].filter((part) => items().some((i) => i.sort === part.sort));
  return (
    <View style={{ flex: 1 }}>
      <If when={found()} else={<Text style={{ flex: 1, paddingHorizontal: 18, ...small() }}>{problem() || say("正在查找相关文件…", "Looking for related files…")}</Text>}>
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
                      {(item) => <Leftover item={item()} itself={item().path === path} on={on(item())} off={locked(item()) ? say("不在这里移除", "Not removed here") : blocked(item())} went={went()[item().path]} onChange={(on) => picked.set({ ...picked(), [item().path]: on })} />}
                    </Each>
                  </View>
                );
              }}
            </Each>
            <If when={!windows && !found()?.list}>
              <View style={{ paddingTop: 12, gap: 8, alignItems: "flex-start", borderTopWidth: 1, borderColor: page().shore }}>
                <Text style={small()}>{say("Homebrew 有一份公开清单，记录了许多应用的文件位置。下载后识别更准确。", "Homebrew keeps a public list of where many apps store their files. Download it to recognize more leftovers.")}</Text>
                <Act symbol="arrow.down.circle" disabled={fetching()} title={fetching() ? say("正在下载…", "Downloading…") : say("下载清单（2 MB）", "Download list (2 MB)")} onPress={fetchList} />
              </View>
            </If>
          </View>
        </Scroll>
      </If>
      <View style={{ padding: 16, gap: 11, borderTopWidth: 1, borderColor: page().shore }}>
        <If when={found()}><Text accessibilityLiveRegion="polite" style={{ fontSize: 12, lineHeight: 17, color: page().text }}>{words()}</Text></If>
        <View style={{ gap: 8, flexDirection: "row" }}>
          <Act title={over() ? say("关闭", "Close") : say("暂不卸载", "Not now")} disabled={busyMoving()} onPress={() => (over() ? props.gone() : props.back())} />
          <If when={found() && !over()}><Act strong symbol="trash" title={!windows ? say("移到废纸篓", "Move to Trash") : picked()[path] ? say("卸载", "Uninstall") : say("移除所选项目", "Remove selected")} disabled={busyMoving() || !chosen().length} onPress={() => perform(go)} /></If>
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
      <Text style={{ fontSize: 13, lineHeight: 18, fontWeight: 600, color: page().text }}>{props.token ? say("此应用由 Homebrew 安装", "Installed with Homebrew") : say("无法确认是否由 Homebrew 安装", "Not sure whether Homebrew installed this")}</Text>
      <Text style={small()}>{props.token
        ? say("请用 Homebrew 卸载，否则它会一直认为应用仍已安装。可以先在这里移除相关文件，再在终端中运行：", "Let Homebrew uninstall it, or it will think the app is still installed. You can remove the related files here first, then run this in Terminal:")
        : say(`${unsure()}。确认之前无法在这里卸载。请在终端中运行以下命令，查看清单中是否有此应用：`, `${unsure()}. It can’t be uninstalled here until that’s clear. Run this in Terminal to see whether it’s on the list:`)}</Text>
      <Text style={{ fontSize: 12, lineHeight: 17, fontFamily: "ui-monospace", userSelect: "text", color: page().text }}>{props.command}</Text>
      <View style={{ alignItems: "flex-start" }}><Act strong={props.token !== undefined} symbol="doc.on.doc" title={props.token ? say("复制卸载命令", "Copy uninstall command") : say("复制命令", "Copy command")} onPress={() => perform(() => copyText(props.command))} /></View>
    </View>
  );
}

function Leftover(props: { item: Item; itself: boolean; on: boolean; /** 为什么不能选。 */ off: string; went?: true | string; onChange: (on: boolean) => void }) {
  const item = () => props.item;
  const moved = () => props.went === true;
  const care = () => (props.off || (windows && props.itself) ? "" : item().dear ? say(`${dearOf(item())}，默认不选`, `It ${dearOf(item())}, so it isn’t selected`) : item().size === undefined ? say("没有权限读取内容，默认不选", "Its contents can’t be read without permission, so it isn’t selected") : "");
  return (
    <View style={{ paddingVertical: 7, gap: 10, flexDirection: "row", alignItems: "flex-start", opacity: moved() ? 0.45 : 1, transitionProperty: "opacity", transitionDuration: 180 }}>
      <View style={{ width: 16, paddingTop: 1 }}>
        <If when={!moved()} else={<Symbol name="checkmark.circle.fill" size={14} color={accent()} />}><Check on={props.on} disabled={busyMoving() || props.off !== ""} label={item().path} onChange={props.onChange} /></If>
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <View style={{ gap: 8, flexDirection: "row" }}>
          <Text style={{ flex: 1, fontSize: 13, lineHeight: 17, numberOfLines: 1, color: page().text }}>{[whatOf(item(), props.itself), !item().admin ? "" : !windows ? say("需要管理员密码", "needs an admin password") : props.itself ? say("需要管理员权限", "needs an administrator") : ""].filter(Boolean).join(say("，", ", "))}</Text>
          <Text style={{ fontSize: 12, lineHeight: 17, fontVariant: ["tabular-nums"], color: page().sub }}>{item().size === undefined ? say("大小未知", "size unknown") : sizeText(item().size!)}</Text>
        </View>
        <If when={props.off || proofOf(item())}><Text style={small()}>{props.off || proofOf(item())}</Text></If>
        <If when={care()}>{(text) => <Text style={{ ...small(), color: page().text }}>{text()}</Text>}</If>
        <View role="button" accessibilityLabel={isFile(item().path) ? say(`在访达中显示 ${item().path}`, `Show ${item().path} in Finder`) : say(`复制位置 ${item().path}`, `Copy location ${item().path}`)} onPress={() => perform(() => (isFile(item().path) ? files.reveal(item().path) : copyText(item().path)))} hoverStyle={{ opacity: 0.65 }}><Text style={{ fontSize: 11, lineHeight: 15, numberOfLines: 2, color: page().sub }}>{tilde(item().path)}</Text></View>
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
        <Text role="header" style={{ flex: 1, fontSize: 16, fontWeight: 700, color: page().text }}>{windows ? say("可以放回的内容", "Can be put back") : say("已卸载", "Uninstalled")}</Text>
        <Act bare symbol="xmark" title={say("关闭", "Close")} onPress={props.close} />
      </View>
      <Text style={{ paddingHorizontal: 18, paddingBottom: 8, ...small() }}>{windows ? say("这里可以放回应用留下的文件和设置，应用本身需要重新安装。清空回收站后，其中的文件无法恢复。", "This puts back files and settings that apps left behind. The apps themselves have to be installed again. Once the Recycle Bin is emptied, files in it can’t be recovered.") : say("仍在废纸篓中的项目都可以放回原处。请使用这里的“放回原处”，访达中的同名命令不一定有效。清空废纸篓后无法恢复。", "Anything still in the Trash can go back where it was. Use the button here, because Finder’s own Put Back doesn’t always work. Once the Trash is emptied, it can’t be recovered.")}</Text>
      <Scroll style={{ flex: 1 }}>
        <View style={{ paddingHorizontal: 18, paddingBottom: 18 }}>
          <Each of={pasts()} key={(one) => one.id}>
            {(one) => (
              <View style={{ minHeight: 60, gap: 11, flexDirection: "row", alignItems: "center" }}>
                <If when={one().icon} else={<Symbol name="app.dashed" size={24} />}>{(src) => <Image src={src()} style={{ width: 30, height: 30 }} accessibilityLabel="" />}</If>
                <View style={{ flex: 1, gap: 1 }}>
                  <Text style={{ fontSize: 13, fontWeight: 500, numberOfLines: 1, color: page().text }}>{one().name}</Text>
                  <Text style={{ ...small(), numberOfLines: 1 }}>{clockOf(one().at)}</Text>
                  <Text style={{ ...small(), numberOfLines: 1 }}>{[one().left < one().all ? windows ? say(`共 ${one().all} 项，${one().left} 项可以放回`, `${one().left} of ${one().all} can be put back`) : say(`共 ${one().all} 项，${one().left} 项仍在废纸篓`, `${one().left} of ${one().all} still in the Trash`) : say(`${one().all} 项`, `${one().all} ${one().all === 1 ? "item" : "items"}`), one().unknown ? say(`至少 ${sizeText(one().size)}`, `at least ${sizeText(one().size)}`) : sizeText(one().size)].join(say("，", ", "))}</Text>
                </View>
                <Act title={say("放回原处", "Put back")} disabled={busyMoving()} onPress={() => props.back(one())} />
              </View>
            )}
          </Each>
        </View>
      </Scroll>
    </View>
  );
}
