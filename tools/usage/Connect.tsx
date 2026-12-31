// 从 Claude Code 的状态行读额度：先给看会改哪几行，用户点了才写，随时能还原。
import { AtlasError, Button, colors, fade, files, say, setChrome, toast } from "atlas-sdk";
import { platform, resource, Scroll, signal, Text, View } from "nsh";
import { saved } from "../shared/saved";
import { blocked, type Change, connect, disconnect, FOLDER, LIMITS_AT, limitsIn, lineOf, type Now, SCRIPT, SCRIPT_AT, SETTINGS, type Settings } from "./line";

export const canRead = platform.os === "macos";
/** 状态行连着没有。连上以后要等它下一次回答才有数。 */
export const linked = saved<boolean>("linked", false);

const look = () => files.json<{ statusLine: unknown; disableAllHooks: unknown }>(SETTINGS, ["statusLine", "disableAllHooks"]);
const isGone = (error: unknown) => error instanceof AtlasError && error.code === "gone";
/** 连着的时候才读。脚本更新了，顺便换成新的：这是我们自己的文件，不是用户的设置。 */
export async function claudeLimits(): Promise<ReturnType<typeof limitsIn>> {
  if (!canRead) return [];
  await linked.ready;
  if (!linked()) return [];
  if ((await files.read(SCRIPT_AT).catch(() => "")) !== SCRIPT) await place();
  return limitsIn(await files.read(LIMITS_AT).catch((error: unknown) => { if (isGone(error)) return ""; throw error; }));
}
async function place(): Promise<void> {
  await files.makeDir(FOLDER);
  await files.write(SCRIPT_AT, SCRIPT);
}
async function change(to: Change, sha256: string | null, on: boolean): Promise<void> {
  // 先有脚本再改设置；去掉时反过来，状态行不会指着没有的文件
  if (on) await place();
  await files.setJson(SETTINGS, to.at, to.value, sha256);
  await linked.set(on);
  if (!on) await files.trash([FOLDER]);
}
/** 停用、删除以前还原。 */
export async function restore(): Promise<void> {
  if (!canRead) return;
  await linked.ready;
  if (!linked()) return;
  const { values, sha256 } = await look();
  const back = disconnect(values);
  if (back) await change(back, sha256, false);
}

interface File {
  /** Claude Code 的文件夹在不在，不在就是没装。 */
  home: boolean;
  settings: Settings;
  sha256: string | null;
  now: Now | "broken";
  change: Change | null;
  minus: string[];
  plus: string[];
  /** 备份会放在哪。 */
  backup?: string;
}
async function read(): Promise<File> {
  const none = { home: true, settings: {}, sha256: null, change: null, minus: [], plus: [] };
  try {
    const { values, sha256 } = await look();
    const now = lineOf(values);
    await linked.ready;
    if (now === "ours" && !linked()) await linked.set(true);
    const to = now === "ours" ? disconnect(values) : connect(values);
    return { home: true, settings: values, sha256, now, change: to, ...(to ? await files.setJson(SETTINGS, to.at, to.value, sha256, { preview: true }) : { minus: [], plus: [] }) };
  } catch (error) {
    if (isGone(error)) return { ...none, home: false, now: "none" };
    if (error instanceof AtlasError && error.detail === "notJson") return { ...none, now: "broken" };
    throw error;
  }
}

function Lines(props: { minus: string[]; plus: string[] }) {
  const rows = () => [...props.minus.map((text) => ({ text, sign: "−", color: "#E5484D", label: say("去掉", "Remove") })), ...props.plus.map((text) => ({ text, sign: "+", color: "#30A46C", label: say("加上", "Add") }))];
  return (
    <View style={{ borderRadius: 10, overflow: "hidden", backgroundColor: fade(colors().text, 0.05), paddingVertical: 6 }}>
      <Each of={rows()}>
        {(row) => (
          <View accessibilityLabel={`${row().label} ${row().text.trim()}`} style={{ flexDirection: "row", gap: 8, paddingHorizontal: 12, paddingVertical: 2, backgroundColor: fade(row().color, 0.13) }}>
            <Text style={{ width: 10, fontFamily: "Menlo", fontSize: 12, lineHeight: 18, color: colors().text }}>{row().sign}</Text>
            <Text style={{ flex: 1, fontFamily: "Menlo", fontSize: 12, lineHeight: 18, color: colors().text, userSelect: "text" }}>{row().text}</Text>
          </View>
        )}
      </Each>
    </View>
  );
}

