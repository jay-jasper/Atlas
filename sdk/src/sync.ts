// 用用户选的文件夹在几台电脑之间同步。清单里用 `sync` 写同步哪些内容，用户在工具卡里打开。Atlas 管加密、合并和冲突，工具只管交出和收下。
import { host } from "nsh";
import { call } from "./host";

export interface SyncItem {
  /** 在几台电脑上都一样的编号。 */
  key: string;
  value?: unknown;
  deleted?: boolean;
  /** 什么时候有的这条，重新添加一次也算。 */
  made?: number;
  /** 什么时候改的；不写就是现在。只在交出已有内容时写。 */
  at?: number;
  /** `key` 是剪贴板里的一条，完整内容也一起同步。超过 10 MB 的不会带上。 */
  clip?: boolean;
}

export interface SyncChange {
  key: string;
  value: unknown;
  deleted: boolean;
  at: number;
  made: number;
  /** 本机也同时改了这条，但输了，这是本机原来的内容。 */
  lost: unknown;
}

export interface SyncRules {
  /** 一边删、另一边同时改了：`true` 是删掉，不写是留着。 */
  deletes?: boolean;
  /** 刚打开同步，把已有的都交出来。 */
  all: () => Promise<SyncItem[]> | SyncItem[];
  /** 收下别的电脑的改动。做完才算收到，中途出错下次会再来。 */
  apply: (changes: SyncChange[]) => Promise<void>;
}

const PART = 200;

export const sync = {
  /** 开始跟着同步，在 `start` 里调用一次。 */
  follow({ deletes = false, all, apply }: SyncRules): void {
    // 一件做完再做下一件
    let last: Promise<unknown> = Promise.resolve();
    const then = (run: () => Promise<void>) => void (last = last.then(run).catch((error: unknown) => console.warn(String(error))));
    host.on("sync.begin", () => then(async () => {
      const items = await all();
      for (let i = 0; i < items.length; i += PART) await call("sync.put", { items: items.slice(i, i + PART) });
      await call("sync.put", { items: [], done: true });
    }));
    host.on("sync.changed", () => then(async () => {
      for (;;) {
        const changes = await call<SyncChange[]>("sync.pull", {});
        if (!changes.length) return;
        await apply(changes);
        await call("sync.applied", { done: changes.map((c) => [c.key, c.at]) });
      }
    }));
    call("sync.follow", { deletes }).catch((error: unknown) => console.warn(String(error)));
  },
  /** 用户改了或删了这些。没开同步时什么都不做。 */
  put: (items: SyncItem[]) => call("sync.put", { items }),
  /** 只在本机清掉的，例如到期：别的电脑不动，以后也不会再拿回来。 */
  forget: (keys: string[]) => call("sync.forget", { keys }),
};
