// OBS 自带的 WebSocket 接口，第 5 版。
export interface Output {
  on: boolean;
  /** 录制暂停了，或者直播在重连。 */
  paused: boolean;
  seconds: number;
}
export interface State {
  state: "idle" | "connecting" | "connected" | "none" | "password" | "address" | "denied";
  scenes?: string[];
  current?: string;
  record?: Output;
  stream?: Output;
}
export interface Link {
  ask: (kind: string, data?: object) => void;
  /** 问一遍录制和直播到哪了。 */
  poll: () => void;
  close: () => void;
}
type Said = { op: number; d: Record<string, any> };
const OPEN_MS = 5000;

/** `answer` 用密码算登录的答案，没有密码或者不对这个地址就抛错。`heard` 每次给全部；`refused` 是 OBS 没照做。 */
export function open(url: string, answer: (salt: string, challenge: string) => Promise<string>, heard: (now: State) => void, refused: (why: string) => void): Link {
  let ended = false;
  let ready = false;
  const now: State = { state: "connected", scenes: [], current: "" };
  const socket = new WebSocket(url);
  const end = (state: State["state"]) => {
    if (ended) return;
    ended = true;
    clearTimeout(slow);
    socket.close();
    heard({ state });
  };
  const slow = setTimeout(() => end("none"), OPEN_MS);
  const send = (op: number, d: object) => { if (!ended && socket.readyState === socket.OPEN) socket.send(JSON.stringify({ op, d })); };
  const ask = (kind: string, data: object = {}) => send(6, { requestType: kind, requestId: kind, requestData: data });
  const poll = () => { if (ready) { ask("GetRecordStatus"); ask("GetStreamStatus"); } };
  const part = (d: Record<string, any>, paused: string): Output => ({ on: d.outputActive === true, paused: d[paused] === true, seconds: Number(d.outputDuration ?? 0) / 1000 });

  async function take({ op, d }: Said): Promise<void> {
    if (op === 0) {
      // 场景、录制和直播的变化
      const hello: Record<string, unknown> = { rpcVersion: 1, eventSubscriptions: 1 | 4 | 64 };
      const lock = d.authentication as { salt: string; challenge: string } | undefined;
      if (lock) {
        try {
          hello.authentication = await answer(lock.salt, lock.challenge);
        } catch {
          return end("password");
        }
      }
      return send(1, hello);
    }
    if (op === 2) {
      clearTimeout(slow);
      ready = true;
      poll();
      return ask("GetSceneList");
    }
    if (op === 5) return String(d.eventType).includes("Scene") ? ask("GetSceneList") : poll();
    if (op !== 7) return;
    const { requestType: kind, requestStatus: status, responseData: back = {} } = d;
    if (status?.result !== true) return refused(String(status?.comment ?? status?.code ?? ""));
    if (kind === "GetSceneList") {
      // OBS 给的顺序是倒的
      now.scenes = ((back.scenes ?? []) as { sceneName?: string }[]).flatMap((one) => (typeof one.sceneName === "string" ? [one.sceneName] : [])).reverse();
      now.current = back.currentProgramSceneName ?? "";
    } else if (kind === "GetRecordStatus") now.record = part(back, "outputPaused");
    else if (kind === "GetStreamStatus") now.stream = part(back, "outputReconnecting");
    else return poll();
    if (!ended) heard({ ...now });
  }
  socket.onmessage = ({ data }) => {
    try {
      void take(JSON.parse(String(data)) as Said);
    } catch {
      // 不是它的话，不理
    }
  };
  socket.onerror = () => end("none");
  socket.onclose = ({ code }) => end(code === 4009 ? "password" : "none");
  return { ask, poll, close: () => { ended = true; clearTimeout(slow); socket.close(); } };
}
