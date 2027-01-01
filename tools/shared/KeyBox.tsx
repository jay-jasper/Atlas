// 录一条命令的快捷键。窗口管理、剪贴板都用。
import { accent, commands, page, say, toast } from "atlas-sdk";
import { signal, Text, untracked } from "nsh";
import { ShortcutInput } from "nsh/base";

export interface KeyBoxProps {
  /** 哪条命令。 */
  id: string;
  /** 念给读屏软件。 */
  label: string;
  /** 怎么换。不写就直接换；命令还没建的，在这里先建。没换成返回 `false`。 */
  save?: (keys: string) => Promise<boolean>;
}
export function KeyBox(props: KeyBoxProps) {
  const id = untracked(() => props.id);
  const keys = signal("");
  const problem = signal<string | null>(null);
  const focused = signal(false);
  const load = () => commands.hotkeys().then((all) => {
    const mine = all.find((one) => one.id === id);
    keys.set(mine?.keys ?? "");
    problem.set(mine?.problem ?? null);
  }, (error: unknown) => console.warn(String(error)));
  void load();
  const record = async (next: string) => {
    if (!(await (props.save ? props.save(next) : commands.setHotkey(id, next)).catch(() => false))) toast(say("无法使用此快捷键，需要包含 ⌘、⌥ 或 ⌃", "That shortcut can’t be used. Include ⌘, ⌥ or ⌃"), true);
    setTimeout(() => void load(), 250); // 登记要一点时间
  };
  return (
    <>
      <ShortcutInput
        accessibilityLabel={props.label}
        placeholder={say("录制快捷键", "Record")}
        value={keys()}
        onChange={({ value }) => void record(value)}
        onFocus={() => focused.set(true)}
        onBlur={() => focused.set(false)}
        class="text-sm"
        style={{ ...{ color: keys() ? page().text : page().sub }, height: 28, paddingHorizontal: 10, borderRadius: 7, justifyContent: "center", backgroundColor: page().selected, boxShadow: focused() ? `0 0 0 2px ${accent()}` : "none" }}
      />
      <If when={problem()}>{(why) => <Text style={{ fontSize: 11, numberOfLines: 1, color: page().sub }}>{why()}</Text>}</If>
    </>
  );
}
