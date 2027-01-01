#!/usr/bin/env python3
"""atlas-plugins 的机器人：检查工具的安装包，生成 Atlas 读的总表。

    bot.py inspect <编号>...    检查最新版，结果写进 out/<编号>.json，不改仓库。会运行陌生人的代码
    bot.py accept [编号...]     读 out/，能自动收的和写了编号的（官方同意了）写进 state/，其余列在 out/review.json
    bot.py index <文件>         用 state/ 生成 index.json
"""

import base64
import hashlib
import io
import json
import os
import pathlib
import re
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
import zipfile

ROOT = pathlib.Path(__file__).resolve().parent
OUT = ROOT / "out"
KEEP = 5
MAX_BYTES = 100 << 20
MAX_UNPACKED = 300 << 20
OFFICIAL = "jay-jasper/atlas-official-plugins"
CATEGORIES = set(
    "launcher capture recording clipboard-text monitor desktop input files system audio speech ai productivity color developer automation".split()
)
# 从主程序的权限表抄来的，由 Atlas 仓库的 sdk/list.py 生成，不要手改
PERMISSIONS = json.loads((ROOT / "permissions.json").read_text())
ID = re.compile(r"[a-z0-9][a-z0-9-]{0,63}\.[a-z0-9][a-z0-9-]{0,63}")
REPO = re.compile(r"[\w.-]+/[\w.-]+")
VERSION = re.compile(r"\d+\.\d+\.\d+")
SYSTEMS = ("macos", "windows")
EFFECTS = ("read", "add", "change", "send")
FILE = re.compile(r"-(macos|windows|linux)(?:-(aarch64|x86_64))?\.atlasplugin$")


class Refused(Exception):
    """检查不通过，原因给作者看。"""


def need(ok, why):
    if not ok:
        raise Refused(why)


def order(version):
    return [int(part) for part in version.split(".")]


def known(permission):
    host = r"network:[a-z0-9][a-z0-9-]*(\.[a-z0-9][a-z0-9-]*)+"
    folder = r"files\.(read|write):\S+"
    if permission.startswith("shell:"):
        name = permission.removeprefix("shell:")
        plain = re.fullmatch(r"[A-Za-z0-9_+][\w.+-]{0,59}", name, re.ASCII)
        return bool(plain) and re.sub(r"[\d.]+$", "", name.removesuffix(".exe")).lower() not in PERMISSIONS["anything"]
    return permission in PERMISSIONS["Normal"] + PERMISSIONS["Sensitive"] or bool(re.fullmatch(host, permission) or re.fullmatch(folder, permission))


def request(url, accept="application/vnd.github+json"):
    headers = {"Accept": accept, "User-Agent": "atlas-plugins"}
    token = os.environ.get("GITHUB_TOKEN")
    if token and url.startswith("https://api.github.com/"):
        headers["Authorization"] = f"Bearer {token}"
    with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=60) as response:
        data = response.read(MAX_BYTES + 1)
    need(len(data) <= MAX_BYTES, "安装包超过 100 MB")
    return data


def github(path):
    try:
        return json.loads(request(f"https://api.github.com/{path}"))
    except urllib.error.HTTPError as error:
        raise Refused(f"GitHub 上找不到 {path}（{error.code}）") from error


def texts(text):
    """给人看的字：一个字符串，或者按语言写。"""
    return [str(one) for one in (text.values() if isinstance(text, dict) else [text or ""])]


def listing(manifest, package):
    """应用市场里先给人看的：有哪些命令，图标，几套样子，能用在哪。"""
    commands = [c for c in manifest.get("commands", []) if not c.get("hidden")]
    icon = commands[0].get("icon") if commands else None
    drawing = package.read(icon) if icon and icon.endswith(".svg") and icon in package.namelist() else b""
    logo = manifest.get("logo") or ""
    kind = {".svg": "svg+xml", ".png": "png"}.get(pathlib.PurePosixPath(logo).suffix)
    art = package.read(logo) if kind and logo in package.namelist() else b""
    need(not logo or 0 < len(art) < 64_000, "logo 要是包里的 SVG 或 PNG，小于 64 KB")
    has = {
        "window": any(c.get("mode") == "window" for c in manifest.get("commands", [])), "menuBar": "menuBar" in manifest, "widget": "widget" in manifest,
        "results": "results" in manifest, "sync": "sync" in manifest,
    }
    return {
        "logo": f"data:image/{kind};base64,{base64.b64encode(art).decode()}" if art else None,
        "looks": manifest.get("looks", []),
        "has": [name for name, on in has.items() if on],
        "about": manifest.get("about", ""),
        "commands": [{"title": c["title"], "hotkey": c.get("hotkey"), "mode": c.get("mode", "action"), "platforms": c.get("platforms", [])} for c in commands[:60]],
        "icon": f"data:image/svg+xml;base64,{base64.b64encode(drawing).decode()}" if 0 < len(drawing) < 28_000 else None,
    }


