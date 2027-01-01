// 只给测试用：把 WebSocket 换成假的 OBS，在录着，再打开整个工具。
import "./App";

class Fake {
  static scene = "屏幕";
  readonly OPEN = 1;
  readyState = 1;
  onmessage?: (event: { data: string }) => void;
  onclose?: (event: { code: number }) => void;
  onerror?: () => void;
  constructor() { setTimeout(() => this.say(0, {}), 0); }
  say(op: number, d: object) { this.onmessage?.({ data: JSON.stringify({ op, d }) }); }
  send(text: string) {
    const { op, d } = JSON.parse(text);
    if (op === 1) return this.say(2, {});
    if (d.requestType === "SetCurrentProgramScene") { Fake.scene = d.requestData.sceneName; return this.say(5, { eventType: "CurrentProgramSceneChanged" }); }
    const back = { GetSceneList: { currentProgramSceneName: Fake.scene, scenes: [{ sceneName: "屏幕" }, { sceneName: "开场" }] }, GetRecordStatus: { outputActive: true, outputPaused: false, outputDuration: 61_000 }, GetStreamStatus: { outputActive: false } }[d.requestType as string];
    this.say(7, { requestType: d.requestType, requestStatus: { result: true }, responseData: back });
  }
  close() { this.readyState = 3; }
}
(globalThis as any).WebSocket = Fake;
