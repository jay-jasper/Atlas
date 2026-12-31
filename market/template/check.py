#!/usr/bin/env python3
"""清单 name 里写的语言，locales/ 里也要有；反过来也一样。别处漏了哪种只提醒，那一句会显示英文。"""

import json
import pathlib
import re
import sys

here = pathlib.Path(__file__).resolve().parent
manifest = json.loads((here / "atlas.json").read_text())
name = manifest["name"]
if not isinstance(name, dict) or "en" not in name:
    sys.exit("atlas.json 的 name 要按语言写，而且要有 en，没有用户那种语言时显示英文")
summary = manifest.get("summary")
if not any(str(text).strip() for text in (summary.values() if isinstance(summary, dict) else [summary or ""])):
    sys.exit("atlas.json 要有 summary：至少用一种语言写一句话介绍，应用市场里给人看")
for one in [manifest, *manifest["commands"]]:
    if wrong := [system for system in one.get("platforms", []) if system not in ("macos", "windows")]:
        sys.exit(f"platforms 只能写 macos、windows，没有 {'、'.join(wrong)}")
wanted = set(name)
for command in manifest["commands"]:
    if command.get("mode") not in ("action", "view", "window"):
        sys.exit(f"命令 {command.get('id')} 的 mode 要是 action（只执行）、view（在面板里）或 window（自己的窗口）")

# 只认 `键:` 下面缩进的 `语言: 文字`，够用，不用装 YAML 的库
lines = [line for file in sorted((here / "locales").glob("*.yml")) for line in file.read_text().splitlines()]
texts, key = {}, None
for line in lines:
    if match := re.match(r"([^\s#:][^:]*):\s*$", line):
        key = texts.setdefault(match[1], set())
    elif key is not None and (match := re.match(r"\s+([A-Za-z]{2,3}(?:-[A-Za-z0-9]+)*):\s", line)):
        key.add(match[1])
found = set().union(*texts.values()) if texts else set()
if texts and found != wanted:
    sys.exit(f"语言对不上：atlas.json 的 name 有 {sorted(wanted)}，locales/ 有 {sorted(found)}")


def walk(value, where):
    if isinstance(value, dict):
        if "en" in value and all(isinstance(text, (str, list)) for text in value.values()):
            yield where, set(value)
        else:
            for name, inner in value.items():
                yield from walk(inner, f"{where}.{name}" if where else name)
    elif isinstance(value, list):
        for n, inner in enumerate(value):
            yield from walk(inner, f"{where}[{n}]")


for where, has in [*walk(manifest, ""), *((f"locales {key}", has) for key, has in texts.items())]:
    if missing := wanted - has:
        print(f"提醒：{where} 没有 {', '.join(sorted(missing))}，会显示英文", file=sys.stderr)
