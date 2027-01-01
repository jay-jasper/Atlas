// 在放的歌怎么写进刘海岛：写什么、暂停多久收起。
import { type Activity, say } from "atlas-sdk";

export interface Now {
  none?: boolean;
  title?: string | null;
  artist?: string | null;
  album?: string | null;
  length?: number | null;
  /** 在 `when`（秒）那一刻放到第几秒。 */
  at?: number | null;
  when?: number | null;
  rate?: number;
  app?: string | null;
  cover?: string;
  /** 96 像素的封面，给刘海岛。 */
  thumb?: string;
  from?: { name?: string; icon?: string };
}
/** 暂停多久以后收起，毫秒。 */
const REST = 10_000;

/** 从什么时候开始停着的；放着是 `null`。刚打开就停着的，当作早就停了，不为它出现。 */
export const restingSince = (n: Now | null, before: number | null, at: number): number | null => ((n?.rate ?? 0) > 0 ? null : (before ?? at));
/** 还能留多久，毫秒。 */
export const stays = (since: number | null, at: number): number => (since === null ? Infinity : Math.max(0, since + REST - at));

export function card(n: Now): Activity {
  const playing = (n.rate ?? 0) > 0;
  return {
    id: "song", title: n.title!, quiet: true, command: "show",
    note: [playing ? "" : say("已暂停", "Paused"), n.artist].filter(Boolean).join("  "),
    // 倍速放的数不准，就不写放到哪了
    ...(n.rate === 1 && n.at != null && n.when ? { since: Math.round((n.when - n.at) * 1000) } : {}),
    ...(n.thumb || n.from?.icon ? { image: n.thumb || n.from!.icon! } : {}),
    buttons: [
      { id: "previous", title: say("上一首", "Previous track"), symbol: "backward.fill" },
      playing ? { id: "toggle", title: say("暂停", "Pause"), symbol: "pause.fill" } : { id: "toggle", title: say("播放", "Play"), symbol: "play.fill" },
      { id: "next", title: say("下一首", "Next track"), symbol: "forward.fill" },
    ],
  };
}
