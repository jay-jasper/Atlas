// 量网络的程序什么时候开、什么时候停。只有网络那一页，或者小窗的网络那一行露着时才量。结果只在内存里，不记。
import { program, type Running, say } from "atlas-sdk";
import { cleanup, computed, effect, signal, untracked } from "nsh";
import { faultOf, KEPT, type Look, type Speed } from "./link";
import { seen } from "./sampler";

export const recent = signal<Look[]>([]);
export const broken = signal("");
/** 这台路由器答过话。多半是断了才来看，所以关了窗口也记着，断开网络才重新认。 */
const answers = signal(false);
export const fault = computed(() => faultOf(recent(), answers()));

let watching = 0;
let running: Running | null = null;
let turn: Promise<unknown> = Promise.resolve();
/** 排着队做，切得再快也不会开出两个。 */
function settle(): void {
  turn = turn.then(async () => {
    if (watching && !running) {
      broken.set("");
      running = await program.start<Look>("netcheck", [], {
        keep: true,
        message: (look) => { broken.set(""); if (!look.up) answers.set(false); else if (look.router !== undefined) answers.set(true); recent.update((all) => [...all, look].slice(-KEPT)); },
        end: ({ err }) => { running = null; broken.set(err.trim() || say("它自己退出了", "it quit")); },
      });
    } else if (!watching && running) {
      const old = running;
      running = null;
      recent.set([]); // 下次打开不拿旧的说事
      await old.stop();
    }
  }).catch((error: unknown) => { running = null; broken.set(error instanceof Error ? error.message : String(error)); });
}
export function watchLink(): void {
  const visible = computed(seen);
  effect(() => {
    if (!visible()) return;
    untracked(() => { watching++; settle(); });
    cleanup(() => { watching--; settle(); });
  });
}

/** 测速。用户点了才开始，离开这一页就停。 */
export const speed = signal<{ step: "none" | "busy" | "done" | "failed"; found?: Speed; why?: string }>({ step: "none" });
let test: { stop: () => void } | null = null;
export async function measure(): Promise<void> {
  if (test) return;
  let gone = false;
  let live: Running | null = null;
  const mine = { stop: () => { gone = true; test = null; speed.set({ step: "none" }); void live?.stop(); } };
  test = mine;
  speed.set({ step: "busy" });
  const finish = (next: ReturnType<typeof speed>) => { if (test === mine) { test = null; speed.set(next); } };
  try {
    live = await program.start<Speed>("netcheck", ["speed"], {
      message: (found) => finish({ step: "done", found }),
      end: ({ err }) => finish({ step: "failed", why: err.trim() || say("没测成，过一会儿再试", "The test didn’t finish. Try again later") }),
    });
    if (gone) await live.stop();
  } catch (error) { finish({ step: "failed", why: error instanceof Error ? error.message : String(error) }); }
}
export const stopMeasure = () => test?.stop();
