// 系统自带的提示音。音量、从哪里响，跟着“系统设置 › 声音”。放自己带的声音用 `nsh` 的 `Sound`。
import { call } from "./host";
import { keySounds } from "./keySounds";

export const sounds = {
  /** 有哪些，例如 `Glass`；Windows 上是另一批，例如 `Windows Notify`。 */
  names: () => call<string[]>("sounds.names"),
  /** 响一下。`system` 是用户自己选的那个；`quiet` 是开着专注模式就不响。返回响了没有。Mac 上等响完才答，Windows 上开始响就答。 */
  play: (name: string, options: { quiet?: boolean } = {}) => call<boolean>("sounds.play", { name, ...options }),
  keys: keySounds,
};
