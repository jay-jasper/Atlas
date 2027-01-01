// 占地方的文件：重复的一组一组列，很久没动的排成一张表。选了文件夹才找，移走的都进废纸篓。
import { accent, Act, Desk, DeskBar, fade, Nothing, page, perform, say, Segments, Symbol } from "atlas-sdk";
import { cleanup, computed, keymap, List, signal, Text, untracked, View } from "nsh";
import { AlertDialog } from "nsh/base";
import { Check } from "../shared/Controls";
import { here as paths } from "../shared/paths";
import { sizeText } from "../shared/units";
import { type By, canPick, dateOf, type Group, idleText, keepOldest, lastText, type One, spare, tilde, wanted } from "./data";
import { choose, type Finder, folder, large, leave, look, twins } from "./store";

const here = { when: "always", scope: "window" } as const;
const small = () => ({ fontSize: 12, lineHeight: 17, color: page().sub }) as const;
const digits = { fontVariant: ["tabular-nums" as const] };
const labelOf = (file: One) => `${paths.nameOf(file.path)}${say("，", ", ")}${tilde(paths.folderOf(file.path))}`;
type Page = "twins" | "old";

export function Room(props: { at?: string; path?: string }) {
  const at = signal<Page>(props.at === "old" ? "old" : "twins");
  const over = signal(false);
  const now = () => (at() === "old" ? large : twins);
  cleanup(leave);
  if (props.path) untracked(() => look(props.path!, now()));
  keymap.bind("mod+1", () => at.set("twins"), here);
  keymap.bind("mod+2", () => at.set("old"), here);
  keymap.bind("mod+o", () => void perform(() => choose(now())), here);
  keymap.bind("mod+r", () => { if (folder() && now().state() !== "going" && !now().moving()) now().start(); }, here);
  keymap.bind("mod+backspace", () => void perform(() => tidy(now())), here);
  keymap.bind("escape", () => (now().state() === "going" || now().moving() ? now().stop() : now().pick({})), here);
  return (
    <Desk>
      <View
        onFileDragEnter={() => over.set(true)} onFileDragLeave={() => over.set(false)}
        onFileDrop={({ uris }) => { over.set(false); if (uris[0]) look(paths.pathOf(uris[0]), now()); }}
        style={{ flex: 1 }}
      >
        <DeskBar clear title={say("占用空间的文件", "Files taking up space")}>
          <Segments label={say("页面", "Page")} value={at()} options={[{ value: "twins" as Page, title: say("重复文件", "Duplicates") }, { value: "old" as Page, title: say("长期未用", "Untouched") }]} onChange={at.set} />
        </DeskBar>
        <If when={at() === "old"} else={<Twins />}><Old /></If>
        <If when={over()}>
          <View style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0, gap: 14, alignItems: "center", justifyContent: "center", pointerEvents: "none", backgroundColor: fade(page().panel, 0.94) }}>
            <Symbol name="folder" size={44} color={accent()} />
            <Text style={{ fontSize: 20, fontWeight: 700, color: page().text }}>{say("松开以在此文件夹中查找", "Drop to search this folder")}</Text>
          </View>
        </If>
      </View>
    </Desk>
  );
}

async function tidy(from: Finder): Promise<void> {
  const files = from.chosen();
  if (!files.length || from.moving() || from.state() === "going") return;
  const again = from === twins ? say("移动前会再次比对，每组至少保留一份。", "Each file is compared once more first, and one copy of each always stays. ") : say("移动前会再次检查，已更改的文件不会移动。", "Files that changed since the search are left alone. ");
  const { action } = await AlertDialog.show({
    title: say(`将 ${files.length} 个文件移到废纸篓？`, `Move ${files.length} ${files.length === 1 ? "file" : "files"} to the Trash?`),
    description: `${again}${say("清空废纸篓后才会释放空间。", "Space is freed once you empty the Trash.")}${paths.windows ? "" : say("iCloud 中的文件也会从你的其他设备上移除。", " Anything in iCloud is removed from your other devices too.")}`,
    closeOnEscape: true,
    actions: [{ id: "no", label: say("取消", "Cancel"), role: "cancel" }, { id: "yes", label: say("移到废纸篓", "Move to Trash") }],
  });
  if (action === "yes") await from.trash();
}

