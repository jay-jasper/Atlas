import { Button, Choices, colors, files as dialogs, Field, program, type Running, say, setChrome, toast, Toggle, tool } from "atlas-sdk";
import { cleanup, effect, Image, Scroll, signal, Text, View } from "nsh";
import { type Made, nameOf, reveal, run } from "../shared/files";
import { PLAIN, type Style, StyleOptions } from "../shared/style";
import { clock, Timeline } from "../shared/Timeline";

interface Zoom {
  from: number;
  to: number;
  x: number;
  y: number;
  scale: number;
}
interface Edit {
  from: number;
  to: number;
  zooms: Zoom[];
  style: Style;
  /** 光标放大几倍，0.06 秒的平滑。 */
  cursor: number;
  smooth: number;
  ripple: boolean;
  keys: boolean;
}
interface Info {
  seconds: number;
  size: [number, number];
  clicks: number;
  keys: number;
  cursor: boolean;
  zooms: Zoom[];
  chapters: { at: number; title: string }[];
  edit: Partial<Edit>;
}
function Editor(props: { file: string }) {
  const info = signal<Info | null>(null);
  const edit = signal<Edit | null>(null);
  const at = signal(0);
  const image = signal("");
  const problem = signal("");
  const busy = signal<number | null>(null);
  const made = signal<Made | null>(null);
  let helper: Running | undefined;
  let stop: (() => void) | undefined;
  let sent: Edit | null = null;

  const draw = () => {
    const now = edit();
    if (!helper || !now) return;
    // 只挪了时间，就不用重新打开录像
    void helper.send({ file: props.file, at: at(), edit: now, same: sent === now });
    sent = now;
  };
  void (async () => {
    try {
      const found = await program.json<Info>("recedit", ["open", props.file], { seconds: 60 });
      helper = await program.start<{ image?: string; problem?: string }>("recedit", ["preview"], {
        message: (m) => (m.problem ? problem.set(m.problem) : (problem.set(""), image.set(m.image!))),
        end({ err }) { helper = undefined; if (err.trim()) problem.set(err.trim()); },
      });
      info.set(found);
      edit.set({ from: 0, to: found.seconds, zooms: found.zooms, style: { ...PLAIN, balance: false }, cursor: 1.4, smooth: 0.06, ripple: true, keys: false, ...found.edit });
    } catch (error) {
      problem.set((error as Error).message);
    }
  })();
  let saving: ReturnType<typeof setTimeout> | undefined;
  effect(() => {
    edit();
    at();
    draw();
  });
  const store = () => edit() && program.json("recedit", ["save", props.file], { input: JSON.stringify(edit()) });
  const change = (next: Partial<Edit>) => {
    edit.set({ ...edit()!, ...next });
    made.set(null);
    clearTimeout(saving);
    saving = setTimeout(() => void store(), 600);
  };
  cleanup(() => {
    clearTimeout(saving);
    void store();
    void helper?.stop();
    stop?.();
  });
  const go = async () => {
    if (busy() !== null || !edit()) return;
    busy.set(0);
    const job = run("recedit", { files: [props.file], edit: edit() }, { step: (n) => busy.set(n) });
    stop = job.stop;
    try {
      const [one] = await job.done;
      made.set(one!);
      toast(say("成片存在录像旁边", "Saved next to the recording"));
    } catch (error) {
      toast((error as Error).message, true);
    }
    stop = undefined;
    busy.set(null);
  };
  effect(() =>
    setChrome({
      search: false, title: nameOf(props.file).replace(/\.\w+$/, ""), unsaved: busy() !== null,
      status: busy() !== null ? say(`正在导出 ${Math.floor(busy()! * 100)}%`, `Exporting ${Math.floor(busy()! * 100)}%`) : edit() ? say(`成片 ${clock(edit()!.to - edit()!.from)}`, `${clock(edit()!.to - edit()!.from)} long`) : "",
      actions: busy() !== null
        ? [{ title: say("取消", "Cancel"), shortcut: "mod+.", run: () => stop?.() }]
        : [
            ...(edit() ? [{ title: say("导出", "Export"), shortcut: "mod+enter", run: go }] : []),
            ...(made()?.out ? [{ title: say("在访达里显示", "Show in Finder"), shortcut: "mod+shift+f", run: () => reveal("recedit", [made()!.out!]) }] : []),
            ...(edit() ? [{ title: say("在这一刻放大", "Zoom in here"), shortcut: "mod+shift+z", run: () => add() }] : []),
          ],
    }),
  );
  const add = () => {
    const t = at();
    if (edit()!.zooms.some((z) => t >= z.from && t < z.to)) return toast(say("这一刻已经放大了", "It’s already zoomed in here"), true);
    const after = edit()!.zooms.find((z) => z.from > t)?.from ?? info()!.seconds;
    change({ zooms: [...edit()!.zooms, { from: t, to: Math.min(t + 3, after), x: 0.5, y: 0.5, scale: 1.8 }].sort((a, b) => a.from - b.from) });
  };
  const zoom = (index: number, next: Partial<Zoom> | null) => change({ zooms: edit()!.zooms.flatMap((z, i) => (i !== index ? [z] : next ? [{ ...z, ...next }] : [])) });
  const spots: [string, string, number, number][] = [["正中", "Center", 0.5, 0.5], ["左上", "Top left", 0.25, 0.25], ["右上", "Top right", 0.75, 0.25], ["左下", "Bottom left", 0.25, 0.75], ["右下", "Bottom right", 0.75, 0.75]];
  return (
    <Scroll style={{ flex: 1 }}>
      <View style={{ padding: 20, gap: 16 }}>
        <If when={problem()}><Text style={{ fontSize: 13, color: colors().text }}>{problem()}</Text></If>
        <If when={image()} else={<View style={{ height: 270 }} />}>{(src) => <Image src={src()} accessibilityLabel={say("预览", "Preview")} style={{ alignSelf: "center", width: 480, height: 270, objectFit: "contain" }} />}</If>
        <If when={edit()}>
          {(now) => (
            <View style={{ gap: 16 }}>
              <Timeline label={say("看哪一刻", "Preview at")} length={info()!.seconds} value={at()} onChange={(v) => at.set(v)} />
              <Timeline<[number, number]> label={say("留下", "Keep")} startLabel={say("开头", "Start")} length={info()!.seconds} value={[now().from, now().to]} onChange={([from, to]) => change({ from, to: Math.max(to, from + 0.1) })} />
              <Field label={say("放大", "Zooms")} note={info()!.clicks ? say(`按录像里的 ${info()!.clicks} 次点击自动加的，可以改`, `Added from the ${info()!.clicks} clicks in the recording. Change them as you like`) : undefined}>
                <View style={{ gap: 6 }}>
                  <Each of={now().zooms}>
                    {(z, i) => (
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                        <View role="button" accessibilityLabel={say(`看 ${clock(z().from, true)}`, `Preview ${clock(z().from, true)}`)} onPress={() => at.set(Math.min(z().from + 0.9, z().to))} style={{ width: 96 }}>
                          <Text style={{ fontSize: 13, color: colors().text }}>{`${clock(z().from, true)} – ${clock(z().to, true)}`}</Text>
                        </View>
                        <Choices label={say("放大几倍", "How much")} value={String(z().scale)} options={["1.4", "1.8", "2.4", "3"].map((v) => ({ value: v, title: `${v}×` }))} onChange={(v) => zoom(i(), { scale: Number(v) })} />
                        <Choices
                          label={say("放大哪里", "Where")}
                          value={String(spots.findIndex((s) => s[2] === z().x && s[3] === z().y))}
                          options={[{ value: "-1", title: say("点击的地方", "Where you clicked") }, ...spots.map((s, n) => ({ value: String(n), title: say(s[0], s[1]) }))]}
                          onChange={(v) => {
                            const spot = spots[Number(v)];
                            const auto = info()!.zooms.find((a) => a.from < z().to && a.to > z().from);
                            if (spot) zoom(i(), { x: spot[2], y: spot[3] });
                            else if (auto) zoom(i(), { x: auto.x, y: auto.y });
                          }}
                        />
                        <Button title={say("去掉", "Remove")} onPress={() => zoom(i(), null)} />
                      </View>
                    )}
                  </Each>
                  <View style={{ flexDirection: "row", gap: 8 }}><Button title={say("在这一刻放大", "Zoom in here")} onPress={add} /></View>
                </View>
              </Field>
              <StyleOptions value={now().style} onChange={(next) => change({ style: { ...now().style, ...next } })} />
              <If when={info()!.cursor}>
                <Field label={say("光标大小", "Pointer size")}>
                  <Choices label={say("光标大小", "Pointer size")} value={String(now().cursor)} options={[["1", say("原来大小", "Actual")], ["1.4", say("大一点", "Larger")], ["2", say("很大", "Largest")]].map(([value, title]) => ({ value: value!, title: title! }))} onChange={(v) => change({ cursor: Number(v) })} />
                </Field>
              </If>
              <If when={info()!.clicks > 0}><Toggle label={say("点击时画一圈波纹", "Show ripples on clicks")} value={now().ripple} onChange={(ripple) => change({ ripple })} /></If>
              <If when={info()!.keys > 0}><Toggle label={say("显示按过的快捷键", "Show the shortcuts pressed")} value={now().keys} onChange={(keys) => change({ keys })} /></If>
              <If when={info()!.chapters.length}>
                <Field label={say("章节", "Chapters")}>
                  <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                    <Each of={info()!.chapters}>{(c) => <Button title={`${clock(c().at)} ${c().title}`} onPress={() => at.set(c().at)} />}</Each>
                  </View>
                </Field>
              </If>
            </View>
          )}
        </If>
      </View>
    </Scroll>
  );
}
function Open(props: { given?: string }) {
  const file = signal(props.given ?? "");
  const pick = async () => file.set((await dialogs.pick({ types: ["mp4", "mov", "m4v"] }))[0] ?? file());
  if (!props.given) setChrome({ search: false, title: say("录制编辑器", "Recording editor") });
  return (
    <If when={file()} else={
      <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 12 }}>
        <Text style={{ fontSize: 13, color: colors().sub }}>{say("选一段录像，上次改到哪都还在", "Choose a recording. Your last changes are kept")}</Text>
        <Button title={say("选录像", "Choose a recording")} onPress={() => void pick()} />
      </View>
    }>{(path) => <Editor file={path()} />}</If>
  );
}
tool({ open: { view: (input) => <Open given={input.files?.[0]} /> } });
