// 结束进程：先温和地说，几秒没退再问要不要强制。
import { ask, program, say } from "atlas-sdk";

/** 返回它是不是没了；用户不想强制就是 `null`。 */
export async function endProcess(tool: string, name: string, pid: number, started: string): Promise<boolean | null> {
  const args = [String(pid), started];
  if (await program.json<boolean>(tool, ["end", ...args], { seconds: 10 })) return true;
  if ((await ask(say(`${name} 没有退出。强制结束会丢掉没保存的内容`, `${name} didn’t quit. Forcing it loses unsaved work`), [say("强制结束", "Force quit"), say("取消", "Cancel")])) !== 0) return null;
  return program.json<boolean>(tool, ["end", ...args, "force"], { seconds: 10 });
}
