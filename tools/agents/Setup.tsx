// 连接 Claude Code 和 Codex：在它们的设置里加、更新、去掉我们那几行，都由用户点。
import { Button, colors, program, say, setChrome, toast } from "atlas-sdk";
import { resource, Scroll, signal, Text, View } from "nsh";
import { change, has, stale, type Who } from "./hooks";

export const nameOf = (who: Who) => (who === "claude" ? "Claude Code" : "Codex");
export interface File {
  text: string;
  /** 这个软件的文件夹在不在，不在就是没装。 */
  home: boolean;
  hook: string;
  /** 装的是哪一版，看不出来是空的。 */
  version: string;
}
function note(who: Who, file: File | undefined, error: Error | undefined, on: boolean, old: boolean): string {
  if (error) return String(error.message);
  if (!file) return "";
  if (!file.home) return say("这台电脑上没装", "Not installed on this Mac");
  if (old) return who === "codex" ? say("要更新一下：按 Esc 停下现在也能认出来。更新以后 Codex 会再问一次信不信任，选信任", "Needs an update: it can now tell when you press Esc. Codex will ask you to trust it again. Choose to trust it") : say("要更新一下：出错、命令失败、按 Esc 停下，现在也能认出来", "Needs an update: it can now tell when a turn fails, a command fails or you press Esc");
  if (on && who === "codex") return say("已连上。第一次运行时 Codex 会问你信不信任，选信任", "Connected. Codex asks whether to trust it the first time. Choose to trust it");
  if (who === "claude" && !file.version) return on ? say("已连上。没看出是哪一版，出错和按 Esc 停下可能认不出来", "Connected. Its version couldn’t be found, so errors and Esc may not show up") : say("还没连。没看出是哪一版，只会加每一版都认得的几行", "Not connected. Its version couldn’t be found, so only lines every version understands will be added");
  return on ? say("已连上", "Connected") : say("还没连", "Not connected");
}
export function Setup() {
  const round = signal(0);
  const load = (who: Who) => resource(async () => (round(), program.json<File>("agents", ["read", who])));
  const files = { claude: load("claude"), codex: load("codex") };
  setChrome({ search: false, title: say("连接 AI 会话", "Connect AI sessions") });
  const flip = async (who: Who, on: boolean, again = false) => {
    const file = files[who]()!;
    let next: string;
    try { next = change(file.text, who, file.hook, on, file.version); } catch { throw new Error(say("它的设置文件看不懂，没敢动", "Its settings file couldn’t be read, so it was left alone")); }
    await program.json("agents", ["write", who], { input: JSON.stringify({ was: file.text, now: next }) });
    round.update((n) => n + 1);
    toast(again ? say("更新好了，新开的会话会用上", "Updated. New sessions will use it") : on ? say("连上了，新开的会话会出现", "Connected. New sessions will show up") : say("去掉了，设置和原来一样", "Removed. Your settings are as they were"));
  };
  return (
    <Scroll style={{ flex: 1 }}>
      <View style={{ padding: 20, gap: 20 }}>
        <Text style={{ fontSize: 13, lineHeight: 20, color: colors().sub }}>{say("会在它的设置里加几行，让它开始、等你、做完时告诉 Atlas。只记会话编号、文件夹、状态和在哪个终端，不看你们说了什么，也不替你批准。加之前会备份。", "This adds a few lines to its settings so it tells Atlas when it starts, waits or finishes. Only the session number, folder, state and which terminal it’s in are kept. It never reads your conversation or approves anything for you. A backup is made first.")}</Text>
        <Each of={["claude", "codex"] as Who[]}>
          {(who) => {
            const file = () => files[who()]();
            const on = () => !!file() && has(file()!.text, file()!.hook);
            const old = () => on() && stale(file()!.text, who(), file()!.hook, file()!.version);
            return (
              <View style={{ gap: 6 }}>
                <Text style={{ fontSize: 15, fontWeight: 600, color: colors().text }}>{nameOf(who())}</Text>
                <Text style={{ fontSize: 13, lineHeight: 19, color: colors().sub }}>{note(who(), file(), files[who()].error() as Error | undefined, on(), old())}</Text>
                <If when={file()?.home}>
                  <View style={{ flexDirection: "row", gap: 8 }}>
                    <If when={old()}><Button title={say("更新", "Update")} onPress={() => void flip(who(), true, true).catch((error: Error) => toast(error.message, true))} /></If>
                    <Button title={on() ? say("去掉", "Disconnect") : say("连接", "Connect")} onPress={() => void flip(who(), !on()).catch((error: Error) => toast(error.message, true))} />
                  </View>
                </If>
              </View>
            );
          }}
        </Each>
      </View>
    </Scroll>
  );
}
