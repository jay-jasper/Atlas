import { type Action, ask, Button, clipboard, colors, db, files as dialogs, Form, insert, List, openCommand, release, say, screen, searchText, setChrome, TextField, toast, tool, vision, working } from "atlas-sdk";
import { cleanup, effect, Image, resource, signal, Text, View } from "nsh";
import { type Account, account, code, link, lock, locked, read, readFile, unlock } from "./codes";

interface Row extends Account {
  id: string;
}
// 一个账号一行，加新的只插入，绝不重写整张表。读不出来就停在那里报错。
const ready = db.run([{ sql: "CREATE TABLE IF NOT EXISTS accounts (id TEXT PRIMARY KEY, issuer TEXT NOT NULL, name TEXT NOT NULL, secret TEXT NOT NULL, algorithm TEXT NOT NULL, digits INTEGER NOT NULL, period INTEGER NOT NULL, counter INTEGER NOT NULL, used INTEGER NOT NULL DEFAULT 0)" }]);
const round = signal(0);
async function all(): Promise<Row[]> {
  await ready;
  return (await db.query<Record<string, unknown>>("SELECT * FROM accounts ORDER BY used DESC, issuer COLLATE NOCASE, name COLLATE NOCASE")) as unknown as Row[];
}
async function add(fresh: Account[]): Promise<void> {
  const have = new Set((await all()).map((a) => `${a.secret} ${a.issuer} ${a.name}`));
  const rows = fresh.filter((a) => !have.has(`${a.secret} ${a.issuer} ${a.name}`));
  await db.run(rows.map((a) => ({ sql: "INSERT INTO accounts (id, issuer, name, secret, algorithm, digits, period, counter) VALUES (?, ?, ?, ?, ?, ?, ?, ?)", params: [crypto.randomUUID(), a.issuer, a.name, a.secret, a.algorithm, a.digits, a.period, a.counter] })));
  round.update((n) => n + 1);
  toast(rows.length ? say(`已添加 ${rows.length} 个账号`, `Added ${rows.length} ${rows.length === 1 ? "account" : "accounts"}`) : say("这些账号已存在", "These accounts already exist"));
}
const titleOf = (a: Account) => a.issuer || a.name || say("未命名", "Unnamed");
const spaced = (value: string) => (value.length === 6 ? `${value.slice(0, 3)} ${value.slice(3)}` : value.length === 8 ? `${value.slice(0, 4)} ${value.slice(4)}` : value);
/** 现在的码；按次数的先往后数一次再给。 */
async function take(row: Row): Promise<string> {
  let now: Account = row;
  if (!row.period) {
    now = { ...row, counter: Number(row.counter) + 1 };
    await db.run([{ sql: "UPDATE accounts SET counter = counter + 1 WHERE id = ?", params: [row.id] }]);
  }
  await db.run([{ sql: "UPDATE accounts SET used = ? WHERE id = ?", params: [Date.now(), row.id] }]);
  const value = await code(now, Date.now());
  if (!row.period) round.update((n) => n + 1);
  return value;
}
async function scan(): Promise<void> {
  const shot = await screen.pick();
  if (shot) await accept(await vision.codes(shot).finally(() => release(shot)));
}
async function accept(found: string[]): Promise<void> {
  const good: Account[] = [];
  let more = 0;
  for (const one of found) try { const got = read(one); good.push(...got.accounts); if (got.parts && got.parts > 1) more = got.parts; } catch { /* 别的二维码 */ }
  if (!good.length) return toast(found.length ? say("这不是验证码的二维码", "That QR code isn’t for verification codes") : say("没有识别到二维码。请确保二维码完整可见，且不要太小。", "No QR code found. Make sure all of it is visible and not too small."), true);
  await add(good);
  if (more) toast(say(`这次导出共有 ${more} 个二维码，请继续扫描其余的`, `This export has ${more} QR codes. Scan the rest too.`));
  await openCommand("list");
}
async function bring(): Promise<void> {
  const file = await dialogs.open(["json", "txt", "2fas", "atlascodes"]);
  if (!file) return;
  if (locked(file.text)) return openCommand("unlock", { text: file.text });
  try { await add(readFile(file.text)); } catch { toast(say("无法识别这个文件。支持 Atlas 备份、每行一个 otpauth 链接的文本，以及未加密的 Aegis 和 2FAS 备份。", "Couldn’t read this file. Atlas backups, text with one otpauth link per line, and unencrypted Aegis or 2FAS backups are supported."), true); }
}
function All() {
  const rows = resource(() => ({ n: round() }), all);
  const now = signal(Date.now());
  const values = signal<Record<string, string>>({});
  const timer = setInterval(() => now.set(Date.now()), 1000);
  cleanup(() => clearInterval(timer));
  effect(() => {
    const at = now();
    void Promise.all((rows() ?? []).map(async (r) => [r.id, r.period ? await code(r, at) : ""] as const)).then((pairs) => values.set(Object.fromEntries(pairs)), (error: Error) => toast(error.message, true));
  });
  const drop = async (r: Row) => {
    if ((await ask(say(`删除“${titleOf(r)}”？如果没有备份，以后可能无法登录此账号。`, `Delete “${titleOf(r)}”? Without a backup you may be locked out of that account.`), [say("删除", "Delete"), say("取消", "Cancel")])) !== 0) return;
    await db.run([{ sql: "DELETE FROM accounts WHERE id = ?", params: [r.id] }]);
    round.update((n) => n + 1);
  };
  const actions = (r: Row): Action[] => [
    { title: say("复制", "Copy"), run: async () => { await clipboard.write({ text: await take(r), secret: true }); toast(say("已复制，不会记入剪贴板历史", "Copied. It stays out of clipboard history.")); } },
    { title: say("填入光标处", "Insert at the cursor"), shortcut: "mod+enter", run: async () => { await insert({ text: await take(r), restore: true }); } },
    { title: say("重新命名", "Rename"), run: () => openCommand("edit", { id: r.id }) },
    { title: say("显示二维码，用于转移到手机", "Show QR code to move to your phone"), run: () => openCommand("qr", { id: r.id }) },
    { title: say("删除", "Delete"), shortcut: "mod+backspace", run: () => drop(r) },
  ];
  return (
    <List
      items={(rows() ?? []).filter((r) => `${r.issuer} ${r.name}`.toLowerCase().includes(searchText().trim().toLowerCase()))}
      loading={rows.loading() && !rows()}
      id={(r) => r.id}
      title={(r) => [titleOf(r), r.issuer && r.name].filter(Boolean).join("  ")}
      detail={(r) => (r.period ? `${spaced(values()[r.id] ?? "")}   ${say(`${r.period - (Math.floor(now() / 1000) % r.period)} 秒`, `${r.period - (Math.floor(now() / 1000) % r.period)} s`)}` : say("按回车获取下一个", "Press Return for the next one"))}
      selectFirst={searchText() !== ""}
      placeholder={say("查找账号", "Find an account")}
      empty={rows.error() ? say(`无法读取账号：${(rows.error() as Error).message}`, `Couldn’t read your accounts: ${(rows.error() as Error).message}`) : searchText() ? say("没有找到", "Nothing found") : say("还没有账号。让网页上的二维码显示在屏幕上，然后按 ⌘N 框选。", "No accounts yet. Keep the website’s QR code on screen and press ⌘N to select it.")}
      actions={actions}
      always={[
        { title: say("扫描屏幕上的二维码", "Scan a QR code on screen"), shortcut: "mod+n", run: scan },
        { title: say("手动输入密钥", "Enter a key"), run: () => openCommand("edit") },
        { title: say("从文件导入", "Import from a file"), run: bring },
        { title: say("加密备份", "Encrypted backup"), run: () => openCommand("backup") },
      ]}
    />
  );
}
function Edit(props: { id?: string }) {
  const form = signal({ issuer: "", name: "", secret: "" });
  if (props.id) void all().then((rows) => { const r = rows.find((one) => one.id === props.id); if (r) form.set({ issuer: r.issuer, name: r.name, secret: "" }); });
  const change = (next: object) => form.set({ ...form(), ...next });
  const store = async () => {
    const f = form();
    if (props.id) await db.run([{ sql: "UPDATE accounts SET issuer = ?, name = ? WHERE id = ?", params: [f.issuer.trim(), f.name.trim(), props.id] }]).then(() => round.update((n) => n + 1));
    else {
      let fresh: Account[];
      try { fresh = /^otpauth/i.test(f.secret.trim()) ? read(f.secret).accounts : [account(f)]; } catch { return toast(say("密钥无效，只能包含字母 A 到 Z 和数字 2 到 7", "That key isn’t valid. It can contain only letters A to Z and digits 2 to 7."), true); }
      await add(fresh);
    }
    await openCommand("list");
  };
  effect(() => setChrome({ search: false, title: props.id ? say("重新命名", "Rename") : say("添加账号", "Add account"), actions: props.id || form().secret.trim() ? [{ title: say("保存", "Save"), shortcut: "mod+s", run: store }] : [] }));
  return (
    <Form>
      <TextField testID="issuer" label={say("服务", "Service")} value={form().issuer} onChange={(issuer) => change({ issuer })} placeholder="GitHub" autoFocus />
      <TextField testID="name" label={say("账号", "Account")} value={form().name} onChange={(name) => change({ name })} />
      <If when={!props.id}><TextField testID="secret" secret label={say("密钥，或以 otpauth 开头的链接", "Key, or a link starting with otpauth")} value={form().secret} onChange={(secret) => change({ secret })} /></If>
    </Form>
  );
}
function Qr(props: { id: string }) {
  const image = resource(async () => { const row = (await all()).find((r) => r.id === props.id); return row ? { row, src: await vision.showCode(link(row)) } : null; });
  setChrome({ search: false, title: say("用手机上的验证器扫描", "Scan with your phone’s authenticator") });
  return <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 12 }}><If when={image()}>{(got) => <><Image src={got().src} accessibilityLabel={say("二维码", "QR code")} style={{ width: 240, height: 240, borderRadius: 8 }} /><Text style={{ fontSize: 13, color: colors().sub }}>{say("任何人扫描后都能生成你的验证码，请勿让他人看到", "Anyone who scans this can generate your codes, so keep it private")}</Text></>}</If></View>;
}
function Password(props: { text?: string }) {
  const one = signal("");
  const two = signal("");
  const go = async () => {
    if (props.text) {
      const got = await working(say("正在解锁", "Unlocking"), unlock(props.text, one())).catch(() => null);
      if (!got) return toast(say("密码错误，或文件已损坏", "Wrong password, or the file is damaged"), true);
      await add(got);
      return openCommand("list");
    }
    if (one() !== two()) return toast(say("两次输入的密码不一致", "The passwords don’t match"), true);
    const rows = await all();
    const text = await working(say("正在加密", "Encrypting"), lock(rows, one()));
    if (await dialogs.save(say("验证码备份", "Verification codes") + ".atlascodes", text)) { toast(say(`已备份 ${rows.length} 个账号`, `Backed up ${rows.length} ${rows.length === 1 ? "account" : "accounts"}`)); await openCommand("list"); }
  };
  effect(() => setChrome({ search: false, title: props.text ? say("解锁备份", "Unlock backup") : say("加密备份", "Encrypted backup"), actions: one().length >= (props.text ? 1 : 8) ? [{ title: props.text ? say("解锁并导入", "Unlock and import") : say("加密并保存…", "Encrypt and save…"), shortcut: "mod+s", run: go }] : [] }));
  return (
    <Form>
      <TextField testID="password" secret autoFocus label={say("密码", "Password")} note={props.text ? undefined : say("至少 8 个字符。忘记密码后将无法打开备份，Atlas 也无法恢复。", "At least 8 characters. If you forget it, the backup can’t be opened, and Atlas can’t recover it.")} value={one()} onChange={(v) => one.set(v)} />
      <If when={!props.text}><TextField testID="again" secret label={say("再次输入密码", "Repeat password")} value={two()} onChange={(v) => two.set(v)} /></If>
      <Button title={props.text ? say("解锁并导入", "Unlock and import") : say("加密并保存…", "Encrypt and save…")} onPress={() => void go().catch((error: Error) => toast(error.message, true))} />
    </Form>
  );
}
tool({
  list: { view: () => <All /> },
  scan: { run: scan },
  edit: { view: (input) => <Edit id={input.id} /> },
  qr: { view: (input) => <Qr id={input.id ?? ""} /> },
  backup: { view: () => <Password /> },
  unlock: { view: (input) => <Password text={input.text} /> },
  picture: { run: async (input) => { const paths = input.files ?? []; if (!paths.length) return toast(say("请从其他工具发送一张图片到这里", "Send an image here from another tool"), true); await accept((await Promise.all(paths.map((path) => vision.codes(path)))).flat()); } },
});
