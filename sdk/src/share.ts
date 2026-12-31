// 和手机互传：在局域网里开一个临时网页，手机扫码就能收发，不用装东西。要 `network.share`。
// 网页是现成的，文字跟着手机的语言。网址里有一段猜不到的字，每次都不一样；关了就没了。
import { call } from "./host";
import { listen } from "./job";

export interface Shared {
  /** 给手机打开的网址，用 `vision.showCode` 画成二维码。 */
  link: string;
  /** 用的是哪个地址，和别的能用的。 */
  address: string;
  others: { name: string; address: string }[];
}
/** 给手机的一样。 */
export interface Offered { id: number; name: string; size: number }
export interface ShareNews {
  /** 网页开好了。做这件事的程序断了重开，网址会换，再说一次。 */
  onOpen: (page: Shared) => void;
  /** 给手机的有哪些，变了就说。 */
  onOffered?: (all: Offered[]) => void;
  /** 有手机打开了，`device` 是 `iPhone` 这类，猜不到是空的。 */
  onVisit?: (device: string) => void;
  /** 传来一个文件，已经在“下载”里；或者一段文字。 */
  onFile?: (file: { path: string; size: number; from: string }) => void;
  onText?: (text: string, from: string) => void;
  /** 正在传，`at` 是 0 到 1；`null` 是传完了，或者断了。`sending` 是传给手机。给手机的，`id` 和 `Offered` 的一样。 */
  onMoving?: (id: number, now: { name: string; at: number; sending: boolean } | null) => void;
  /** 有一个没传成。 */
  onTrouble?: (name: string, why: string) => void;
  onEnd?: (why: string) => void;
}
export interface Share {
  /** 给手机这些文件，文件夹是里面的全部。 */
  add: (paths: string[]) => Promise<void>;
  remove: (one: Offered) => Promise<void>;
  /** 给手机看的一段文字，空的是不给。 */
  text: (text: string) => Promise<void>;
  close: () => void;
}
type Said = Partial<Shared> & { visit?: string; file?: string; size?: number; from?: string; words?: string; problem?: string; name?: string; moving?: number; moved?: number; at?: number; sending?: boolean };

export const share = {
  /** 打开网页。`address` 是用哪个地址，不写挑最像的。用完要 `close()`。 */
  async open(news: ShareNews, options: { address?: string } = {}): Promise<Share> {
    let paths: string[] = [];
    let words = "";
    let id = "";
    let opened = 0;
    const offer = async (more: object) => {
      if (id) news.onOffered?.(await call<Offered[]>("share.offer", { share: id, ...more }));
    };
    const heard = (said: Said) => {
      if (said.link) {
        news.onOpen(said as Shared);
        // 重开的什么都不记得，再给它一遍
        if (opened++) void offer({ paths, text: words }).catch((error: unknown) => console.warn(String(error)));
      }
      if (said.visit !== undefined) news.onVisit?.(said.visit);
      if (said.file) news.onFile?.({ path: said.file, size: said.size ?? 0, from: said.from ?? "" });
      if (said.words) news.onText?.(said.words, said.from ?? "");
      if (said.moving !== undefined) news.onMoving?.(said.moving, { name: said.name ?? "", at: said.at ?? 0, sending: said.sending === true });
      if (said.moved !== undefined) news.onMoving?.(said.moved, null);
      if (said.problem) news.onTrouble?.(said.name ?? "", said.problem);
    };
    const close = await listen<Said>("share.open", { ...options }, heard, (why) => { id = ""; news.onEnd?.(why); });
    id = close.id;
    return {
      add: async (more) => { await offer({ paths: more }); paths = [...new Set([...paths, ...more])]; },
      remove: async (one) => { paths = paths.filter((path) => path.split(/[\\/]/).at(-1) !== one.name); await offer({ remove: one.id }); },
      text: (text) => { words = text; return offer({ text }); },
      close: () => { id = ""; close(); },
    };
  },
};