def pictures(manifest, package, base):
    """截图不放进总表，写它在作者仓库里的地址。"""
    paths = manifest.get("pictures", [])
    need(len(paths) <= 6 and all(re.search(r"\.(png|jpe?g)$", path) and path in package.namelist() for path in paths), "pictures 最多 6 张，要是包里的 PNG 或 JPEG")
    need(all(package.getinfo(path).file_size < 2 << 20 for path in paths), "截图每张要小于 2 MB")
    return [base + urllib.parse.quote(path) for path in paths]


def place_of(name):
    """看文件名，这个包给哪个系统。没写系统的是 `any`。"""
    match = FILE.search(name)
    return "-".join(filter(None, match.groups())) if match else "any"


def fits(place, manifest):
    """包的系统和清单里写的对得上吗。"""
    return place == "any" or place.split("-")[0] in (manifest.get("platforms") or SYSTEMS)


def whole(release, manifest):
    """清单说支持的系统，是不是都有包。几个系统分开构建的，可能还没传完。"""
    have = {place.split("-")[0] for place in release.get("files", {})}
    return "any" in have or set(manifest.get("platforms") or SYSTEMS) <= have


def check_manifest(manifest, tool_id):
    """清单写得对不对。和 Atlas 里的规则一样，只挑收录要看的。"""
    need(isinstance(manifest, dict), "atlas.json 不是一个对象")
    need(manifest.get("id") == tool_id, f"atlas.json 里的编号是 {manifest.get('id')}，和登记的不一样")
    need(VERSION.fullmatch(str(manifest.get("version"))), "版本号要像 1.2.0")
    need(re.fullmatch(r"\d+\.\d+", str(manifest.get("atlasApi"))), "atlasApi 要像 1.0")
    need(manifest.get("category") in CATEGORIES, f"没有这个类别：{manifest.get('category')}")
    name = manifest.get("name")
    need(name, "没有写名字")
    need(isinstance(name, dict) and any(re.split("[-_]", tag)[0].lower() == "en" for tag in name), "name 要按语言写，而且要有英文（en）：没有用户那种语言时显示英文")
    need(any(text.strip() for text in texts(manifest.get("summary"))), "summary 没有写：至少用一种语言写一句话介绍")
    need(all(len(text) <= 200 for text in texts(manifest.get("summary"))), "summary 最多 200 个字，长的写在 about 里")
    need(all(len(text) <= 4000 for text in texts(manifest.get("about"))), "about 每种语言最多 4000 个字")
    for one in [manifest, *manifest.get("commands", []), *manifest.get("settings", [])]:
        listed = one.get("platforms", [])
        need(isinstance(listed, list) and all(name in SYSTEMS for name in listed), f"platforms 只能写 {'、'.join(SYSTEMS)}：{listed}")
    for command in manifest.get("commands", []):
        need(command.get("mode") in ("action", "view", "window"), f"命令 {command.get('id')} 的 mode 要是 action、view 或 window")
    abilities = manifest.get("abilities", [])
    need(isinstance(abilities, list) and len(abilities) <= 12 and all(isinstance(one, dict) for one in abilities), "abilities 要写成一列，最多 12 项")
    need(not abilities or order(manifest["atlasApi"]) >= [1, 7], "写了 abilities，atlasApi 要写 1.7 或更新的")
    for one in abilities:
        need(one.get("effect") in EFFECTS, f"能力 {one.get('id')} 的 effect 要是 {'、'.join(EFFECTS)}")
        need(isinstance(one.get("id"), str) and one.get("title") and 0 < len(str(one.get("describe", "")).strip()) <= 600, f"能力 {one.get('id')} 要有 title 和 describe，describe 最多 600 个字")
    permissions = manifest.get("permissions", {})
    need(isinstance(permissions, dict), "permissions 要写成 {权限: 用途}")
    for name, why in permissions.items():
        need(known(name), f"没有这项权限：{name}")
        need(why, f"没写这项权限拿来做什么：{name}")