/** 还没选、没找成、什么都没有时写什么；别的时候是找到的东西。 */
function Frame(props: { from: Finder; symbol: string; title: string; note: string; none: string; head: string; found: boolean; tools?: any; children?: any }) {
  const from = () => props.from;
  const name = () => paths.nameOf(folder());
  const pick = () => perform(() => choose(from()));
  const going = () => from().state() === "going";
  const count = () => from().count();
  const skipped = () => [
    count().cloud ? say(`${count().cloud} 个未从云端下载的文件`, `${count().cloud} still in the cloud`) : "",
    count().packages ? say(`${count().packages} 个应用和图库`, `${count().packages} ${count().packages === 1 ? "app or library" : "apps and libraries"}`) : "",
    count().blocked ? say(`${count().blocked} 个无权限读取的文件`, `${count().blocked} that couldn’t be read`) : "",
  ].filter(Boolean).join(say("、", ", "));
  /** 一个都没找到就出了错。原因写在中间，上面不再说一遍。 */
  const failed = () => from().problem() !== "" && !props.found;
  const note = () => {
    if (failed()) return "";
    if (from().moving()) return count().all ? say("正在再次核对，一致的才会移动", "Checking once more before moving anything") : say("正在移到废纸篓", "Moving to the Trash");
    const seen = count().seen.toLocaleString();
    if (going()) return count().all ? say(`正在比对大小相同的文件，已完成 ${Math.floor((100 * count().read) / count().all)}%`, `Comparing files of the same size, ${Math.floor((100 * count().read) / count().all)}% done`) : say(`已检查 ${seen} 个文件`, `${seen} files checked`);
    const start = from().problem() || (from().state() === "stopped" ? say(`已停止，检查了 ${seen} 个文件`, `Stopped after ${seen} files`) : say(`已检查 ${seen} 个文件`, `${seen} files checked`));
    return start + (skipped() ? say(`，已跳过 ${skipped()}`, `. Skipped ${skipped()}`) : "");
  };
  return (
    <If when={from().state() !== "none"} else={
      <Nothing symbol={props.symbol} title={props.title} note={props.note}>
        <If when={folder()}><Act strong symbol="magnifyingglass" title={say(`在“${name()}”中查找`, `Search “${name()}”`)} onPress={() => from().start()} /></If>
        <Act strong={!folder()} symbol="folder" title={folder() ? say("选择其他文件夹…", "Choose another folder…") : say("选择文件夹…", "Choose folder…")} onPress={pick} />
      </Nothing>
    }>
      <View style={{ flex: 1 }}>
        <View style={{ paddingHorizontal: 26, paddingTop: 4, paddingBottom: 14, gap: 12 }}>
          <View style={{ gap: 10, flexDirection: "row", alignItems: "center" }}>
            <View style={{ flex: 1, gap: 3 }}>
              <Text role="header" style={{ fontSize: 22, lineHeight: 28, fontWeight: 700, numberOfLines: 1, ...digits, color: page().text }}>{failed() ? say("未能完成查找", "Couldn’t finish searching") : props.head}</Text>
              <Text accessibilityLiveRegion="polite" style={{ ...small(), numberOfLines: 1, ...digits }}>{note()}</Text>
            </View>
            <View style={{ maxWidth: 210 }}><Act symbol="folder" disabled={from().moving()} title={name()} onPress={pick} /></View>
            <If when={going() || from().moving()} else={<Act bare symbol="arrow.clockwise" title={say("重新查找", "Search again")} onPress={() => from().start()} />}><Act symbol="stop.fill" title={say("停止", "Stop")} onPress={() => from().stop()} /></If>
          </View>
          <If when={(going() || from().moving()) && count().all}>
            <View role="progressbar" accessibilityLabel={say("进度", "Progress")} accessibilityValue={{ now: Math.floor((100 * count().read) / count().all), min: 0, max: 100 }} style={{ height: 4, borderRadius: 2, overflow: "hidden", backgroundColor: fade(page().text, 0.09) }}>
              <View style={{ height: 4, width: `${Math.min(100, (100 * count().read) / count().all)}%`, backgroundColor: accent() }} />
            </View>
          </If>
          {props.tools}
        </View>
        <Told from={from()} />
        <View style={{ flex: 1, borderTopWidth: 1, borderColor: page().shore }}>
          <If when={props.found} else={
            <If when={!going()} else={<Nothing symbol={props.symbol} title={say("正在查找…", "Searching…")} note={say("找到的文件会陆续显示，可随时停止。查找时会优先保证其他应用的运行。", "Results appear as they’re found, and you can stop any time. Your other apps get priority while it runs.")} />}>
              <If when={from().problem()} else={<Nothing symbol="checkmark.seal" title={props.none} />}>{(why) => <Nothing symbol="folder.badge.questionmark" title={say("请尝试其他位置", "Try somewhere else")} note={why()}><Act strong symbol="folder" title={say("选择其他文件夹…", "Choose another folder…")} onPress={pick} /></Nothing>}</If>
            </If>
          }>{props.children}</If>
        </View>
        <If when={props.found}><Foot from={from()} /></If>
      </View>
    </If>
  );
}

