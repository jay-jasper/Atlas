// 做一件事，返回做了什么；`dry` 只说会做什么。
import { apps, archive, clipboard, files, say, shell, visit, why } from "atlas-sdk";
import { endOf, sorted } from "./due";
import type { Then, With } from "./rules";

const last = (path: string) => path.replace(/\/+$/, "").split("/").at(-1)!;
let known: ReturnType<typeof apps.all> | undefined;
/** 应用叫什么；没装的是 `undefined`。刚装的，名单里没有，再问一次。 */
async function titled(id: string): Promise<string | undefined> {
  const find = async () => (await (known ??= apps.all())).find((app) => app.id === id)?.name;
  try {
    return (await find()) ?? ((known = undefined), await find());
  } catch (error) {
    known = undefined;
    throw error;
  }
}
const isOpen = async (id: string) => (await apps.running({ all: true })).some((app) => app.id === id);
async function place(file: string, into: string, dry: boolean): Promise<string> {
  if (!dry) {
    const { failed } = await files.move([{ from: file, into }]);
    if (failed[0]) throw new Error(why(failed[0].why));
  }
  return say(`${last(file)} 放进“${last(into)}”`, `${last(file)} into ${last(into)}`);
}
export const shortcuts = async () => (await shell.run("shortcutList", {}, { seconds: 20 })).out.split("\n").filter(Boolean);

export async function act(then: Then, given: With, dry: boolean): Promise<string> {
  const text = then.text ?? "";
  const id = (then.app === "{app}" ? given.app : then.app) ?? "";
  const title = async () => (await titled(id)) ?? (then.app === "{app}" && given.name ? given.name : id);
  const file = async () => {
    const [found] = given.file ? await files.info([given.file]) : [];
    if (!found || found.gone) throw new Error(say("文件已经不在了", "The file is gone"));
    return found;
  };
  switch (then.kind) {
    case "open": {
      const name = await titled(id);
      if (!name) throw new Error(say(`没装 ${id}`, `${id} isn’t installed`));
      if (!dry) await apps.open(id);
      return say(`打开 ${name}`, `Open ${name}`);
    }
    case "quit": {
      const name = await title();
      if (!(await isOpen(id))) return say(`${name} 没开着`, `${name} isn’t running`);
      // 客气地退出：没保存的它会自己问，那就还没退
      if (!dry && !(await apps.quit(id))) return say(`请 ${name} 退出了，它还没退`, `Asked ${name} to quit. It’s still open`);
      return say(`退出 ${name}`, `Quit ${name}`);
    }
    case "hide": {
      if (!dry) await apps.hide(id);
      const name = await title();
      return say(`隐藏 ${name}`, `Hide ${name}`);
    }
    case "url": {
      // 填进网址里的先编码，填不出别的东西来
      const target = text.trim().replaceAll("{text}", encodeURIComponent(given.text ?? "")).replaceAll("{file}", given.file ?? "");
      const to = target.includes("://") || target.startsWith("mailto:") || /^[/~]/.test(target) ? target : `https://${target}`;
      if (!dry && !(await visit(to))) throw new Error(say(`打不开 ${to}`, `Couldn’t open ${to}`));
      return say(`打开 ${to}`, `Open ${to}`);
    }
    case "shortcut": {
      if (!(await shortcuts()).includes(text)) throw new Error(say(`没有叫“${text}”的快捷指令`, `There’s no shortcut named “${text}”`));
      if (!dry) {
        const { code, err } = await (given.file ? shell.run("shortcutWith", { name: text, file: given.file }, { seconds: 600 }) : shell.run("shortcut", { name: text }, { seconds: 600 }));
        if (code) throw new Error(err.trim() || say(`快捷指令“${text}”出错了`, `The shortcut “${text}” failed`));
      }
      return say(`运行快捷指令“${text}”`, `Run the shortcut “${text}”`);
    }
    case "script": {
      const lines = text.split("\n").filter(Boolean).length;
      if (dry) return say(`运行脚本，共 ${lines} 行`, `Run a script of ${lines} lines`);
      // 触发带来的内容走环境变量，不拼进脚本里
      const { code, out, err } = await shell.script({ text }, { env: { ATLAS_FILE: given.file ?? "", ATLAS_APP: given.app ?? "", ATLAS_TEXT: given.text ?? "" }, seconds: 600 });
      const said = `${out}\n${err}`.trim().split("\n").at(-1)!;
      if (code) throw new Error(said || say(`脚本出错（${code}）`, `The script failed (${code})`));
      return said.slice(0, 200) || say("脚本做完了", "Script finished");
    }
    case "move": return place((await file()).path, text, dry);
    case "sort": {
      const one = await file();
      if (one.folder && endOf(one.name) !== "app") return say(`${one.name} 是文件夹，不动`, `${one.name} is a folder. Left alone`);
      return place(one.path, `${one.path.slice(0, -one.name.length)}${say(...sorted(one.name))}`, dry);
    }
    case "unzip": {
      const { path, name } = await file();
      if (dry) {
        await archive.list(path); // 不是压缩包的，这时就说
        return say(`解开 ${name}`, `Unpack ${name}`);
      }
      const { path: to } = await archive.unpack(path);
      return say(`解开到“${last(to)}”`, `Unpacked to ${last(to)}`);
    }
    default: throw new Error(say("不认识这件事", "Unknown action"));
  }
}
/** 去掉追踪参数以后放回剪贴板。Atlas 自己写的不会再触发自己。 */
export async function copy(text: string, dry: boolean): Promise<string> {
  if (!dry) await clipboard.write({ text });
  return say("去掉了追踪参数", "Tracking removed");
}
