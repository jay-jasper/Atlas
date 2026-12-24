// 工具自己的加密数据库。只有这个工具能读，Atlas 不让它碰别的文件。
import { call } from "./host";

export type Value = string | number | boolean | null;
export interface Step {
  sql: string;
  params?: Value[];
}

export const db = {
  /** 一句 SQL，返回查到的行。`pinyin(文字)` 给出全拼和首字母，用来找中文。 */
  query: async <T = Record<string, Value>>(sql: string, params: Value[] = []) => (await call<T[][]>("db.run", [{ sql, params }]))[0]!,
  /** 几句一起做，要么都成，要么都不做。 */
  run: (steps: Step[]) => call<Record<string, Value>[][]>("db.run", steps),
};
