// 系统的开关：读真实的状态，改完以系统说的为准。
import { say, system, toast } from "atlas-sdk";

export async function flip(id: string): Promise<void> {
  const { name, on } = await system.setSwitch(id);
  toast(on ? say(`${name}：已打开`, `${name}: on`) : say(`${name}：已关闭`, `${name}: off`));
}
