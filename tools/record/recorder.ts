// 录屏本身：同一份设置、同一个正在录的程序。命令和录像库都从这里走。
import { activity, closePanel, program, type Running, say, toast, tools } from "atlas-sdk";
import { signal } from "nsh";
import { saved } from "../shared/saved";

export const options = saved("options", { mic: "", camera: "", sound: true, fps: 60, wait: 3, after: "edit" });
export type Options = ReturnType<typeof options>;
export const change = (next: Partial<Options>) => void options.set({ ...options(), ...next });

/** 正在录的这一段。`since` 是扣掉暂停以后从什么时候算起；停着的时候 `held` 是录了几秒。 */
export const live = signal<{ since: number; held: number | null; path: string } | null>(null);
/** 存好了几段，录像库跟着它重新看。 */
export const made = signal(0);
/** 录像库开着的窗口。录的时候要让开，不然自己也录进去。 */
export const studio: { window?: { hide: () => void; show: () => void } } = {};

let helper: Running | undefined;
let starting = false;

export async function start(what: "area" | "screen"): Promise<void> {
  if (helper) return stop();
  if (starting) return;
  starting = true;
  closePanel();
  try {
    const o = await options.ready;
    // 装了编辑器，光标就单独存，到那里再画；没装就直接画进去
    const edit = o.after === "edit" && (await tools.can(["atlas.recedit/open"])).length > 0;
    helper = await program.start<{ began?: boolean; path?: string; paused?: boolean; at?: number; said?: string; problem?: string; file?: string; because?: string } | null>("record", ["record"], {
      message(m) {
        if (!m) return;
        if (m.began) {
          live.set({ since: Date.now(), held: null, path: m.path ?? "" });
          activity.set({ id: "record", title: say("正在录屏", "Recording the screen"), since: Date.now(), command: "stop" });
        }
        if (m.paused !== undefined) {
          const since = Date.now() - (m.at ?? 0) * 1000;
          live.update((now) => now && { ...now, since, held: m.paused ? (m.at ?? 0) : null });
          activity.set({ id: "record", title: m.paused ? say("录屏暂停了", "Recording paused") : say("正在录屏", "Recording the screen"), since: m.paused ? undefined : since, command: "stop" });
        }
        if (m.said) toast(m.said);
        if (m.problem) toast(m.problem, true);
        if (m.file) void done(m.file, m.because ?? "", edit);
      },
      end({ err }) {
        helper = undefined;
        live.set(null);
        activity.end("record");
        studio.window?.show();
        if (err.trim()) toast(err.trim(), true);
      },
    });
    studio.window?.hide();
    await helper.send({ do: "start", what, ...o, drawn: !edit });
  } finally {
    starting = false;
  }
}
async function done(file: string, because: string, edit: boolean): Promise<void> {
  live.set(null);
  activity.end("record"); // 先说做完了，Atlas 才让打开编辑器
  made.update((n) => n + 1);
  if (because) toast(say(`录屏停了：${because}。前面的已经存好`, `Recording stopped: ${because}. What was recorded is saved`), true);
  if (edit && (await tools.open("atlas.recedit/open", { files: [file] }))) return;
  if (!because) toast(say("已存到 图片/Atlas", "Saved to Pictures/Atlas"));
  // 录像库开着，新的一段就在最上面，不用再打开访达
  if (!studio.window) await program.json("record", ["reveal", file]);
}
export const stop = async () => void (await helper?.send({ do: "stop" }));
export const need = (what: string) => async () => {
  if (helper) await helper.send({ do: what });
  else toast(say("现在没有在录", "Nothing is being recorded"), true);
};

export interface Devices {
  cameras: { id: string; name: string }[];
  mics: { id: string; name: string }[];
}
export const devices = () => program.json<Devices>("record", ["devices"]);
/** 麦克风和摄像头的选项。选过的拔掉了也列着，不然看着像没选。 */
export function choices(all: { id: string; name: string }[] | undefined, none: string, chosen: string): { value: string; title: string }[] {
  const list = [{ value: "", title: none }, ...(all ?? []).map((d) => ({ value: d.id, title: d.name }))];
  return list.some((one) => one.value === chosen) ? list : [...list, { value: chosen, title: all ? say("选过的那个，现在没接上", "Your choice, not connected") : say("正在找设备", "Looking for devices") }];
}
