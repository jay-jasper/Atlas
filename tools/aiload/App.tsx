import { List, program, say, searchText, toast, tool } from "atlas-sdk";
import { cleanup, signal } from "nsh";
import { sizeText } from "../shared/units";

interface Model {
  from: string;
  id: string;
  size: number;
  gpu: number;
  until: string;
  can: boolean;
}
/** 什么时候自己卸载。设成一直留着的，时间会是很多年以后。 */
function leaves(model: Model): string {
  const at = Date.parse(model.until.replace(/(\.\d{3})\d+/, "$1"));
  if (Number.isNaN(at)) return "";
  const minutes = Math.round((at - Date.now()) / 60_000);
  return minutes > 60 * 24 * 365 ? say("一直留着", "stays loaded") : say(`${Math.max(minutes, 0)} 分钟后自己卸载`, `unloads in ${Math.max(minutes, 0)} min`);
}
function Models() {
  const found = signal<{ models: Model[]; open: string[] } | null>(null);
  const load = async () => found.set(await program.json("aiload", ["models"], { seconds: 10 }));
  void load();
  const timer = setInterval(() => void load(), 5000);
  cleanup(() => clearInterval(timer));
  const unload = async (model: Model) => {
    await program.json("aiload", ["unload", model.from, model.id], { seconds: 30 });
    await load();
    toast(say(`已卸载 ${model.id}`, `Unloaded ${model.id}`));
  };
  const all = () => found()?.models ?? [];
  return (
    <List
      items={all().filter((m) => m.id.toLowerCase().includes(searchText().trim().toLowerCase()))}
      loading={found() === null}
      id={(m) => `${m.from} ${m.id}`}
      title={(m) => m.id}
      detail={(m) => [m.size ? sizeText(m.size, 1024) : say("它没说占多少内存", "memory not reported"), m.size && m.gpu < m.size ? say(`显存里 ${Math.round((100 * m.gpu) / m.size)}%`, `${Math.round((100 * m.gpu) / m.size)}% on GPU`) : "", leaves(m)].filter(Boolean).join("，")}
      selectFirst={searchText() !== ""}
      placeholder={say("找一个模型", "Find a model")}
      status={all().length ? say(`一共占 ${sizeText(all().reduce((sum, m) => sum + m.size, 0), 1024)}`, `${sizeText(all().reduce((sum, m) => sum + m.size, 0), 1024)} in total`) : ""}
      empty={found() === null ? "" : found()!.open.length ? say(`${found()!.open.join("、")} 开着，没有加载模型`, `${found()!.open.join(" and ")} is running with no model loaded`) : say("没有找到开着的 Ollama 或 LM Studio", "Ollama or LM Studio isn’t running")}
      actions={(m) => (m.can ? [{ title: say("卸载", "Unload"), run: () => unload(m) }] : [])}
      always={all().filter((m) => m.can).length > 1 ? [{ title: say("全部卸载", "Unload all"), run: async () => { for (const m of all().filter((x) => x.can)) await unload(m); } }] : []}
    />
  );
}
tool({ models: { view: () => <Models /> } });
