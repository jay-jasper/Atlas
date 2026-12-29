// 系统的开关：读真实的状态，改完以程序说的为准。
import { program, say, toast } from "atlas-sdk";

export interface Switch {
  id: string;
  name: string;
  on: boolean;
}
export const list = () => program.json<Switch[]>("toggles", ["list"], { seconds: 15 });
/** 不写 `on` 就换成相反的。 */
export const set = (id: string, on?: boolean) => program.json<{ name: string; on: boolean }>("toggles", ["set", id, ...(on === undefined ? [] : [on ? "on" : "off"])], { seconds: 15 });
export async function flip(id: string): Promise<void> {
  const { name, on } = await set(id);
  toast(on ? say(`${name}：开`, `${name}: on`) : say(`${name}：关`, `${name}: off`));
}