/** 刚移走的结果，没动的写清为什么。 */
function Told(props: { from: Finder }) {
  return (
    <If when={props.from.result()}>
      {(done) => (
        <View role="alert" style={{ marginHorizontal: 14, marginBottom: 14, paddingVertical: 11, paddingLeft: 14, paddingRight: 10, gap: 12, borderRadius: 14, flexDirection: "row", alignItems: "center", backgroundColor: fade(accent(), 0.12) }}>
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={{ fontSize: 13, lineHeight: 18, fontWeight: 600, color: page().text }}>{done().moved ? say(`${done().moved} 个文件已移到废纸篓，清空后${done().rough ? "大约" : ""}可释放 ${sizeText(done().freed)}`, `${done().moved} moved to the Trash. Emptying it frees ${done().rough ? "about " : ""}${sizeText(done().freed)}`) : say("未移动任何文件", "Nothing was moved")}</Text>
            <Each of={done().kept.slice(0, 3)}>{(one) => <Text style={{ ...small(), numberOfLines: 1 }}>{say(`${paths.nameOf(one().path)}：${one().why}`, `${paths.nameOf(one().path)}: ${one().why}`)}</Text>}</Each>
            <If when={done().problem}>{(why) => <Text style={small()}>{say(`未全部完成：${why()}`, `Not finished: ${why()}`)}</Text>}</If>
            <If when={done().kept.length > 3}><Text style={small()}>{say(`另有 ${done().kept.length - 3} 个未移动`, `${done().kept.length - 3} more were left alone`)}</Text></If>
          </View>
          <Act bare symbol="xmark" title={say("知道了", "Dismiss")} onPress={props.from.dismiss} />
        </View>
      )}
    </If>
  );
}

function Foot(props: { from: Finder }) {
  const files = computed(() => props.from.chosen());
  const size = () => sizeText(files().reduce((sum, one) => sum + one.frees, 0));
  const text = () => (!files().length ? say("选择要移到废纸篓的文件", "Select the files to move to the Trash") : files().some((one) => one.shared) ? say(`已选择 ${files().length} 个，至少可释放 ${size()}；部分文件共用空间，仅为估算`, `${files().length} selected, at least ${size()} to free. Some share space, so it’s an estimate`) : say(`已选择 ${files().length} 个，可释放 ${size()}`, `${files().length} selected, ${size()} to free`));
  return (
    <View style={{ height: 52, paddingLeft: 26, paddingRight: 16, gap: 10, flexDirection: "row", alignItems: "center", borderTopWidth: 1, borderColor: page().shore }}>
      <Text accessibilityLiveRegion="polite" style={{ flex: 1, fontSize: 13, numberOfLines: 1, ...digits, color: files().length ? page().text : page().sub }}>{text()}</Text>
      <If when={files().length}><Act disabled={props.from.moving()} title={say("取消全选", "Deselect all")} onPress={() => props.from.pick({})} /></If>
      <Act strong symbol="trash" disabled={!files().length || props.from.moving() || props.from.state() === "going"} title={say("移到废纸篓", "Move to Trash")} onPress={() => perform(() => tidy(props.from))} />
    </View>
  );
}