def open_package(data, tool_id):
    """看包里有什么，返回清单和自带的程序。不运行。"""
    try:
        package = zipfile.ZipFile(io.BytesIO(data))
    except zipfile.BadZipFile as error:
        raise Refused("安装包不是 zip") from error
    names = package.namelist()
    need(len(names) <= 5000 and sum(i.file_size for i in package.infolist()) <= MAX_UNPACKED, "解开以后太大")
    for info in package.infolist():
        parts = pathlib.PurePosixPath(info.filename).parts
        need(not info.filename.startswith("/") and ".." not in parts and "\\" not in info.filename, f"文件跑到包外面了：{info.filename}")
        need((info.external_attr >> 16) & 0o170000 != 0o120000, f"不收链接：{info.filename}")
    need("atlas.json" in names and "bundle.js" in names, "最外层要有 atlas.json 和 bundle.js")
    try:
        package.read("bundle.js").decode()
        manifest = json.loads(package.read("atlas.json"))
    except (UnicodeDecodeError, json.JSONDecodeError) as error:
        raise Refused("bundle.js 要是源码，atlas.json 要是 JSON，不收字节码") from error
    check_manifest(manifest, tool_id)
    programs = [name for name in names if name.startswith("bin/") and not name.endswith("/")]
    magic = (b"\xcf\xfa\xed\xfe", b"\xca\xfe\xba\xbe", b"\x7fELF", b"MZ", b"#!")
    for name in names:
        if name not in programs and not name.endswith("/"):
            with package.open(name) as file:
                need(not file.read(4).startswith(magic), f"可执行文件要放在 bin/ 里：{name}")
    need(bool(programs) == ("program" in manifest.get("permissions", {})), "自带本地程序要申请 program 权限，没带就不要申请")
    short = tool_id.split(".")[1]
    for name in programs:
        file = pathlib.PurePosixPath(name).parts[2] if len(pathlib.PurePosixPath(name).parts) > 2 else ""
        need(short in file, f"本地程序的文件名要包含“{short}”：{name}")
        need(tool_id.startswith("atlas.") or "atlas" not in file.lower(), f"本地程序的文件名不能有 atlas：{name}")
    return manifest, programs


def signed(data, programs):
    """macOS 上看本地程序有没有签名，临时签名也行。"""
    if not any("macos" in name for name in programs):
        return
    need(sys.platform == "darwin", "自带 macOS 程序的工具要在 macOS 上检查")
    with tempfile.TemporaryDirectory() as folder:
        zipfile.ZipFile(io.BytesIO(data)).extractall(folder)
        for name in programs:
            if "macos" in name and ".app/" not in name:
                done = subprocess.run(["codesign", "--verify", "--strict", os.path.join(folder, name)], capture_output=True, check=False)
                need(done.returncode == 0, f"本地程序没有签名：{name}")


def starts(data):
    """隔离加载一次。"""
    with tempfile.TemporaryDirectory() as folder:
        for file in (ROOT / "check").iterdir():
            shutil.copy(file, folder)
        with zipfile.ZipFile(io.BytesIO(data)) as package:
            (pathlib.Path(folder) / "bundle.js").write_bytes(package.read("bundle.js"))
        # 不给它任何密钥
        env = {k: v for k, v in os.environ.items() if k in ("PATH", "HOME", "TMPDIR", "LANG")}
        try:
            done = subprocess.run(["nsh", "test", "load.test.ts"], cwd=folder, env=env, capture_output=True, text=True, timeout=120, check=False)
        except subprocess.TimeoutExpired as error:
            raise Refused("加载超过两分钟") from error
        need(done.returncode == 0, "起不来：\n" + (done.stdout + done.stderr)[-1500:])


