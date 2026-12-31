import { AtlasError, clipboard, insert, List, messages, notify, say, searchText, setProblem, setting, system, type TextCode, toast, tool } from "atlas-sdk";
import { effect, signal } from "nsh";

const allow = () => system.guide("disk");
const needs = () => say("要在系统设置的“完全磁盘访问权限”里允许 Atlas，才读得到短信", "Allow Atlas under Full Disk Access in System Settings so it can read your messages");
const isLocked = (error: unknown) => error instanceof AtlasError && error.code === "system";
const copy = async ({ code }: TextCode) => {
  await clipboard.write({ text: code, secret: true });
  toast(say("已复制，剪贴板历史不会记下来", "Copied. It stays out of clipboard history"));
};

function Show() {
  const all = signal<TextCode[] | null>(null);
  const locked = signal(false);
  const problem = signal("");
  const load = async () => {
    try {
      all.set(await messages.codes());
      locked.set(false);
      problem.set("");
    } catch (error) {
      all.set([]);
      locked.set(isLocked(error));
      problem.set((error as Error).message);
    }
  };
  void load();
  const ago = (at: number) => {
    const minutes = Math.floor((Date.now() - at) / 60_000);
    return minutes < 1 ? say("刚刚", "Just now") : minutes < 60 ? say(`${minutes} 分钟前`, `${minutes} min ago`) : new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  };
  return (
    <List
      items={(all() ?? []).filter((one) => `${one.code} ${one.from}`.toLowerCase().includes(searchText().trim().toLowerCase()))}
      loading={all() === null}
      id={(one) => one.id}
      title={(one) => one.code}
      detail={(one) => [one.from, ago(one.at)].filter(Boolean).join("  ")}
      selectFirst={searchText().trim() !== ""}
      placeholder={say("找验证码、号码", "Find a code or number")}
      status={all() && !problem() ? say("过去 24 小时", "Last 24 hours") : ""}
      empty={all() === null ? "" : locked() ? needs() : problem() ? problem() : searchText().trim() ? say("没有找到", "Nothing found") : say("过去 24 小时没有收到短信验证码。iPhone 上要打开“短信转发”", "No codes in the last 24 hours. Text Message Forwarding has to be on in your iPhone’s settings")}
      actions={(one) => [
        { title: say("填入", "Fill in"), run: () => insert({ text: one.code, secret: true, restore: true }) },
        { title: say("复制", "Copy"), shortcut: "shift+enter", run: () => copy(one) },
      ]}
      always={[...(locked() ? [{ title: say("打开“完全磁盘访问权限”", "Open Full Disk Access"), run: allow }] : []), { title: say("再读一遍", "Read again"), shortcut: "mod+r", run: load }]}
    />
  );
}
async function paste() {
  try {
    const [one] = await messages.codes(10);
    if (one) await insert({ text: one.code, secret: true, restore: true });
    else toast(say("过去 10 分钟没有收到短信验证码", "No code has arrived in the last 10 minutes"), true);
  } catch (error) {
    if (!isLocked(error)) throw error;
    toast(needs(), true);
    await allow();
  }
}
async function arrived({ code, from }: TextCode) {
  await clipboard.write({ text: code, secret: true });
  await notify({ id: "code", title: say("验证码复制好了", "Code copied"), body: from ? say(`来自 ${from}，可以粘贴了`, `From ${from}. Ready to paste`) : undefined, silent: true });
}
tool({ paste: { run: paste }, list: { view: () => <Show /> } }, () => {
  let listening: Promise<() => void> | undefined;
  const stop = () => {
    void listening?.then((off) => off(), () => {});
    listening = undefined;
    setProblem(null);
  };
  const start = () => {
    const mine = messages.onCode(
      (code) => void arrived(code).catch((error: Error) => toast(error.message, true)),
      (locked) => {
        if (locked) toast(needs(), true);
        setProblem(locked ? needs() : null);
      },
      // 能力程序连着崩了几次才会到这里：写在工具卡上，关掉再打开就会重来
      () => {
        if (listening !== mine) return;
        listening = undefined;
        setProblem(say("没法接着听新短信了。把“一收到就复制好”关掉再打开试试", "Stopped listening for new messages. Turn “Copy codes as they arrive” off and on again"));
      },
    );
    listening = mine;
    mine.catch((error: Error) => {
      if (listening !== mine) return;
      listening = undefined;
      setProblem(error.message);
    });
  };
  effect(() => {
    const on = setting<boolean>("auto") === true;
    if (on && !listening) start();
    else if (!on && listening) stop();
  });
});
