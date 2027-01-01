// 做一件事，返回做了什么；`dry` 只说会做什么。
import { apps, archive, clipboard, files, say, shell, shortcuts, visit, why } from "atlas-sdk";
import { here } from "../shared/paths";
import { endOf, sorted } from "./due";
import type { Then, With } from "./rules";

const last = here.nameOf;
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
  return say(`将 ${last(file)} 移到“${last(into)}”`, `Move ${last(file)} to ${last(into)}`);
}

export async function act(then: Then, given: With, dry: boolean): Promise<string> {
  const text = then.text ?? "";
  const id = (then.app === "{app}" ? given.app : then.app) ?? "";
  const title = async () => (await titled(id)) ?? (then.app === "{app}" && given.name ? given.name : id);
  const file = async () => {
    const [found] = given.file ? await files.info([given.file]) : [];
    if (!found || found.gone) throw new Error(say("文件已不存在", "The file is gone"));
    return found;
  };
  switch (then.kind) {
    case "open": {
      const name = await titled(id);
      if (!name) throw new Error(say(`未安装 ${id}`, `${id} isn’t installed`));
      if (!dry) await apps.open(id);
      return say(`打开 ${name}`, `Open ${name}`);
    }
    case "quit": {
      const name = await title();
      if (!(await isOpen(id))) return say(`${name} 未运行`, `${name} isn’t running`);
      // 客气地退出：没保存的它会自己问，那就还没退
      if (!dry && !(await apps.quit(id))) return say(`已请求退出 ${name}，但它仍在运行`, `Asked ${name} to quit. It’s still open`);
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
      const to = target.includes("://") || target.startsWith("mailto:") || /^[/~]/.test(target) || (here.windows && /^([a-z]:)?\\|^[a-z]:\//i.test(target)) ? target : `https://${target}`;
      if (!dry && !(await visit(to))) throw new Error(say(`无法打开 ${to}`, `Couldn’t open ${to}`));
      return say(`打开 ${to}`, `Open ${to}`);
    }
    case "shortcut": {
      // 按编号认，改了名字也找得到
      const name = (await shortcuts.list()).find((one) => one.id === text)?.name;
      if (!name) throw new Error(say(`“快捷指令”中已没有“${then.title ?? ""}”`, `“${then.title ?? ""}” is no longer in Shortcuts`));
      if (!dry) await shortcuts.run(text, { ...(given.file ? { files: [given.file] } : given.text ? { text: given.text } : {}), seconds: 600 });
      return say(`运行快捷指令“${name}”`, `Run the shortcut “${name}”`);
    }
    case "script": {
      const lines = text.split("\n").filter(Boolean).length;
      if (dry) return say(`运行脚本，共 ${lines} 行`, `Run a script of ${lines} lines`);
      // 触发带来的内容走环境变量，不拼进脚本里
      const { code, out, err } = await shell.script(here.windows ? { text, with: "powershell" } : { text }, { env: { ATLAS_FILE: given.file ?? "", ATLAS_APP: given.app ?? "", ATLAS_TEXT: given.text ?? "" }, seconds: 600 });
      const said = `${out}\n${err}`.trim().split("\n").at(-1)!;
      if (code) throw new Error(said || say(`脚本运行失败（${code}）`, `The script failed (${code})`));
      return said.slice(0, 200) || say("脚本已完成", "Script finished");
    }
    case "move": return place((await file()).path, text, dry);
    case "sort": {
      const one = await file();
      if (one.folder && endOf(one.name) !== "app") return say(`${one.name} 是文件夹，已跳过`, `${one.name} is a folder, so it was skipped`);
      return place(one.path, `${one.path.slice(0, -one.name.length)}${say(...sorted(one.name))}`, dry);
    }
    case "unzip": {
      const { path, name } = await file();
      if (dry) {
        await archive.list(path); // 不是压缩包的，这时就说
        return say(`解压 ${name}`, `Extract ${name}`);
      }
      const { path: to } = await archive.unpack(path);
      return say(`已解压到“${last(to)}”`, `Extracted to ${last(to)}`);
    }
    default: throw new Error(say("无法识别的操作", "Unknown action"));
  }
}
/** 去掉追踪参数以后放回剪贴板。Atlas 自己写的不会再触发自己。 */
export async function copy(text: string, dry: boolean): Promise<string> {
  if (!dry) await clipboard.write({ text });
  return say("已移除跟踪参数", "Tracking removed");
}