def attested(data, repo):
    """确实是这个仓库的 Actions 构建的。"""
    with tempfile.NamedTemporaryFile(suffix=".atlasplugin") as file:
        file.write(data)
        file.flush()
        done = subprocess.run(["gh", "attestation", "verify", file.name, "--repo", repo], capture_output=True, text=True, check=False)
    need(done.returncode == 0, "没有这个仓库的构建证明。用模板里的 Actions 发布就会有")


def inspect(tool_id, author=None):
    """检查最新版。返回新的版本记录；没有新版返回 None。"""
    need(ID.fullmatch(tool_id), "编号要写成“主人.名字”，只用小写字母、数字和短横线")
    entry = json.loads((ROOT / "plugins" / f"{tool_id}.json").read_text())
    repo = entry.get("repo", "")
    need(entry.get("id") == tool_id, "文件名和里面的编号不一样")
    need(REPO.fullmatch(repo), "repo 要写成“主人/仓库”")
    path = entry.get("path", "").strip("/")
    need(".." not in path.split("/"), "path 不能有 ..")
    old = state(tool_id)
    about = github(f"repos/{repo}")
    owner = about["owner"]["login"].lower()
    need(not about["private"], "仓库要公开")
    need(about.get("license"), "仓库要有开源许可证")
    official = tool_id.startswith("atlas.")
    need(not official or about["full_name"].lower() == OFFICIAL, "atlas. 开头的编号只给官方工具")
    if not old:
        need(official or tool_id.split(".")[0] == owner, f"编号的前半要是仓库主人：{owner}")
    release = github(f"repos/{repo}/releases/latest")
    tag = release["tag_name"]
    # 一个仓库放几个工具时，只看名字对得上的包
    assets = [a for a in release["assets"] if a["name"].startswith(f"{tool_id}-") and a["name"].endswith(".atlasplugin")]
    need(assets, f"Release {tag} 里没有 {tool_id}-<版本>.atlasplugin")
    base = f"https://raw.githubusercontent.com/{about['full_name']}/{tag}/{path + '/' if path else ''}"
    source = json.loads(request(base + "atlas.json"))
    if old and old["versions"]:
        last = old["versions"][0]
        had, now = order(last["version"]), order(str(source.get("version")))
        # 同一版后来又传了别的系统的包，要再收一次，不然那个系统一直装不了
        late = now == had and not whole(last, source) and any(place_of(a["name"]) not in last["files"] for a in assets)
        if now <= had and not late:
            return None
    if not old and author:
        maintainers = [str(name).lower() for name in source.get("maintainers", [])]
        need(author.lower() == owner or author.lower() in maintainers, "开 PR 的人要是仓库主人，或者写在 atlas.json 的 maintainers 里")
    files, manifest, shown = {}, None, {}
    for asset in assets:
        data = request(asset["browser_download_url"], "application/octet-stream")
        attested(data, repo)
        manifest, programs = open_package(data, tool_id)
        need(manifest == source, f"包里的 atlas.json 和标签 {tag} 的源码不一样")
        need(asset["name"].startswith(f"{tool_id}-{manifest['version']}"), f"文件名里的版本不对：{asset['name']}")
        package = zipfile.ZipFile(io.BytesIO(data))
        shown = {**listing(manifest, package), "pictures": pictures(manifest, package, base)}
        signed(data, programs)
        starts(data)
        place = place_of(asset["name"])
        need(fits(place, manifest), f"atlas.json 没写支持这个系统：{asset['name']}")
        carried = sorted({pathlib.PurePosixPath(name).parts[1] for name in programs})
        files[place] = {"url": asset["browser_download_url"], "sha256": hashlib.sha256(data).hexdigest(), "size": len(data), "programs": carried}
    version = {
        "version": manifest["version"], "atlasApi": manifest["atlasApi"], "background": bool(manifest.get("background")),
        "platforms": manifest.get("platforms", []), "permissions": manifest.get("permissions", {}),
        "abilities": {one["id"]: {key: one[key] for key in ("effect", "describe")} for one in manifest.get("abilities", [])},
        "files": files, "published": int(time.time() * 1000), "notes": (release.get("body") or "").strip()[:2000],
    }
    return {
        "id": tool_id, "repo": about["full_name"], "repoId": about["id"], "ownerId": about["owner"]["id"], "official": official,
        "name": manifest["name"], "summary": manifest["summary"], **shown, "category": manifest["category"], "color": manifest.get("color"),
        "version": version,
    }


