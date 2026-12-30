// 汇率。Atlas 去欧洲央行下载整张表，几个工具共用一份，工具不用自己连网。要 `rates.read`。
import { call } from "./host";

export interface Rates {
  /** `of` 是 1 欧元等于多少。 */
  base: "EUR";
  /** 央行公布的日子，例如 `2026-12-30`。周末和假日不公布。界面上要写出来。 */
  date: string;
  /** 货币代号和数，约 30 种，欧元自己是 1。美元换成人民币：`钱 / of.USD * of.CNY`。没有的货币是 `undefined`。 */
  of: Record<string, number | undefined>;
  /** Atlas 上次下载成功是什么时候，毫秒。 */
  checked: number;
  /** 过时了：一天多没连上，或者公布的日子已经很早。要告诉用户，别当成今天的。 */
  old: boolean;
}

export const rates = {
  /** 现在的汇率。最多 6 小时下载一次，所以可以常问；连不上时给上次的，最久等 20 秒。从没拿到过是 `null`。 */
  now: () => call<Rates | null>("rates.now", {}),
};
