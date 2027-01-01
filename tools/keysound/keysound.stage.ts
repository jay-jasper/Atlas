// 几个测试共用的假 Atlas：记住设置，能让开着的那份停下。
import { type FakeOptions, fake } from "atlas-sdk/test";
import { open } from "nsh/test";
import manifest from "./atlas.json";

export async function start(kept: object = {}, { bar = true, platform = "macos", ...options }: FakeOptions & { bar?: boolean; platform?: "macos" | "windows" } = {}) {
  let job = "";
  const store: Record<string, string> = { options: JSON.stringify(kept) };
  const atlas = fake({
    manifest,
    "db.run": (steps: { sql: string; params?: string[] }[]) => steps.map(({ sql, params = [] }) => {
      if (sql.startsWith("INSERT")) store[params[0]!] = params[1]!;
      return sql.startsWith("SELECT value") && store[params[0]!] ? [{ value: store[params[0]!] }] : [];
    }),
    "sounds.keys": (data: { job: string }) => { job = data.job; return null; }, "job.tell": true, ...options,
  });
  const app = await open("./App.tsx", { platform, width: 480, height: 480, host: { ...atlas.host, params: { chinese: true, bar } } } as never);
  await app.wait(80);
  const send = async (name: string, data: unknown = null) => { await app.host.send(name, data as never); await app.wait(80); };
  /** 依次对开着的那份说过什么。 */
  const told = () => atlas.calls<{ data: object }>("job.tell").map((one) => one.data);
  return {
    app, atlas, send, told,
    run: (command: string) => send("run", { command, input: null }),
    ended: (why: string) => send("job", { id: job, what: { ended: why } }),
    opened: () => atlas.calls("sounds.keys"), stopped: () => atlas.calls("job.stop").length,
    options: () => JSON.parse(store.options!), icon: () => atlas.calls("menuBar.set").at(-1), menu: () => atlas.calls("menuBar.menu").at(-1)?.items as any[],
  };
}