def state(tool_id):
    file = ROOT / "state" / f"{tool_id}.json"
    return json.loads(file.read_text()) if file.exists() else None


def for_ai(old, new):
    """AI 能用它做的事里，新来的和改过的。`describe` 是说给 AI 听的，会夹带指令，要人看。"""
    before = old["versions"][0].get("abilities", {}) if old and old["versions"] else {}
    changed = {name: one for name, one in new["version"].get("abilities", {}).items() if before.get(name) != one}
    kinds = {"send": "**会把内容发出这台电脑**", "change": "**会改或删东西**", "add": "只新增", "read": "只看"}
    return [f"AI 能用的“{name}”，{kinds[one['effect']]}：{' '.join(one['describe'].split())}" for name, one in sorted(changed.items(), key=lambda pair: list(kinds).index(pair[1]["effect"]))]


def questions(old, new):
    """哪些事要官方决定。"""
    if not old:
        return ["首次收录", *for_ai(None, new)]
    asks = []
    if (old["repoId"], old["ownerId"]) != (new["repoId"], new["ownerId"]):
        asks.append("仓库换了主人，或者不是原来那个仓库")
    before = old["versions"][0]["permissions"] if old["versions"] else {}
    more = sorted(set(new["version"]["permissions"]) - set(before))
    if more:
        asks.append("多要了权限：" + "、".join(more))
    return asks + for_ai(old, new)


def merged(old, new):
    """把新版放在最前，只留最近几个。"""
    rest = [v for v in (old or {}).get("versions", []) if v["version"] != new["version"]["version"]]
    added = (old or {}).get("added") or new["version"].get("published", 0)
    return {**{k: v for k, v in new.items() if k != "version"}, "added": added, "versions": [new["version"], *rest][:KEEP]}


def accept(approved):
    review = []
    (ROOT / "state").mkdir(exist_ok=True)
    for file in sorted(OUT.glob("*.json")):
        if file.name == "review.json":
            continue
        new = json.loads(file.read_text())
        if "failed" in new:
            review.append(new)
            continue
        old = state(new["id"])
        asks = questions(old, new)
        if asks and new["id"] not in approved:
            review.append({"id": new["id"], "asks": asks, "version": new["version"]["version"]})
            continue
        (ROOT / "state" / f"{new['id']}.json").write_text(json.dumps(merged(old, new), ensure_ascii=False, indent=2) + "\n")
    (OUT / "review.json").write_text(json.dumps(review, ensure_ascii=False, indent=2))


def index():
    tools = []
    for file in sorted((ROOT / "plugins").glob("*.json")):
        kept = state(file.stem)
        if kept:
            tools.append({k: v for k, v in kept.items() if k not in ("repoId", "ownerId")})
    return {"time": int(time.time() * 1000), "tools": tools, "blocked": json.loads((ROOT / "blocked.json").read_text()), "picks": json.loads((ROOT / "picks.json").read_text())}


def main(args):
    if args[:1] == ["inspect"]:
        OUT.mkdir(exist_ok=True)
        ids = args[1:] or [file.stem for file in sorted((ROOT / "plugins").glob("*.json"))]
        failed = False
        for tool_id in ids:
            try:
                new = inspect(tool_id, os.environ.get("PR_AUTHOR"))
            except Refused as error:
                new, failed = {"id": tool_id, "failed": str(error)}, True
            except (OSError, KeyError, ValueError) as error:  # 网络断了、回答的样子不对
                new, failed = {"id": tool_id, "failed": f"没查成：{error!r}"}, True
            if new:
                (OUT / f"{tool_id}.json").write_text(json.dumps(new, ensure_ascii=False, indent=2))
                print(tool_id, new.get("failed") or f"{new['version']['version']} 通过")
            else:
                print(tool_id, "没有新版")
        return int(failed and bool(args[1:]))
    if args[:1] == ["accept"]:
        accept(args[1:])
        return 0
    if len(args) == 2 and args[0] == "index":
        pathlib.Path(args[1]).write_text(json.dumps(index(), ensure_ascii=False))
        return 0
    print(__doc__)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
