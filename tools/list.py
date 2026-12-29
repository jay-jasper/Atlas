#!/usr/bin/env python3
"""从每个工具的 atlas.json 生成 docs/TOOLS.md。加了、删了工具或改了名字和介绍以后运行：tools/list.py"""
import json, pathlib, re

root = pathlib.Path(__file__).resolve().parent.parent
words = (root / "app/locales/app.yml").read_text()
# 类别的名字和先后都跟应用市场一样
categories = re.findall(r"^category\.([\w-]+):\n  zh: (.+)$", words, re.M)
tools = [json.loads(path.read_text()) for path in sorted((root / "tools").glob("*/atlas.json"))]
unknown = {tool["category"] for tool in tools} - {key for key, _ in categories}
assert not unknown, f"没有这些类别：{unknown}"
cell = lambda text: text.replace("|", "\\|").replace("\n", " ")

lines = [
    "# 官方工具一览",
    "",
    f"一共 {len(tools)} 个。这一页由 `tools/list.py` 从各工具的 `atlas.json` 生成，不要手改。",
    "",
    "“系统”写着 Mac、Windows 的，两边都有对应的程序，但 Windows 版还没有在真机上用过。",
]
for key, title in categories:
    mine = [tool for tool in tools if tool["category"] == key]
    if not mine:
        continue
    lines += ["", f"## {title}", "", "| 工具 | 做什么 | 系统 |", "|---|---|---|"]
    for tool in mine:
        systems = "、".join({"macos": "Mac", "windows": "Windows"}[one] for one in tool.get("platforms") or ["macos", "windows"])
        lines.append(f"| [{cell(tool['name']['zh'])}](../tools/{tool['id'].split('.')[1]}/) | {cell(tool['summary']['zh'])} | {systems} |")
(root / "docs/TOOLS.md").write_text("\n".join(lines) + "\n")
print(f"docs/TOOLS.md：{len(tools)} 个工具")
