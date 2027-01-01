import { abilities, ask, AtlasError, Button, Choices, colors, commands, copyText, Field, files, Form, insert, type Input, type Job, List, menuBar, openCommand, say, searchText, selection, setChrome, shell, type ShellDone, TextField, toast, tool } from "atlas-sdk";
import { effect, platform, resource, Scroll, signal, Text, untracked, View } from "nsh";
import { saved } from "../shared/saved";
import { barNow, type Beside, byUse, firstLine, fitsBar, menuOf } from "./bar";
import { Glance } from "./Glance";
import { offer, valuesOf } from "./offer";
import { byName, fresh, type Header, idOf, plain, readHeader } from "./header";

interface Script extends Header { id: string; path: string; name: string; hash: string }
/** 用户另外加的文件夹。 */
const folders = saved<string[]>("folders", []);
/** 看过、答应运行的是哪一版。改过就要再看。 */
const trusted = saved<Record<string, string>>("trusted", {});
/** 用户说了 AI 也能用的，按路径。 */
const lent = saved<string[]>("lent", []);
const registered = saved<Record<string, string>>("registered", {});
/** 每个跑过几次，按路径。 */
const uses = saved<Record<string, number>>("uses", {});
/** 写在菜单栏图标旁的那个。 */
const beside = saved<Beside | null>("beside", null);
const all = signal<Script[] | null>(null);
const often = () => byUse(all() ?? [], uses());
const windows = platform.os === "windows";
/** 自己的脚本放在这里。 */
const MINE = "~/Atlas Scripts";
const KINDS = windows ? ["ps1", "bat", "cmd", "sh", "bash", "py", "rb", "js", "mjs", "ts", "pl", "php", "lua"] : ["sh", "bash", "zsh", "fish", "py", "rb", "js", "mjs", "ts", "pl", "php", "swift", "applescript", "scpt", "lua", "command"];
const edit = (path: string) => files.launch(path, "text-editor");
async function load(): Promise<Script[]> {
  // 文件夹没了、还没建的，就当它是空的
  const inside = async (folder: string) => {
    const found = await files.list(folder).catch((error: AtlasError) => { if (error.code === "gone") return []; throw error; });
    return found.filter((one) => !one.folder && one.size < 2_000_000 && !one.name.includes(".template.") && KINDS.includes(one.name.split(".").at(-1)!.toLowerCase())).sort((a, b) => byName(a.name, b.name));
  };
  const found = (await Promise.all([MINE, ...(await folders.ready)].map(inside))).flat();
  const read = await Promise.all(found.map((one) => files.readSeen(one.path).catch(() => null)));
  const list = found.flatMap(({ path, name }, n) => (read[n] ? [{ ...readHeader(read[n].text.slice(0, 6000), name), path, name, hash: read[n].sha256, id: idOf(path) }] : []));
  all.set(list);
  return list;
}
/** 每个脚本也是一条命令。只有用户刚用过工具时才能登记，所以打开列表时做。 */
async function register(list: Script[]): Promise<void> {
  const [before, now] = [await registered.ready, { } as Record<string, string>];
  for (const one of list.slice(0, 100)) {
    const inline = one.arguments.map((a, n) => ({ id: `a${n}`, title: a.placeholder || say(`第 ${n + 1} 项`, `Value ${n + 1}`), secret: a.type === "password", options: a.options }));
    now[one.id] = one.title + JSON.stringify(inline);
    if (before[one.id] !== now[one.id]) await commands.save({ id: one.id, title: one.title, arguments: inline, keywords: [one.package, one.name].filter(Boolean), icon: "assets/list.svg" });
  }
  for (const id of Object.keys(before)) if (!now[id]) await commands.delete(id);
  if (JSON.stringify(before) !== JSON.stringify(now)) await registered.set(now);
  await lend(list).catch((error: unknown) => console.warn(String(error)));
}
/** 把答应给 AI 的几个报给 Atlas。改了名字、说明和参数的，Atlas 会自动关掉，等用户再打开。 */
async function lend(list: Script[]): Promise<void> {
  const paths = await lent.ready;
  if (!paths.length && !lentOnce) return;
  lentOnce = true;
  if (!(await abilities.set(list.filter((one) => paths.includes(one.path)).map(offer)))) throw new Error(say("未能提供给 AI，请重试", "Couldn’t make it available to AI. Try again"));
}
let lentOnce = false;
/** Atlas 一个工具最多收这么多项。 */
const MOST_LENT = 12;
async function setLent(script: Script, on: boolean): Promise<void> {
  // 先看过内容，不然 AI 要用时也跑不了
  if (on && (await trusted.ready)[script.path] !== script.hash) return void openCommand("review", { id: script.id });
  const before = await lent.ready;
  if (on && before.filter((path) => all()?.some((one) => one.path === path)).length >= MOST_LENT) throw new Error(say(`最多允许 AI 使用 ${MOST_LENT} 个脚本，请先移除一个`, `AI can use up to ${MOST_LENT} scripts. Remove one first`));
  await lent.set([...before.filter((path) => path !== script.path), ...(on ? [script.path] : [])]);
  lentOnce = true;
  try {
    await lend(all() ?? (await load()));
  } catch (error) {
    await lent.set(before);
    throw error;
  }
  toast(on ? say("已添加，还需在 Atlas 的“AI”页面开启", "Added. Now turn it on on the AI page in Atlas") : say("AI 已无法使用此脚本", "AI can no longer use this script"));
}
abilities({}, async (id, input, run) => {
  const paths = await lent.ready;
  const script = (await load()).find((one) => one.id === id && paths.includes(one.path));
  if (!script) throw new Error("This script is gone.");
  if ((await trusted.ready)[script.path] !== script.hash) throw new Error("This script has changed. Ask the user to look it over in Atlas Scripts first.");
  // 不走 `execute`：那里一次只跑一个，会把用户正在跑的停掉
  let [out, err] = ["", ""];
  const mine = shell.script({ file: script.path, sha256: script.hash }, {
    args: valuesOf(script, input), folder: script.folder, input: "", env: { ATLAS_SELECTION: "", ATLAS_FILES: "", RAYCAST: "0" },
    onOut(piece, error) { if (error) err = (err + piece).slice(-10_000); else out = (out + piece).slice(-50_000); },
  });
  run.onStop(mine.stop);
  const { code } = await mine;
  return { code, output: plain(out), ...(err && { errors: plain(err) }) };
});

