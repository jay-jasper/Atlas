import { clipboard, insert, List, notify, program, type Running, say, searchText, setting, toast, tool } from "atlas-sdk";
import { effect, signal } from "nsh";

interface Code {
  id: string;
  code: string;
  from: string;
  at: number;
}
interface Recent {
  /** 没有“完全磁盘访问权限”。 */
  locked: boolean;
  codes: Code[];
}
const allow = () => program.json("smscode", ["allow"]);
const needs = () => say("要在系统设置的“完全磁盘访问权限”里允许 Atlas，才读得到短信", "Allow Atlas under Full Disk Access in System Settings so it can read your messages");
const copy = async ({ code }: Code) => {
  await clipboard.write({ text: code, secret: true });
  toast(say("已复制，剪贴板历史不会记下来", "Copied. It stays out of clipboard history"));
};

function Show() {
  const all = signal<Recent | null>(null);
  const load = async () => all.set(await program.json<Recent>("smscode", ["recent"], { seconds: 30 }));
  void load();
  const ago = (at: number) => {
    const minutes = Math.floor((Date.now() - at) / 60_000);
    return minutes < 1 ? say("刚刚", "Just now") : minutes < 60 ? say(`${minutes} 分钟前`, `${minutes} min ago`) : new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  };
  const locked = () => all()?.locked === true;
  return (
    <List
      items={(all()?.codes ?? []).filter((one) => `${one.code} ${one.from}`.toLowerCase().includes(searchText().trim().toLowerCase()))}
      loading={all() === null}
      id={(one) => one.id}
      title={(one) => one.code}
      detail={(one) => [one.from, ago(one.at)].filter(Boolean).join("  ")}
      selectFirst={searchText().trim() !== ""}
      placeholder={say("找验证码、号码", "Find a code or number")}
      status={all() && !locked() ? say("过去 24 小时", "Last 24 hours") : ""}
      empty={all() === null ? "" : locked() ? needs() : searchText().trim() ? say("没有找到", "Nothing found") : say("过去 24 小时没有收到短信验证码。iPhone 上要打开“短信转发”", "No codes in the last 24 hours. Text Message Forwarding has to be on in your iPhone’s settings")}
      actions={(one) => [
        { title: say("填入", "Fill in"), run: () => insert({ text: one.code, secret: true, restore: true }) },
        { title: say("复制", "Copy"), shortcut: "shift+enter", run: () => copy(one) },
      ]}
      always={[...(locked() ? [{ title: say("打开“完全磁盘访问权限”", "Open Full Disk Access"), run: allow }] : []), { title: say("再读一遍", "Read again"), shortcut: "mod+r", run: load }]}
    />
  );
}
async function paste() {
  const { locked, codes: [one] } = await program.json<Recent>("smscode", ["recent", "10"], { seconds: 30 });
  if (locked) {
    toast(needs(), true);
    await allow();
  } else if (one) await insert({ text: one.code, secret: true, restore: true });
  else toast(say("过去 10 分钟没有收到短信验证码", "No code has arrived in the last 10 minutes"), true);
}
tool({ paste: { run: paste }, list: { view: () => <Show /> } }, () => {
  let helper: Promise<Running> | undefined;
  effect(() => {
    const on = setting<boolean>("auto") === true;
    if (on && !helper) {
      helper = program.start<{ found?: Code; locked?: boolean }>("smscode", ["stay"], {
        async message({ found, locked }) {
          if (locked) toast(needs(), true);
          if (!found) return;
          await clipboard.write({ text: found.code, secret: true });
          await notify({ id: "code", title: say("验证码复制好了", "Code copied"), body: found.from ? say(`来自 ${found.from}，可以粘贴了`, `From ${found.from}. Ready to paste`) : undefined, silent: true });
        },
        keep: true,
      });
    } else if (!on && helper) {
      void helper.then((one) => one.stop());
      helper = undefined;
    }
  });
});