type Entry = { group: Group; file?: One };
function Twins() {
  const entries = computed(() => twins.groups().flatMap((group): Entry[] => [{ group }, ...group.files.map((file) => ({ group, file }))]));
  const total = () => sizeText(twins.groups().reduce((sum, group) => sum + spare(group), 0));
  const count = () => twins.groups().length;
  const head = () => (count() ? say(`${count()} 组重复文件，最多可释放 ${total()}`, `${count()} ${count() === 1 ? "set" : "sets"} of duplicates, up to ${total()} to free`) : twins.state() === "going" ? say("正在查找重复文件…", "Looking for duplicates…") : say("未找到重复文件", "No duplicates found"));
  return (
    <Frame
      from={twins} symbol="doc.on.doc" found={count() > 0} head={head()}
      title={say("查找重复文件", "Find duplicate files")}
      note={say("选择一个文件夹，查找内容完全相同的文件。小于 1 MB 的文件、应用和照片图库中的文件，以及尚未从云端下载的文件会跳过。", "Choose a folder to find files with exactly the same content. Files under 1 MB, anything inside apps and photo libraries, and files still in the cloud are skipped.")}
      none={say("大于 1 MB 的文件中没有内容相同的", "No two files over 1 MB have the same content")}
      tools={
        <If when={count()}>
          <View style={{ gap: 12, flexDirection: "row", alignItems: "center" }}>
            <Act symbol="checkmark.circle" disabled={twins.moving()} title={say("每组保留最早的一份", "Keep the oldest of each")} onPress={() => twins.pick(keepOldest(twins.groups()))} />
            <Text style={{ flex: 1, ...small(), numberOfLines: 1 }}>{say("仅选中文件，点击“移到废纸篓”后才会移动", "This only selects files. Nothing moves until you choose Move to Trash")}</Text>
          </View>
        </If>
      }
    >
      <List each={entries()} keyExtractor={(one) => `${one.group.id} ${one.file?.path ?? ""}`} estimatedItemSize={46} contentStyle={{ paddingHorizontal: 14, paddingBottom: 20 }} style={{ flex: 1 }}>
        {(entry) => <If when={entry().file} else={<GroupHead group={entry().group} />}>{(file) => <Copy group={entry().group} file={file()} />}</If>}
      </List>
    </Frame>
  );
}
function GroupHead(props: { group: Group }) {
  return (
    <View style={{ height: 44, paddingTop: 10, paddingHorizontal: 12, gap: 10, flexDirection: "row", alignItems: "center" }}>
      <Text role="header" style={{ flexShrink: 1, fontSize: 14, fontWeight: 700, numberOfLines: 1, color: page().text }}>{paths.nameOf(props.group.files[0]!.path)}</Text>
      <Text style={{ flex: 1, flexShrink: 0, ...small(), ...digits }}>{say(`${props.group.files.length} 份，每份 ${sizeText(props.group.size)}`, `${props.group.files.length} copies, ${sizeText(props.group.size)} each`)}</Text>
    </View>
  );
}
function Copy(props: { group: Group; file: One }) {
  const file = () => props.file;
  // 移走以后这一组变短了，画的时候按最新的算
  const group = () => twins.groups().find((one) => one.id === props.group.id) ?? props.group;
  const on = () => twins.picked()[file().path] === true;
  const able = () => canPick(group(), file(), twins.picked()) && !twins.moving();
  const alone = () => !on() && !file().tied && group().files.every((one) => one === file() || twins.picked()[one.path]);
  const note = () => (file().tied ? say("此文件在其他位置还有硬链接，移走不会释放空间", "Has a hard link elsewhere, so moving it frees nothing") : file().shared && file().frees < 1e6 ? say("与其他文件共用空间，单独移走不会释放空间", "Shares space with another file, so moving it alone frees nothing") : file().shared ? say(`与其他文件共用空间，单独移走仅释放 ${sizeText(file().frees)}`, `Shares space with another file. Moving it alone frees ${sizeText(file().frees)}`) : alone() ? say("保留此份", "This one stays") : "");
  return (
    <View onPress={able() ? () => twins.toggle(file().path, !on()) : undefined} hoverStyle={able() ? { backgroundColor: fade(page().text, 0.05) } : undefined} style={{ minHeight: 46, paddingHorizontal: 12, gap: 12, borderRadius: 12, flexDirection: "row", alignItems: "center" }}>
      <Check on={on()} disabled={!able()} label={labelOf(file())} onChange={(to) => twins.toggle(file().path, to)} />
      <View style={{ flex: 1, gap: 1 }}>
        <Text style={{ fontSize: 13, lineHeight: 18, numberOfLines: 1, color: page().text }}>{paths.nameOf(file().path)}</Text>
        <Text style={{ ...small(), numberOfLines: 1 }}>{tilde(paths.folderOf(file().path))}</Text>
      </View>
      <Text style={{ flexShrink: 0, maxWidth: 260, ...small(), numberOfLines: 1, color: alone() ? accent() : page().sub }}>{note()}</Text>
      <Text style={{ width: 128, ...small(), numberOfLines: 1, textAlign: "right", ...digits }}>{dateOf(file().changed)}</Text>
      <Act bare symbol="folder" title={say(`在访达中显示 ${file().path}`, `Show ${file().path} in Finder`)} onPress={() => perform(() => twins.reveal(file().path))} />
    </View>
  );
}

