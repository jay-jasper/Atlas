#!/usr/bin/env python3
"""把 out/review.json 里的事开成 issue。同一件事只开一次。"""

import json
import pathlib
import subprocess

ROOT = pathlib.Path(__file__).resolve().parent


def gh(*args):
    return subprocess.run(["gh", *args], capture_output=True, text=True, check=True).stdout


def main():
    file = ROOT / "out" / "review.json"
    review = json.loads(file.read_text()) if file.exists() else []
    if not review:
        return
    opened = {issue["title"] for issue in json.loads(gh("issue", "list", "--state", "open", "--limit", "500", "--json", "title"))}
    for item in review:
        failed = item.get("failed")
        title = f"{item['id']}：检查没通过" if failed else f"{item['id']} {item['version']}：等官方决定"
        if title in opened or (failed or "").startswith("没查成"):
            continue  # 开过了；或者只是网络断了，下个小时再查
        repo = json.loads((ROOT / "plugins" / f"{item['id']}.json").read_text())["repo"]
        owner = repo.split("/")[0]
        body = f"@{owner}\n\n{failed}\n\n市场里保留旧版本。发一个新版就会重新检查。" if failed else (
            "\n".join(f"- {ask}" for ask in item["asks"]) + f"\n\nhttps://github.com/{repo}\n\n同意就运行 Approve，填 `{item['id']}`。")
        gh("issue", "create", "--title", title, "--body", body)


if __name__ == "__main__":
    main()
