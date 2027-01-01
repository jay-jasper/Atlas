// 录屏本身：同一份设置、同一个正在录的程序。命令、录像库、菜单栏都从这里走。
import { activity, closePanel, menuBar, openWindow, program, type Running, say, toast } from "atlas-sdk";
import { platform, signal } from "nsh";
import { saved } from "../shared/saved";
import { join } from "./clips";

/** 摄像头小窗只有 Mac 上有，Windows 上整项不出现。 */
export const FACES = platform.os !== "windows";
export type What = "area" | "window" | "screen";
/** `area` 是上次框的那块，屏幕坐标，下次原样摆出来。 */
export const options = saved("options", { mic: "", camera: "", sound: true, fps: 60, wait: 3, after: "edit", what: "area" as What, area: null as number[] | null });
export type Options = ReturnType<typeof options>;
export const change = (next: Partial<Options>) => void options.set({ ...options(), ...next });

/** 正在录的这一段。`since` 是扣掉暂停以后从什么时候算起；停着的时候 `held` 是录了几秒。`making` 是录完了，正在合上摄像头。 */
export const live = signal<{ since: number; held: number | null; path: string; making?: boolean } | null>(null);
/** 存好了几段，录像库跟着它重新看。 */
export const made = signal(0);
/** 录像库开着的窗口。录的时候要让开，不然自己也录进去。 */
export const studio: { window?: { hide: () => void; show: () => void } } = {};

interface Word {
  /** 开录前那条上最后选的，下次照旧。 */
  chose?: Partial<Options>;
  began?: boolean;
  path?: string;
  paused?: boolean;
  at?: number;
  /** 写文件出了错，这一段先存成这个，后面录进了 `path`。 */
  part?: string;
  /** 录完了，正在合上摄像头。 */
  making?: boolean;
  /** 这一段不要了。 */
  over?: boolean;
  said?: string;
  problem?: string;
  file?: string;
  because?: string;
  /** 在角上的小图里点了剪辑。 */
  edit?: string;
}
let helper: Running | undefined;
let starting = false;

/** 摆出开录前那条；正在录就停。`quick` 是照上次的直接录。 */
export async function start(what?: What, quick = false): Promise<void> {
  if (helper) return stop();
  if (starting) return;
  starting = true;
  closePanel();
  try {
    const o = await options.ready;
    // 要剪的，光标单独存，到剪辑台再画；不剪就直接画进去
    const edit = o.after === "edit";
    let next = "";
    const parts: string[] = [];
    let mine: Running | undefined;
    let away = true;
    const idle = () => {
      live.set(null);
      activity.end("record");
    };
    /** 录完了，或者没录成。录完的小图还在角上，那个程序留着，再录就另开一个。 */
    const back = () => {
      if (!away) return;
      away = false;
      if (helper === mine) helper = undefined;
      idle();
      studio.window?.show();
    };
    mine = helper = await program.start<Word | null>("record", ["record"], {
      message(m) {
        if (!m) return;
        if (m.chose) change(m.chose);
        if (m.began) {
          live.set({ since: Date.now(), held: null, path: m.path ?? "" });
          activity.set({ id: "record", title: say("正在录屏", "Recording the screen"), since: Date.now(), command: "stop" });
        }
        if (m.part) {
          parts.push(m.part);
          live.update((now) => now && { ...now, path: m.path ?? "" });
          made.update((n) => n + 1);
          toast(say("写入文件时出错，最近几秒可能未录制。之前的内容已保留，正在继续录入新文件。", "There was a problem writing the file, so the last few seconds may be missing. Earlier video is kept, and recording continues in a new file."), true);
        }
        if (m.paused !== undefined) {
          const since = Date.now() - (m.at ?? 0) * 1000;
          live.update((now) => now && { ...now, since, held: m.paused ? (m.at ?? 0) : null });
          activity.set({ id: "record", title: m.paused ? say("录屏已暂停", "Recording paused") : say("正在录屏", "Recording the screen"), since: m.paused ? undefined : since, command: "stop" });
        }
        if (m.making) {
          live.update((now) => now && { ...now, held: m.at ?? 0, making: true });
          activity.set({ id: "record", title: say("正在合成摄像头画面", "Adding the camera to the video") });
        }
        if (m.over) idle();
        if (m.said) toast(m.said);
        if (m.problem) toast(m.problem, true);
        if (m.edit) openWindow("edit", { files: [m.edit] });
        if (m.file) {
          made.update((n) => n + 1);
          if (parts.length) toast(say(`这次录像分成了 ${parts.length + 1} 段，都在录像库里`, `This recording is in ${parts.length + 1} parts, all in the recording studio`));
          if (m.because) toast(say(`录屏已停止：${m.because}。已录制的内容已保存。`, `Recording stopped: ${m.because}. Everything recorded so far is saved.`), true);
          if (edit) {
            next = m.file;
            // 先去剪，后面慢慢合。没合成的，录像库里用到时会再试
            join(m.file).catch(() => {});
          } else back();
          for (const part of parts) join(part).catch(() => {}); // 录完才合，录着的时候不和它抢
        }
      },
      end({ err }) {
        back();
        if (next) openWindow("edit", { files: [next] }); // 录像库回来以后再开，才在最前面
        if (err.trim()) toast(err.trim(), true);
      },
    });
    studio.window?.hide();
    await helper.send({ do: "start", ...o, what: what ?? o.what, quick, drawn: !edit, bar: menuBar.on() });
  } finally {
    starting = false;
  }
}
export const stop = async () => void (await helper?.send({ do: "stop" }));
export const need = (what: string) => async () => {
  if (helper) await helper.send({ do: what });
  else toast(say("当前没有在录制", "Nothing is being recorded"), true);
};

export interface Devices {
  cameras: { id: string; name: string }[];
  mics: { id: string; name: string }[];
}
export const devices = () => program.json<Devices>("record", ["devices"]);
/** 麦克风和摄像头的选项。选过的拔掉了也列着，不然看着像没选。 */
export function choices(all: { id: string; name: string }[] | undefined, none: string, chosen: string): { value: string; title: string }[] {
  const list = [{ value: "", title: none }, ...(all ?? []).map((d) => ({ value: d.id, title: d.name }))];
  return list.some((one) => one.value === chosen) ? list : [...list, { value: chosen, title: all ? say("所选设备未连接", "Chosen device, not connected") : say("正在查找设备", "Looking for devices") }];
}
