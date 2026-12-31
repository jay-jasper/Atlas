// 结束进程：先温和地说，几秒没退再问要不要强制。
import { ask, processes, say } from "atlas-sdk";

/** 返回它是不是没了；用户不想强制就是 `null`。 */
export async function endProcess(name: string, one: { pid: number; started: string }): Promise<boolean | null> {
  if (await processes.end(one)) return true;
  if ((await ask(say(`${name} 没有退出。强制结束会丢掉没保存的内容`, `${name} didn’t quit. Forcing it loses unsaved work`), [say("强制结束", "Force quit"), say("取消", "Cancel")])) !== 0) return null;
  return processes.end(one, true);
}