function Old() {
  const least = signal("100");
  const days = signal("182");
  const by = signal<By>("size");
  const rows = computed(() => wanted(large.large(), { least: Number(least()) * 1e6, days: Number(days()), by: by() }));
  const biggest = computed(() => Math.max(1, ...rows().map((one) => one.size)));
  const head = () => (rows().length ? say(`${rows().length} 个大文件，共 ${sizeText(rows().reduce((sum, one) => sum + one.size, 0))}`, `${rows().length} large ${rows().length === 1 ? "file" : "files"}, ${sizeText(rows().reduce((sum, one) => sum + one.size, 0))} in all`) : large.state() === "going" ? say("正在查找大文件…", "Looking for large files…") : say("没有符合的大文件", "No matching files"));
  return (
    <Frame
      from={large} symbol="clock.arrow.circlepath" found={rows().length > 0} head={head()}
      title={say("查找长期未用的大文件", "Find large files you no longer use")}
      note={say("选择一个文件夹，列出大于 100 MB 的文件及其上次打开或修改时间。应用和照片图库中的文件，以及尚未从云端下载的文件会跳过。", "Choose a folder to list files over 100 MB and when each was last opened or modified. Anything inside apps and photo libraries, and files still in the cloud, is skipped.")}
      none={large.large().length ? say(`没有符合条件的文件。不限时间时，大于 100 MB 的有 ${large.large().length} 个。`, `No matches. ${large.large().length} ${large.large().length === 1 ? "file is" : "files are"} over 100 MB at any age.`) : say("没有大于 100 MB 的文件", "No files over 100 MB")}
      tools={
        <View style={{ gap: 10, flexDirection: "row", flexWrap: "wrap", alignItems: "center" }}>
          <Segments label={say("未使用时间", "Untouched for")} value={days()} options={[["0", say("不限时间", "Any age")], ["182", say("半年", "6 months")], ["365", say("一年", "1 year")], ["730", say("两年", "2 years")]].map(([value, title]) => ({ value: value!, title: title! }))} onChange={days.set} />
          <Segments label={say("大小", "Size")} value={least()} options={["100", "500", "2000"].map((value) => ({ value, title: say(`${sizeText(Number(value) * 1e6)} 以上`, `${sizeText(Number(value) * 1e6)}+`) }))} onChange={least.set} />
          <View style={{ flex: 1 }} />
          <Segments label={say("排序方式", "Sort by")} value={by()} options={[{ value: "size" as By, title: say("最大优先", "Largest") }, { value: "idle" as By, title: say("最久优先", "Oldest") }]} onChange={by.set} />
        </View>
      }
    >
      <List each={rows()} keyExtractor={(one) => one.path} estimatedItemSize={50} contentStyle={{ paddingHorizontal: 14, paddingTop: 8, paddingBottom: 20 }} style={{ flex: 1 }}>
        {(one) => <Large file={one()} biggest={biggest()} />}
      </List>
    </Frame>
  );
}
function Large(props: { file: One; biggest: number }) {
  const file = () => props.file;
  const on = () => large.picked()[file().path] === true;
  const able = () => !file().tied && !large.moving();
  return (
    <View onPress={able() ? () => large.toggle(file().path, !on()) : undefined} hoverStyle={able() ? { backgroundColor: fade(page().text, 0.05) } : undefined} style={{ minHeight: 50, paddingHorizontal: 12, gap: 12, borderRadius: 12, flexDirection: "row", alignItems: "center" }}>
      <Check on={on()} disabled={!able()} label={labelOf(file())} onChange={(to) => large.toggle(file().path, to)} />
      <View style={{ flex: 1, gap: 1 }}>
        <Text style={{ fontSize: 13, lineHeight: 18, fontWeight: 500, numberOfLines: 1, color: page().text }}>{paths.nameOf(file().path)}</Text>
        <Text style={{ ...small(), numberOfLines: 1 }}>{file().tied ? say("此文件在其他位置还有硬链接，移走不会释放空间", "Has a hard link elsewhere, so moving it frees nothing") : tilde(paths.folderOf(file().path))}</Text>
      </View>
      <View style={{ width: 232, gap: 1 }}>
        <Text style={{ fontSize: 12, lineHeight: 17, numberOfLines: 1, ...digits, color: page().text }}>{lastText(file())}</Text>
        <Text style={{ ...small(), numberOfLines: 1 }}>{idleText(file())}</Text>
      </View>
      <View style={{ width: 56, height: 5, borderRadius: 3, overflow: "hidden", backgroundColor: fade(page().text, 0.09) }}><View style={{ height: 5, width: `${Math.max(3, (100 * file().size) / props.biggest)}%`, borderRadius: 3, backgroundColor: accent() }} /></View>
      <Text style={{ width: 64, fontSize: 12, textAlign: "right", ...digits, color: page().text }}>{sizeText(file().size)}</Text>
      <Act bare symbol="folder" title={say(`在访达中显示 ${file().path}`, `Show ${file().path} in Finder`)} onPress={() => perform(() => large.reveal(file().path))} />
    </View>
  );
}
