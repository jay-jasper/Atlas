// 找窗口时打过的字，下次先给上次选的那个应用。
export type Habits = Record<string, string>;
const MOST = 200;
/** 新的放最后，太多了丢最旧的。纯数字的键会自己跑到最前面，先被丢掉，无所谓。 */
export function learn(old: Habits, text: string, app: string): Habits {
  const { [text]: _, ...rest } = old;
  return Object.fromEntries([...Object.entries(rest), [text, app]].slice(-MOST));
}
