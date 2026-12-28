import { colors, copyText, Field, files, Form, Button, perform, say, setChrome, TextField, tool, working } from "atlas-sdk";
import { effect, signal, Text, View } from "nsh";
import { nameOf, pathOf, run } from "../shared/files";
import { expected, hashes, NAMES } from "./md5";

function Hash(props: { text?: string; files?: string[] }) {
  const text = signal(props.text ?? "");
  /** 在算哪个文件；空的就是算上面的文字。 */
  const file = signal("");
  const wanted = signal("");
  const rows = signal<{ name: string; value: string }[]>([]);
  let round = 0;
  const read = (path: string) =>
    perform(async () => {
      const mine = ++round;
      file.set(path);
      rows.set([]);
      const job = run("hash", { files: [path] }, { step: () => {} });
      const [made] = await working(say(`正在算 ${nameOf(path)}`, `Hashing ${nameOf(path)}`), job.done, job.stop);
      if (mine !== round) return;
      if (made!.failed) throw new Error(made!.failed);
      rows.set(made!.note!.split(" ").map((value, i) => ({ name: NAMES[i]!, value })));
    });
  if (props.files?.[0]) void read(props.files[0]);
  effect(() => {
    if (file()) return;
    const mine = ++round;
    void hashes(new TextEncoder().encode(text())).then((all) => mine === round && rows.set(all));
  });
  const match = () => rows().find((row) => row.value === expected(wanted()));
  const says = () => {
    if (!wanted().trim()) return "";
    if (!expected(wanted())) return say("期望值里没有找到哈希", "No hash found in the expected value");
    return match() ? say(`一致，是 ${match()!.name}`, `It matches. This is ${match()!.name}`) : say("不一致", "It doesn’t match");
  };
  effect(() => setChrome({ search: false, title: say("计算哈希", "Compute a hash"), status: says() || nameOf(file()) || say(`${new TextEncoder().encode(text()).length} 字节`, `${new TextEncoder().encode(text()).length} bytes`), unsaved: text() !== "" }));
  return (
    <View style={{ flex: 1 }} onFileDrop={({ uris }) => { if (uris[0]) void read(pathOf(uris[0])); }}>
    <Form>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        <Button title={say("选文件", "Choose file")} onPress={() => void files.pick().then(([path]) => { if (path) void read(path); })} />
        <Text style={{ flex: 1, numberOfLines: 1, fontSize: 13, color: colors().sub }}>{file() ? nameOf(file()) : say("也可以把文件拖进来", "You can also drop a file here")}</Text>
        <If when={file()}><Button title={say("改回算文字", "Back to text")} onPress={() => file.set("")} /></If>
      </View>
      <TextField testID="text" label={say("文字", "Text")} value={text()} onChange={(v) => text.set(v)} lines={4} autoFocus />
      <TextField testID="wanted" label={say("期望值，粘贴进来直接对比", "Expected value to compare with")} value={wanted()} onChange={(v) => wanted.set(v)} />
      <If when={says()}><Text testID="says" accessibilityLiveRegion="polite" style={{ fontSize: 17, fontWeight: 600, color: colors().text }}>{says()}</Text></If>
      <Each of={[...NAMES]}>
        {(name) => (
          <Field label={name()}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
              <Text style={{ flex: 1, fontSize: 12, lineHeight: 18, fontFamily: "Menlo", color: colors().text }}>{rows().find((r) => r.name === name())?.value ?? ""}</Text>
              <Button title={say("复制", "Copy")} onPress={() => void copyText(rows().find((r) => r.name === name())!.value)} />
            </View>
          </Field>
        )}
      </Each>
    </Form>
    </View>
  );
}

tool({ text: { view: (input) => <Hash text={input.text} files={input.files} /> } });
