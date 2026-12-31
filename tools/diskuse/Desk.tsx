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
        <DeskBar clear title={say("占地方的文件", "Files taking up space")}>
          <Segments label={say("看哪一页", "Page")} value={at()} options={[{ value: "twins" as Page, title: say("重复的", "Duplicates") }, { value: "old" as Page, title: say("很久没动的", "Untouched") }]} onChange={at.set} />
        </DeskBar>
        <If when={at() === "old"} else={<Twins />}><Old /></If>
        <If when={over()}>
          <View style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0, gap: 14, alignItems: "center", justifyContent: "center", pointerEvents: "none", backgroundColor: fade(page().panel, 0.94) }}>
            <Symbol name="folder" size={44} color={accent()} />
            <Text style={{ fontSize: 20, fontWeight: 700, color: page().text }}>{say("松手，就在这个文件夹里找", "Drop to search this folder")}</Text>
          </View>
        </If>
      </View>
    </Desk>
  );
}

async function tidy(from: Finder): Promise<void> {
  const files = from.chosen();
  if (!files.length || from.moving() || from.state() === "going") return;
  const again = from === twins ? say("动手前会再比一遍，每组都留着一份。", "Each file is compared once more first, and one copy of each always stays. ") : say("动手前会再看一眼，变过的不动。", "Files that changed since the search are left alone. ");
  const { action } = await AlertDialog.show({
    title: say(`把 ${files.length} 个文件移到废纸篓？`, `Move ${files.length} ${files.length === 1 ? "file" : "files"} to the Trash?`),
    description: `${again}${say("清空废纸篓以后才真的腾出空间。", "Space is freed once you empty the Trash.")}${paths.windows ? "" : say("放在 iCloud 里的，别的设备上也会一起没有", " Anything in iCloud disappears from your other devices too")}`,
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
    count().cloud ? say(`${count().cloud} 个还在云上的`, `${count().cloud} still in the cloud`) : "",
    count().packages ? say(`${count().packages} 个应用和图库`, `${count().packages} apps and libraries`) : "",
    count().blocked ? say(`${count().blocked} 个没有权限读的`, `${count().blocked} that couldn’t be read`) : "",
  ].filter(Boolean).join(say("、", ", "));
  /** 一个都没找到就出了错。原因写在中间，上面不再说一遍。 */
  const failed = () => from().problem() !== "" && !props.found;
  const note = () => {
    if (failed()) return "";
    if (from().moving()) return count().all ? say("正在再核对一遍，对得上的才移走", "Checking once more before moving anything") : say("正在移到废纸篓", "Moving to the Trash");
    const seen = count().seen.toLocaleString();
    if (going()) return count().all ? say(`大小一样的正在比内容，比了 ${Math.floor((100 * count().read) / count().all)}%`, `Comparing files of the same size, ${Math.floor((100 * count().read) / count().all)}% done`) : say(`看了 ${seen} 个文件`, `${seen} files checked`);
    const start = from().problem() || (from().state() === "stopped" ? say(`停下了，看了 ${seen} 个文件`, `Stopped after ${seen} files`) : say(`看了 ${seen} 个文件`, `${seen} files checked`));
    return start + (skipped() ? say(`，跳过了 ${skipped()}`, `. Skipped ${skipped()}`) : "");
  };
  return (
    <If when={from().state() !== "none"} else={
      <Nothing symbol={props.symbol} title={props.title} note={props.note}>
        <If when={folder()}><Act strong symbol="magnifyingglass" title={say(`在“${name()}”里找`, `Search “${name()}”`)} onPress={() => from().start()} /></If>
        <Act strong={!folder()} symbol="folder" title={folder() ? say("换个文件夹", "Choose another folder") : say("选文件夹", "Choose a folder")} onPress={pick} />
      </Nothing>
    }>
      <View style={{ flex: 1 }}>
        <View style={{ paddingHorizontal: 26, paddingTop: 4, paddingBottom: 14, gap: 12 }}>
          <View style={{ gap: 10, flexDirection: "row", alignItems: "center" }}>
            <View style={{ flex: 1, gap: 3 }}>
              <Text role="header" style={{ fontSize: 22, lineHeight: 28, fontWeight: 700, numberOfLines: 1, ...digits, color: page().text }}>{failed() ? say("没找成", "Couldn’t search") : props.head}</Text>
              <Text accessibilityLiveRegion="polite" style={{ ...small(), numberOfLines: 1, ...digits }}>{note()}</Text>
            </View>
            <View style={{ maxWidth: 210 }}><Act symbol="folder" disabled={from().moving()} title={name()} onPress={pick} /></View>
            <If when={going() || from().moving()} else={<Act bare symbol="arrow.clockwise" title={say("再找一遍", "Search again")} onPress={() => from().start()} />}><Act symbol="stop.fill" title={say("停下", "Stop")} onPress={() => from().stop()} /></If>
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
            <If when={!going()} else={<Nothing symbol={props.symbol} title={say("正在找…", "Searching…")} note={say("找到一个列一个，随时能停。会让着你正在用的程序", "Results appear as they’re found, and you can stop any time. It stays out of the way of your other work")} />}>
              <If when={from().problem()} else={<Nothing symbol="checkmark.seal" title={props.none} />}>{(why) => <Nothing symbol="folder.badge.questionmark" title={say("换个地方试试", "Try somewhere else")} note={why()}><Act strong symbol="folder" title={say("换个文件夹", "Choose another folder")} onPress={pick} /></Nothing>}</If>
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
            <Text style={{ fontSize: 13, lineHeight: 18, fontWeight: 600, color: page().text }}>{done().moved ? say(`${done().moved} 个进了废纸篓，清空以后${done().rough ? "大约" : ""}腾出 ${sizeText(done().freed)}`, `${done().moved} moved to the Trash. Emptying it frees ${done().rough ? "about " : ""}${sizeText(done().freed)}`) : say("一个都没有移走", "Nothing was moved")}</Text>
            <Each of={done().kept.slice(0, 3)}>{(one) => <Text style={{ ...small(), numberOfLines: 1 }}>{say(`${paths.nameOf(one().path)}：${one().why}`, `${paths.nameOf(one().path)}: ${one().why}`)}</Text>}</Each>
            <If when={done().problem}>{(why) => <Text style={small()}>{say(`没做完：${why()}`, `Not finished: ${why()}`)}</Text>}</If>
            <If when={done().kept.length > 3}><Text style={small()}>{say(`还有 ${done().kept.length - 3} 个也没动`, `${done().kept.length - 3} more were left alone`)}</Text></If>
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
  const text = () => (!files().length ? say("勾上要移走的", "Tick what you want to move") : files().some((one) => one.shared) ? say(`勾了 ${files().length} 个，至少腾出 ${size()}，有的和别的文件共用空间，算不准`, `${files().length} ticked, at least ${size()}. Some share space, so it’s a rough figure`) : say(`勾了 ${files().length} 个，能腾出 ${size()}`, `${files().length} ticked, ${size()} to free`));
  return (
    <View style={{ height: 52, paddingLeft: 26, paddingRight: 16, gap: 10, flexDirection: "row", alignItems: "center", borderTopWidth: 1, borderColor: page().shore }}>
      <Text accessibilityLiveRegion="polite" style={{ flex: 1, fontSize: 13, numberOfLines: 1, ...digits, color: files().length ? page().text : page().sub }}>{text()}</Text>
      <If when={files().length}><Act disabled={props.from.moving()} title={say("都不勾", "Untick all")} onPress={() => props.from.pick({})} /></If>
      <Act strong symbol="trash" disabled={!files().length || props.from.moving() || props.from.state() === "going"} title={say("移到废纸篓", "Move to Trash")} onPress={() => perform(() => tidy(props.from))} />
    </View>
  );
}

type Entry = { group: Group; file?: One };
function Twins() {
  const entries = computed(() => twins.groups().flatMap((group): Entry[] => [{ group }, ...group.files.map((file) => ({ group, file }))]));
  const total = () => sizeText(twins.groups().reduce((sum, group) => sum + spare(group), 0));
  const count = () => twins.groups().length;
  const head = () => (count() ? say(`${count()} 组一模一样的，最多能腾出 ${total()}`, `${count()} ${count() === 1 ? "set" : "sets"} of duplicates, up to ${total()} to free`) : twins.state() === "going" ? say("正在找重复的…", "Looking for duplicates…") : say("没有找到重复的", "No duplicates found"));
  return (
    <Frame
      from={twins} symbol="doc.on.doc" found={count() > 0} head={head()}
      title={say("哪些文件存了不止一份？", "Which files do you have more than once?")}
      note={say("选一个文件夹，找出里面内容一模一样的文件。1 MB 以下的不看；应用和照片图库里面的、还在云上没下载的都跳过", "Choose a folder to find files with exactly the same content. Files under 1 MB, anything inside apps and photo libraries, and files still in the cloud are skipped")}
      none={say("1 MB 以上的，没有内容一样的", "No two files over 1 MB have the same content")}
      tools={
        <If when={count()}>
          <View style={{ gap: 12, flexDirection: "row", alignItems: "center" }}>
            <Act symbol="checkmark.circle" disabled={twins.moving()} title={say("每组只留最早的", "Keep the oldest of each")} onPress={() => twins.pick(keepOldest(twins.groups()))} />
            <Text style={{ flex: 1, ...small(), numberOfLines: 1 }}>{say("只是替你勾上，点了移到废纸篓才动", "This only ticks them. Nothing moves until you say so")}</Text>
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
  const note = () => (file().tied ? say("在别处还有一个名字，移走不腾空间", "Has another name elsewhere, so moving it frees nothing") : file().shared && file().frees < 1e6 ? say("和别的文件共用空间，单独移走腾不出来", "Shares space with another file, so moving it alone frees nothing") : file().shared ? say(`和别的文件共用空间，单独移走只腾出 ${sizeText(file().frees)}`, `Shares space with another file. Moving it alone frees ${sizeText(file().frees)}`) : alone() ? say("留着这一份", "This one stays") : "");
  return (
    <View onPress={able() ? () => twins.toggle(file().path, !on()) : undefined} hoverStyle={able() ? { backgroundColor: fade(page().text, 0.05) } : undefined} style={{ minHeight: 46, paddingHorizontal: 12, gap: 12, borderRadius: 12, flexDirection: "row", alignItems: "center" }}>
      <Check on={on()} disabled={!able()} label={labelOf(file())} onChange={(to) => twins.toggle(file().path, to)} />
      <View style={{ flex: 1, gap: 1 }}>
        <Text style={{ fontSize: 13, lineHeight: 18, numberOfLines: 1, color: page().text }}>{paths.nameOf(file().path)}</Text>
        <Text style={{ ...small(), numberOfLines: 1 }}>{tilde(paths.folderOf(file().path))}</Text>
      </View>
      <Text style={{ flexShrink: 0, maxWidth: 260, ...small(), numberOfLines: 1, color: alone() ? accent() : page().sub }}>{note()}</Text>
      <Text style={{ width: 128, ...small(), numberOfLines: 1, textAlign: "right", ...digits }}>{dateOf(file().changed)}</Text>
      <Act bare symbol="folder" title={say(`在访达里显示 ${file().path}`, `Show ${file().path} in Finder`)} onPress={() => perform(() => twins.reveal(file().path))} />
    </View>
  );
}

function Old() {
  const least = signal("100");
  const days = signal("182");
  const by = signal<By>("size");
  const rows = computed(() => wanted(large.large(), { least: Number(least()) * 1e6, days: Number(days()), by: by() }));
  const biggest = computed(() => Math.max(1, ...rows().map((one) => one.size)));
  const head = () => (rows().length ? say(`${rows().length} 个大文件，一共 ${sizeText(rows().reduce((sum, one) => sum + one.size, 0))}`, `${rows().length} large ${rows().length === 1 ? "file" : "files"}, ${sizeText(rows().reduce((sum, one) => sum + one.size, 0))} in all`) : large.state() === "going" ? say("正在找大文件…", "Looking for large files…") : say("没有符合的大文件", "No matching files"));
  return (
    <Frame
      from={large} symbol="clock.arrow.circlepath" found={rows().length > 0} head={head()}
      title={say("哪些大文件早就不用了？", "Which large files have you forgotten?")}
      note={say("选一个文件夹，列出里面 100 MB 以上的文件，写清上次打开或修改是什么时候。应用和照片图库里面的、还在云上没下载的都跳过", "Choose a folder to list files over 100 MB and when each was last opened or modified. Anything inside apps and photo libraries, and files still in the cloud, is skipped")}
      none={large.large().length ? say(`这样筛没有。不限时间、100 MB 以上的有 ${large.large().length} 个`, `None match. There are ${large.large().length} over 100 MB of any age`) : say("没有 100 MB 以上的文件", "No files over 100 MB")}
      tools={
        <View style={{ gap: 10, flexDirection: "row", flexWrap: "wrap", alignItems: "center" }}>
          <Segments label={say("多久没动", "Untouched for")} value={days()} options={[["0", say("不限时间", "Any age")], ["182", say("半年", "6 months")], ["365", say("一年", "1 year")], ["730", say("两年", "2 years")]].map(([value, title]) => ({ value: value!, title: title! }))} onChange={days.set} />
          <Segments label={say("多大", "Size")} value={least()} options={["100", "500", "2000"].map((value) => ({ value, title: say(`${sizeText(Number(value) * 1e6)} 以上`, `${sizeText(Number(value) * 1e6)}+`) }))} onChange={least.set} />
          <View style={{ flex: 1 }} />
          <Segments label={say("怎么排", "Sort")} value={by()} options={[{ value: "size" as By, title: say("最大的在前", "Largest") }, { value: "idle" as By, title: say("最久的在前", "Oldest") }]} onChange={by.set} />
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
        <Text style={{ ...small(), numberOfLines: 1 }}>{file().tied ? say("在别处还有一个名字，移走不腾空间", "Has another name elsewhere, so moving it frees nothing") : tilde(paths.folderOf(file().path))}</Text>
      </View>
      <View style={{ width: 232, gap: 1 }}>
        <Text style={{ fontSize: 12, lineHeight: 17, numberOfLines: 1, ...digits, color: page().text }}>{lastText(file())}</Text>
        <Text style={{ ...small(), numberOfLines: 1 }}>{idleText(file())}</Text>
      </View>
      <View style={{ width: 56, height: 5, borderRadius: 3, overflow: "hidden", backgroundColor: fade(page().text, 0.09) }}><View style={{ height: 5, width: `${Math.max(3, (100 * file().size) / props.biggest)}%`, borderRadius: 3, backgroundColor: accent() }} /></View>
      <Text style={{ width: 64, fontSize: 12, textAlign: "right", ...digits, color: page().text }}>{sizeText(file().size)}</Text>
      <Act bare symbol="folder" title={say(`在访达里显示 ${file().path}`, `Show ${file().path} in Finder`)} onPress={() => perform(() => large.reveal(file().path))} />
    </View>
  );
}
