// `atlas://run/<工具>/<命令>?text=…&file=…&file=…`：右键菜单、脚本、别的应用用它打开一条命令。

export interface Link {
  id: string;
  input: { text?: string; files?: string[] } | null;
}
export function parseLink(url: string): Link | null {
  let found: URL;
  try {
    found = new URL(url);
  } catch {
    return null;
  }
  const [tool, ...command] = found.pathname.split("/").filter(Boolean).map(decodeURIComponent);
  if (found.protocol !== "atlas:" || found.host !== "run" || !tool || !command.length) return null;
  const [text, files] = [found.searchParams.get("text") ?? undefined, found.searchParams.getAll("file").filter((path) => /^(\/|[a-z]:[\\/]|\\\\)/i.test(path))];
  return { id: `${tool}/${command.join("/")}`, input: text !== undefined || files.length ? { text, files: files.length ? files : undefined } : null };
}
