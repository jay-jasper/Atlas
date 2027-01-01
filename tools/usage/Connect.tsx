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
  const rows = () => [...props.minus.map((text) => ({ text, sign: "−", color: "#E5484D", label: say("移除", "Remove") })), ...props.plus.map((text) => ({ text, sign: "+", color: "#30A46C", label: say("添加", "Add") }))];
  return (
    <View style={{ borderRadius: 10, overflow: "hidden", backgroundColor: fade(colors().text, 0.05), paddingVertical: 6 }}>
      <Each of={rows()}>
        {(row) => (
          <View accessibilityLabel={`${row().label} ${row().text.trim()}`} style={{ flexDirection: "row", gap: 8, paddingHorizontal: 12, paddingVertical: 2, backgroundColor: fade(row().color, 0.13) }}>
            <Text style={{ width: 10, fontFamily: "Menlo, ui-monospace", fontSize: 12, lineHeight: 18, color: colors().text }}>{row().sign}</Text>
            <Text style={{ flex: 1, fontFamily: "Menlo, ui-monospace", fontSize: 12, lineHeight: 18, color: colors().text, userSelect: "text" }}>{row().text}</Text>
          </View>
        )}
      </Each>
    </View>
  );
}

export function Connect(props: { /** 已经读到过数了。 */ known: () => boolean; changed: () => unknown }) {
  const round = signal(0);
  const file = resource(() => ({ n: round() }), read);
  setChrome({ search: false, title: say("从 Claude Code 读取额度", "Read limits from Claude Code") });
  const go = async (on: boolean) => {
    try {
      await change(file()!.change!, file()!.sha256, on);
      toast(on ? say("已连接。在 Claude Code 中发送一条消息后，额度就会显示", "Connected. Send a message in Claude Code and your limits will appear") : say("状态行已还原", "Your status line has been restored"));
      props.changed();
    } catch (error) { toast((error as Error).message, true); }
    round.update((n) => n + 1);
  };
  const small = { fontSize: 13, lineHeight: 20, color: colors().sub } as const;
  return (
    <Scroll style={{ flex: 1 }}>
      <View style={{ padding: 20, gap: 14 }}>
        <Text style={small}>{say("Claude Code 会向状态行提供 5 小时和 7 天额度的使用情况，此工具从中读取。仅记录这两个数值和重置时间，不读取登录信息，也不发送额外请求。仅适用于 Pro、Max 等订阅。", "Claude Code tells its status line how much of your 5-hour and 7-day limits is used, and this tool reads it there. Only those numbers and their reset times are kept. Your sign-in is never read and no extra requests are sent. You need a Pro, Max or similar plan.")}</Text>
        <If when={file()} else={<Text style={small}>{file.error() ? String((file.error() as Error).message) : ""}</Text>}>
          <If when={file()!.home} else={<Text style={small}>{say("这台 Mac 上未安装 Claude Code", "Claude Code isn’t installed on this Mac")}</Text>}>
            <View style={{ gap: 14 }}>
              <Text style={{ fontSize: 15, lineHeight: 21, fontWeight: 600, color: colors().text }}>{({
                none: say("你尚未设置状态行，将添加以下内容", "You don’t have a status line yet. These lines will be added"),
                theirs: say("你已有的状态行会继续显示，仅更改这一行", "Your current status line keeps showing. Only this line changes"),
                ours: props.known() ? say("已连接，正在读取额度", "Connected and reading your limits") : say("已连接，正在等待 Claude Code 下次回答", "Connected. Waiting for Claude Code’s next answer"),
                odd: say("无法识别你的状态行设置，因此未作更改", "Your status line is set up in an unusual way, so nothing was changed"),
                broken: say("无法读取 Claude Code 的设置文件，因此未作更改", "Claude Code’s settings file couldn’t be read, so nothing was changed"),
              })[file()!.now]}</Text>
              <If when={blocked(file()!.settings)}><Text style={small}>{say("你在 Claude Code 中关闭了所有钩子，状态行也会随之停用，因此无法读取额度。", "You’ve turned off all hooks in Claude Code. That stops the status line too, so your limits can’t be read.")}</Text></If>
              <If when={file()!.change}>
                <View style={{ gap: 12 }}>
                  <If when={file()!.now === "ours"}><Text style={small}>{say("如果不再需要，可以还原。将进行以下更改：", "If you no longer need this, you can restore your status line. This is what will change:")}</Text></If>
                  <Lines minus={file()!.minus} plus={file()!.plus} />
                  <Text style={small}>{file()!.now === "ours" ? say("仅更改 ~/.claude/settings.json 中的以上内容。", "Only these lines in ~/.claude/settings.json will change.") : `${say("仅更改 ~/.claude/settings.json 中的以上内容，更改前会先备份。你可以随时在这里还原，关闭此工具时也会自动还原。", "Only these lines in ~/.claude/settings.json will change, and a backup is made first. You can restore it here at any time, and turning this tool off restores it too.")}${file()!.now === "none" ? say("添加后，Claude Code 底部的快捷键提示会减少。", " Claude Code will show fewer shortcut hints at the bottom.") : ""}`}</Text>
                  <Button primary={file()!.now !== "ours"} title={file()!.now === "ours" ? say("还原", "Restore") : say("应用更改", "Apply changes")} onPress={() => void go(file()!.now !== "ours")} />
                  <If when={file()!.now !== "ours" && file()!.backup}><Text style={{ fontSize: 12, lineHeight: 17, color: colors().sub, userSelect: "text" }}>{say(`备份位置：${file()!.backup}`, `Backup location: ${file()!.backup}`)}</Text></If>
                </View>
              </If>
            </View>
          </If>
        </If>
      </View>
    </Scroll>
  );
}