interface Going { script: Script; out: string; done?: number; problem?: string }
const going = signal<Going | null>(null);
let running: Job<ShellDone> | undefined;
const stop = () => running?.stop();
/** 跑一次，等它完，边跑边给界面看。 */
async function execute(script: Script, given: string[], input: { text?: string; files?: string[] }): Promise<{ code: number; out: string; err: string }> {
  running?.stop();
  await running?.catch(() => {});
  going.set({ script, out: "" });
  let [out, err] = ["", ""];
  const text = input.text ?? "";
  const mine = shell.script({ file: script.path, sha256: script.hash }, {
    args: given.map((v, n) => (script.arguments[n]?.encoded ? encodeURIComponent(v) : v)), folder: script.folder, input: text,
    env: { ATLAS_SELECTION: text, ATLAS_FILES: (input.files ?? []).join("\n"), RAYCAST: "0" },
    onOut(piece, error) {
      if (error) err = (err + piece).slice(-100_000);
      else out = (out + piece).slice(-400_000);
      going.update((g) => g && { ...g, out: plain((g.out + piece).slice(-400_000)) });
    },
  });
  running = mine;
  try {
    const { code } = await mine;
    going.update((g) => g && { ...g, done: code });
    await keepLine(script, code === 0 ? { text: firstLine(plain(out)) } : { text: "", failed: code === -1 ? say("已停止", "Stopped") : lastLine(plain(err)) || lastLine(plain(out)) || say(`出错（${code}）`, `Failed (${code})`) });
    return { code, out: plain(out), err: plain(err) };
  } catch (error) {
    const missing = error instanceof AtlasError && error.code === "gone" && !error.detail.includes("/");
    const problem = missing ? say(`这台电脑上没有 ${error.detail}`, `${error.detail} isn’t installed`) : (error as Error).message;
    going.update((g) => g && { ...g, problem });
    await keepLine(script, { text: "", failed: problem });
    throw new Error(problem);
  } finally {
    if (running === mine) running = undefined;
  }
}
const lastLine = (text: string) => text.trim().split("\n").at(-1) ?? "";
/** 写在图标旁的那个跑过了，换成新的。 */
async function keepLine(script: Script, next: Pick<Beside, "text" | "failed">): Promise<void> {
  if ((await beside.ready)?.path === script.path) await beside.set({ path: script.path, title: script.title, at: Date.now(), ...next });
}
/** 再跑一次图标旁的那个，只换图标旁的字，不弹结果。 */
async function renew(): Promise<void> {
  const now = await beside.ready;
  if (!now) throw new Error(say("还没有选择要显示的脚本。在脚本列表里选中一个，再选“在菜单栏显示输出”", "No script is chosen yet. Select one in the list, then choose “Show output in the menu bar”"));
  if (running) return;
  const one = (await load()).find((script) => script.path === now.path);
  if (!one) return beside.set({ ...now, text: "", at: Date.now(), failed: say("脚本文件已不存在", "The script file is gone") });
  if ((await trusted.ready)[one.path] !== one.hash) return void openCommand("review", { id: one.id });
  await execute(one, one.arguments.map(() => ""), {}).catch(() => {}); // 没成的写在图标上
}
async function setBeside(script: Script | null): Promise<void> {
  await beside.ready;
  await beside.set(script && { path: script.path, title: script.title, text: "", at: 0 });
  if (!script) return;
  menuBar.place(true); // 用户自己点的，就是要看到它
  await renew();
}
/** 直接跑：结果按脚本说的给。要填参数、没看过的先打开界面。 */
async function go(script: Script, given?: string[]): Promise<void> {
  if ((await trusted.ready)[script.path] !== script.hash) return void openCommand("review", { id: script.id });
  if (!given && script.arguments.length) return void openCommand("fill", { id: script.id });
  if (script.confirm && (await ask(say(`运行“${script.title}”？`, `Run “${script.title}”?`), [say("运行", "Run"), say("取消", "Cancel")])) !== 0) return;
  await uses.set({ ...(await uses.ready), [script.path]: (uses()[script.path] ?? 0) + 1 });
  // 选中的内容要在面板收起时读，先读再打开结果
  const input = await selection.read().catch(() => ({} as { text?: string; files?: string[] }));
  if (script.output === "show" && script.mode === "fullOutput") {
    openCommand("result");
    await execute(script, given ?? [], input).catch(() => {});
    return;
  }
  const { code, out, err } = await execute(script, given ?? [], input);
  if (code !== 0) throw new Error(lastLine(err) || lastLine(out) || say(`“${script.title}”运行失败（${code}）`, `“${script.title}” failed (${code})`));
  const text = out.replace(/\n$/, "");
  if (script.output === "replace") return void (text && (await insert({ text })));
  if (script.output === "copy") { copyText(text); return toast(say("已复制输出", "Output copied")); }
  toast((script.mode === "silent" ? lastLine(out) : text.trim().slice(0, 200)) || say(`“${script.title}”已完成`, `“${script.title}” finished`));
}