export function Connect(props: { /** 已经读到过数了。 */ known: () => boolean; changed: () => unknown }) {
  const round = signal(0);
  const file = resource(() => ({ n: round() }), read);
  setChrome({ search: false, title: say("从 Claude Code 读额度", "Read limits from Claude Code") });
  const go = async (on: boolean) => {
    try {
      await change(file()!.change!, file()!.sha256, on);
      toast(on ? say("好了。在 Claude Code 里说一句话，额度就会出现", "Done. Send one message in Claude Code and your limits will appear") : say("还原了，状态行和原来一样", "Restored. Your status line is as it was"));
      props.changed();
    } catch (error) { toast((error as Error).message, true); }
    round.update((n) => n + 1);
  };
  const small = { fontSize: 13, lineHeight: 20, color: colors().sub } as const;
  return (
    <Scroll style={{ flex: 1 }}>
      <View style={{ padding: 20, gap: 14 }}>
        <Text style={small}>{say("Claude Code 会把 5 小时和 7 天各用了多少交给它的状态行，这里从那里读。只记这两个数和几点重置，不读登录信息，不多发请求。Pro、Max 这类订阅才有。", "Claude Code tells its status line how much of your 5-hour and 7-day limits is used, and that’s where this reads them. Only those numbers and their reset times are kept. It doesn’t touch your sign-in or send extra requests. You need a Pro, Max or similar plan.")}</Text>
        <If when={file()} else={<Text style={small}>{file.error() ? String((file.error() as Error).message) : ""}</Text>}>
          <If when={file()!.home} else={<Text style={small}>{say("这台电脑上没装 Claude Code", "Claude Code isn’t installed on this Mac")}</Text>}>
            <View style={{ gap: 14 }}>
              <Text style={{ fontSize: 15, lineHeight: 21, fontWeight: 600, color: colors().text }}>{({
                none: say("你还没有状态行，会加上这几行", "You have no status line yet. These lines will be added"),
                theirs: say("你已经有状态行，会接着显示，只改这一行", "You already have a status line. It keeps showing, and only this line changes"),
                ours: props.known() ? say("正在读", "Reading your limits") : say("连上了，等 Claude Code 下一次回答", "Connected. Waiting for Claude Code’s next answer"),
                odd: say("你的状态行写法特别，没敢动", "Your status line is set up in an unusual way, so it was left alone"),
                broken: say("它的设置文件看不懂，没敢动", "Its settings file couldn’t be read, so it was left alone"),
              })[file()!.now]}</Text>
              <If when={blocked(file()!.settings)}><Text style={small}>{say("你在 Claude Code 里关掉了全部钩子，状态行也跟着不会跑，所以读不到。", "You’ve turned off all hooks in Claude Code. That stops the status line too, so limits can’t be read.")}</Text></If>
              <If when={file()!.change}>
                <View style={{ gap: 12 }}>
                  <If when={file()!.now === "ours"}><Text style={small}>{say("不想用了就还原，会改回这样：", "To stop, restore it. This is what changes back:")}</Text></If>
                  <Lines minus={file()!.minus} plus={file()!.plus} />
                  <Text style={small}>{file()!.now === "ours" ? say("在 ~/.claude/settings.json 里，别的都不动。", "In ~/.claude/settings.json. Nothing else is touched.") : `${say("在 ~/.claude/settings.json 里，别的都不动。改之前会先备份一份，随时能在这里还原，停用这个工具时也会还原。", "In ~/.claude/settings.json. Nothing else is touched. A backup is made first. You can restore it here any time, and turning this tool off restores it too.")}${file()!.now === "none" ? say("加上以后，Claude Code 底部会少几句快捷键提示。", " Claude Code will show fewer shortcut hints at the bottom.") : ""}`}</Text>
                  <Button primary={file()!.now !== "ours"} title={file()!.now === "ours" ? say("还原", "Restore") : say("就这样改", "Make this change")} onPress={() => void go(file()!.now !== "ours")} />
                  <If when={file()!.now !== "ours" && file()!.backup}><Text style={{ fontSize: 12, lineHeight: 17, color: colors().sub, userSelect: "text" }}>{say(`备份放在 ${file()!.backup}`, `The backup goes to ${file()!.backup}`)}</Text></If>
                </View>
              </If>
            </View>
          </If>
        </If>
      </View>
    </Scroll>
  );
}