const code = { fontSize: 12, lineHeight: 19, fontFamily: "Menlo, ui-monospace", color: "" };
/** 第一次运行，或者脚本改过：先给看内容。 */
function Review(props: { id?: string }) {
  const script = () => all()?.find((one) => one.id === props.id);
  if (!all()) void load();
  const text = resource(() => script()?.path, (path) => files.readSeen(path));
  const again = () => Boolean(script() && trusted()[script()!.path]);
  const accept = async () => {
    const one = script();
    const seen = text();
    if (!one || !seen) return;
    await trusted.set({ ...trusted(), [one.path]: seen.sha256 });
    await go({ ...one, hash: seen.sha256 });
  };
  effect(() => setChrome({ search: false, title: script()?.title ?? "", actions: text() ? [{ title: say("确认并运行", "Approve and run"), shortcut: "mod+enter", run: accept }, { title: say("在文本编辑中打开", "Open in TextEdit"), run: () => edit(script()!.path) }] : [] }));
  return (
    <View style={{ flex: 1, padding: 20, gap: 12 }}>
      <Text style={{ fontSize: 13, lineHeight: 20, color: colors().text }}>{again() ? say("这个脚本已更改。脚本可以修改你的文件并访问网络，请查看内容后再运行", "This script has changed. Scripts can change your files and use the network, so review it before running") : say("首次运行。脚本可以修改你的文件并访问网络，请查看内容后再运行", "First run. Scripts can change your files and use the network, so review it before running")}</Text>
      <Scroll style={{ flex: 1, borderRadius: 10, backgroundColor: colors().land }}><Text style={{ ...code, color: colors().text, padding: 14 }}>{text()?.text ?? ""}</Text></Scroll>
      <Button title={say("确认并运行", "Approve and run")} onPress={() => void accept().catch((error: Error) => toast(error.message, true))} />
    </View>
  );
}
function Fill(props: { id?: string }) {
  const script = () => all()?.find((one) => one.id === props.id);
  if (!all()) void load();
  const values = signal<string[]>([]);
  const value = (n: number) => values()[n] ?? script()!.arguments[n]!.options[0]?.value ?? "";
  const run = async () => {
    const one = script()!;
    const given = one.arguments.map((_, n) => value(n));
    const missing = one.arguments.findIndex((a, n) => !a.optional && !given[n]);
    if (missing >= 0) throw new Error(say(`请填写“${one.arguments[missing]!.placeholder}”`, `Enter “${one.arguments[missing]!.placeholder}”`));
    await go(one, given);
  };
  effect(() => setChrome({ search: false, title: script()?.title ?? "", actions: [{ title: say("运行", "Run"), shortcut: "mod+enter", run }] }));
  return (
    <If when={script()}>
      {(one) => (
        <Form>
          <Each of={one().arguments.map((_, n) => n)}>
            {(n) => {
              const a = one().arguments[n()]!;
              const label = (a.placeholder || say(`第 ${n() + 1} 项`, `Value ${n() + 1}`)) + (a.optional ? say("（选填）", " (optional)") : "");
              const set = (v: string) => values.set(one().arguments.map((_, i) => (i === n() ? v : value(i))));
              return a.options.length ? <Field label={label}><Choices label={label} value={value(n())} options={a.options} onChange={set} /></Field> : <TextField testID={`value-${n()}`} label={label} value={value(n())} secret={a.type === "password"} autoFocus={n() === 0} onChange={set} />;
            }}
          </Each>
          <Button title={say("运行", "Run")} onPress={() => void run().catch((error: Error) => toast(error.message, true))} />
        </Form>
      )}
    </If>
  );
}
function Result() {
  const state = () => { const g = going(); return !g ? "" : g.problem ?? (g.done === undefined ? say("正在运行", "Running") : g.done === 0 ? say("已完成", "Finished") : g.done === -1 ? say("已停止", "Stopped") : say(`运行失败（${g.done}）`, `Failed (${g.done})`)); };
  effect(() => setChrome({
    search: false, title: going()?.script.title ?? say("脚本输出", "Script output"), status: state(),
    actions: [
      ...(going()?.done === undefined && going() && !going()!.problem ? [{ title: say("停止", "Stop"), shortcut: "mod+.", run: stop }] : []),
      ...(going()?.out ? [{ title: say("复制输出", "Copy output"), shortcut: "mod+enter", run: () => { copyText(going()!.out.replace(/\n$/, "")); toast(say("已复制", "Copied")); } }] : []),
      ...(going() ? [{ title: say("重新运行", "Run again"), shortcut: "mod+r", run: () => go(going()!.script) }] : []),
    ],
  }));
  return <Scroll style={{ flex: 1 }}><Text style={{ ...code, fontSize: 13, lineHeight: 20, color: colors().text, padding: 20 }}>{going()?.problem ?? (going()?.out || (going()?.done === undefined ? "" : say("没有输出", "No output")))}</Text></Scroll>;
}
function New() {
  const name = signal("");
  const make = async () => {
    if (!name().trim()) throw new Error(say("请输入名称", "Enter a name"));
    await files.makeDir(MINE);
    const { file, text } = fresh(name().trim(), windows);
    const path = await files.write(`${MINE}/${file}`, text, { fresh: true });
    // 自己刚建的，内容就是模板，不用再看一遍；改了以后还是会给看
    await edit(path);
    await register(await load());
    toast(say("已新建，在文本编辑中写好后即可运行", "Created. Write it in TextEdit, then run it here"));
    openCommand("list");
  };
  effect(() => setChrome({ search: false, title: say("新建脚本", "New script"), unsaved: Boolean(name()), actions: [{ title: say("新建", "Create"), shortcut: "mod+enter", run: make }] }));
  return (
    <Form>
      <TextField testID="name" label={say("名称", "Name")} value={name()} autoFocus onChange={(v) => name.set(v)} />
      <Button title={say("新建并打开", "Create and open")} onPress={() => void make().catch((error: Error) => toast(error.message, true))} />
    </Form>
  );
}
function All() {
  void load().then(register);
  const shown = () => { const wanted = searchText().trim().toLowerCase(); return (all() ?? []).filter((one) => `${one.title} ${one.name} ${one.package} ${one.description}`.toLowerCase().includes(wanted)); };
  return (
    <List
      items={shown()}
      id={(one) => one.id}
      title={(one) => one.title}
      detail={(one) => [one.package, one.description || one.name].filter(Boolean).join("  ")}
      selectFirst={searchText() !== ""}
      placeholder={say("搜索脚本", "Search scripts")}
      empty={all() ? (searchText() ? say("没有找到", "Nothing found") : say("还没有脚本。按 ⌘N 新建，或将写好的脚本放入脚本文件夹", "No scripts yet. Press ⌘N to create one, or put yours in the scripts folder")) : ""}
      actions={(one) => [
        { title: say("运行", "Run"), run: () => go(one) },
        { title: say("编辑", "Edit"), shortcut: "mod+enter", run: () => edit(one.path) },
        { title: say("查看内容", "Show contents"), run: () => openCommand("review", { id: one.id }) },
        ...(beside()?.path === one.path ? [{ title: say("不在菜单栏显示输出", "Stop showing output in the menu bar"), run: () => setBeside(null) }] : fitsBar(one) ? [{ title: say("在菜单栏显示输出", "Show output in the menu bar"), run: () => setBeside(one) }] : []),
        // 密码不能让 AI 填
        ...(one.arguments.some((a) => a.type === "password") ? [] : [lent().includes(one.path) ? { title: say("不再允许 AI 使用", "Stop AI from using it"), run: () => setLent(one, false) } : { title: say("允许 AI 使用", "Let AI use it"), run: () => setLent(one, true) }]),
      ]}
      always={[
        { title: say("新建", "New"), shortcut: "mod+n", run: () => openCommand("new") },
        { title: say("打开脚本文件夹", "Open scripts folder"), shortcut: "mod+o", run: async () => { await files.launch(await files.makeDir(MINE)); } },
        { title: say("添加文件夹，例如 Raycast 的脚本文件夹…", "Add folder, such as Raycast’s…"), run: async () => {
          const [folder] = await files.pick({ folders: true, files: false });
          if (!folder || folders().includes(folder)) return;
          await folders.set([...folders(), folder]);
          await register(await load());
        } },
        ...folders().map((folder) => ({ title: say(`移除文件夹“${folder.split("/").at(-1)}”`, `Remove folder “${folder.split("/").at(-1)}”`), run: async () => { await folders.set(folders().filter((f) => f !== folder)); await register(await load()); } })),
      ]}
    />
  );
}
/** 正在跑的叫什么；没有是空的。 */
const busy = () => { const g = going(); return g && g.done === undefined && !g.problem ? g.script.title : ""; };
menuBar.panel(() => <Glance load={() => load().then(register)} scripts={often()} beside={beside()} running={busy()} run={(one) => go(one)} again={renew} stop={stop} />, { width: 320 });
menuBar.onMiddle(renew);
menuBar.onItem(async (id) => {
  const one = (await load()).find((script) => `run ${script.id}` === id);
  if (!one) throw new Error(say("这个脚本已不存在", "That script is gone"));
  await go(one);
});
function bar(): void {
  effect(() => { if (menuBar.on()) untracked(() => void Promise.all([load(), uses.ready]).catch((error: unknown) => console.warn(String(error)))); });
  effect(() => { if (menuBar.on() && all()) menuBar.menu(menuOf(often())); });
  // 读好以前不能画：会把图标旁留着的字盖掉
  void beside.ready.then(() => effect(() => { if (menuBar.on()) void menuBar.set(barNow(beside(), busy() !== "")); }), (error: unknown) => console.warn(String(error)));
}
tool(
  { list: { view: () => <All /> }, new: { view: () => <New /> }, review: { view: (input: Input) => <Review id={input.id} /> }, fill: { view: (input: Input) => <Fill id={input.id} /> }, result: { view: () => <Result /> } },
  bar,
  async (id, { args }) => {
    const one = (await load()).find((script) => script.id === id);
    const given = one?.arguments.map((_, n) => args?.[`a${n}`] ?? "") ?? [];
    // 该填的没填全，就打开表单
    if (one) await go(one, one.arguments.every((a, n) => a.optional || given[n]) ? given : undefined);
    else throw new Error(say("这个脚本已不存在", "That script is gone"));
  },
);
