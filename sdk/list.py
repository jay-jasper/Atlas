#!/usr/bin/env python3
"""从 sdk/src 的注释和 permissions.rs 的 CALLS 生成 docs/SDK.md，顺便对一遍：
能调的都有对应的写法，写法都有说明，用到的都在 CALLS 里。
改了开发包以后运行：sdk/list.py；只检查不写：sdk/list.py --check"""
import json, pathlib, re, sys

root = pathlib.Path(__file__).resolve().parent.parent
source = {path.name: path.read_text() for path in sorted((root / "sdk/src").glob("*.ts*")) if ".test." not in path.name and path.name not in ("test.ts", "needs.ts")}
rules = (root / "app/ext/atlas-native/src/tools/permissions.rs").read_text()
CALLS = dict(re.findall(r'^    \("([\w.]+)", "([\w.]*)"\),', rules, re.M))
names = (root / "app/locales/app.yml").read_text()
sensitive = set(re.findall(r'"([\w.]+)"', re.search(r'((?:"[\w.]+" \| )*"[\w.]+") => Some\(Level::Sensitive\)', rules)[1]))

# 看路径、看网址、看命令的，`CALLS` 里没写，从 works.rs 的 TOUCHES 里认
TOUCHES = dict(re.findall(r'^    \("([\w.]+)", &\[(.*)\]\),', re.search(r"const TOUCHES.*?\n\];", (root / "app/ext/atlas-native/src/tools/works.rs").read_text(), re.S)[0], re.M))


def needs_of(call):
    """一个调用要的权限，写成给人看的。"""
    kinds, out = TOUCHES.get(call, ""), []
    if CALLS.get(call):
        out.append(CALLS[call])
    if "Write" in kinds:
        out.append("files.write:文件夹")
    elif re.search(r"Touch::(Read|Masked)", kinds):
        out.append("files.read:文件夹")
    if call.startswith("net.") and call in TOUCHES:
        out.append("network:网站")
    if call in ("shell.run", "shell.has"):
        out.append("shell:命令")
    return out


# 分组和先后。一组里写对象的名字，`=` 后面是单独的函数
GROUPS = [
    ("文件和硬盘", "files table caches"), ("图、声音和屏幕", "image vision screen audio speech language sounds media =keep =release"),
    ("上网和密钥", "net signIn share secrets rates =allowAddress =addAddress =openLink =probe"), ("命令和脚本", "shell shortcuts program"),
    ("应用和进程", "apps processes"), ("这台电脑", "system displays input"), ("窗口和屏幕上的东西", "windows spaces overlay =closePanel"),
    ("剪贴板和文字", "clipboard queue triggers selection =insert =copyText =results"),
    ("AI 和编程助手", "ai agents =abilities =abilities.set"), ("浏览器、信息、访达菜单", "browser links messages menus"),
    ("告诉用户", "activity notify schedule menuBar widget =toast =ask =setProblem =working"),
    ("存东西", "db sync =setting =changeSetting =saveSetting"), ("命令和别的工具", "commands tools =openCommand =openWindow"),
]
# 开发包自己在背后用的，工具不用管
INSIDE = set("abilities.done ai.used schedule.done tool.ready tool.alive tool.left ui.set ui.key ui.window ui.look ui.card ui.open ui.guide ui.progress job.stop settings.all settings.list settings.apps settings.addApps files.inside files.enough secrets.answer clipboard.status".split())
trouble = []
# 每项权限都要有中英文的说法，和权限页上的图标
icons = (root / "app/src/ui/Permissions.tsx").read_text()
icons = icons[icons.index("const SYMBOLS"):]
for one in sorted({*CALLS.values()} - {""}):
    if f"\npermission.{one}:\n" not in names:
        trouble.append(f"{one} 在 app.yml 里没有说法")
    if not re.search(rf'(?<![\w."]){re.escape(one)}: "|"{re.escape(one)}": "', icons):
        trouble.append(f"{one} 在 Permissions.tsx 里没有图标")


def close(text, at):
    """`at` 是开括号，返回配对的那个后面。字符串和注释里的不算。"""
    pairs, stack = {"(": ")", "{": "}", "[": "]"}, []
    while at < len(text):
        c = text[at]
        if c in "\"'`":
            at += 1
            while text[at] != c:
                at += 2 if text[at] == "\\" else 1
        elif text.startswith("//", at):
            at = text.index("\n", at)
        elif text.startswith("/*", at):
            at = text.index("*/", at) + 1
        elif c in pairs:
            stack.append(pairs[c])
        elif stack and c == stack[-1]:
            stack.pop()
            if not stack:
                return at + 1
        at += 1
    raise ValueError(text[:80])


def split(text):
    """按最外层的逗号、分号分开。"""
    parts, start, at = [], 0, 0
    while at < len(text):
        if text[at] in "({[":
            at = close(text, at)
            continue
        if text[at] in ",;":
            parts.append(text[start:at])
            start = at + 1
        at += 1
    return [part.strip() for part in [*parts, text[start:]] if part.strip()]


def shown(args):
    """参数只写名字；一组选项写出有哪几项。"""
    out = []
    while (plain := re.sub(r"<[^<>()=]*>", "", args)) != args:
        args = plain
    for arg in split(args):
        arg = re.sub(r"/\*.*?\*/", "", arg, flags=re.S).strip()
        body = arg[close(arg, 0):] if arg[0] == "{" else arg[re.match(r"[.\w]+", arg).end():]
        name = "options" if arg[0] == "{" else re.match(r"[.\w]+", arg)[0]
        kind = body.lstrip("?").strip()[1:].strip() if body.lstrip("?").strip().startswith(":") else ""
        optional = body.startswith("?") or re.search(r"[^=]= ?(?!>)", " " + body)
        if kind.startswith("{"):
            keys = [re.match(r"(?:readonly )?(\w+)", part)[1] for part in split(re.sub(r"/\*.*?\*/", "", kind[1:close(kind, 0) - 1], flags=re.S))]
            name = "{ " + ", ".join(keys) + " }"
        out.append(name + ("?" if optional else ""))
    return "(" + ", ".join(out) + ")"


def tidy(comment):
    lines = [re.sub(r"^\s*\*? ?", "", line) for line in comment.strip().splitlines()]
    return " ".join(line.strip() for line in lines if line.strip())


def member(name, text, comment, near):
    """`text` 从名字后面开始。返回（写法，说明，用到的调用）。"""
    at = re.match(r"\s*(?::|=)?\s*(?:async )?(?:<[^(]*>)?\s*", text).end()
    args = shown(text[at + 1:close(text, at) - 1]) if text[at:at + 1] == "(" else ""
    # 包着调用的小函数也算进来
    helped = "".join(body for helper, body in helpers(near).items() if re.search(rf"\b{helper}(?:<[^()]*>)?\(", text))
    all_of_it = text + helped
    used = {one for one in re.findall(r'"([a-z]\w*\.\w+)"', all_of_it) if one in CALLS}
    return name + args, tidy(comment), sorted(used | set(re.findall(r'"([a-z]\w*\.\w+)"', "".join(re.findall(ASKS, all_of_it)))))


# 只看真的在找 Atlas 的；`host.on` 这类是 Atlas 说的事
ASKS = r'\b(?:call|post|job|listen|look)(?:<(?:[^()"]|"[^"]*")*?>)?\(\s*(?:"[\w.]+"|[^,"]*\? *"[\w.]+" *: *"[\w.]+")'


def helpers(text):
    """这个文件里自己用的小函数。"""
    found = re.finditer(r"^(?:async )?(?:function|const) (\w+)\b.*?(?=\n(?![})\]])\S|\Z)", text, re.M | re.S)
    return {one[1]: one[0] for one in found}


COMMENT = r"(?:/\*\*((?:(?!\*/).)*)\*/\n)?"


def alone(name, near=None):
    """单独的函数，先在 `near` 里找。重载的把几段说明接起来。"""
    for text in [near, *source.values()] if near else source.values():
        found = list(re.finditer(rf"^{COMMENT}{re.escape(name) if "." in name else rf"(?:export )?(?:async )?(?:const|function) {name}"}\b", text, re.M | re.S))
        if found:
            last = found[-1]
            end = re.search(r"\n(?=\S)(?![})\]])", text[last.end():])
            notes = " ".join(filter(None, (one[1] for one in found)))
            return member(name, text[last.end():][: end.start() if end else None], notes, text)
    return None


def given(name, text):
    """`...iconOf("")` 展开：那个函数返回的对象里写了什么，退回一层缩进。"""
    return re.sub(r"^  ", "", re.search(rf"^function {name}\(.*?\n  return {{\n(.*?\n)  }};", text, re.M | re.S)[1], flags=re.M)


def whole(name):
    """一个对象里的每一项。"""
    for text in source.values():
        head = re.search(rf"^export const {name} = (?:Object\.assign\([^\n]*)?{{\n", text, re.M)
        if not head:
            continue
        body = re.sub(r"^  \.\.\.(\w+)\(.*\),\n", lambda m: given(m[1], text), text[head.end():text.index("\n}", head.end()) + 1], flags=re.M)
        starts = [m for m in re.finditer(rf"^  {COMMENT.replace(chr(92) + 'n', chr(92) + 'n  ')}(?:async )?(\w+)(?=[:(<,])", body, re.M | re.S)]
        rows = []
        for n, start in enumerate(starts):
            until = starts[n + 1].start() if n + 1 < len(starts) else len(body)
            rest = body[start.end():until]
            if rest.startswith(","):
                # `read,`、`scan, same,`：写在别处的
                for one in re.findall(r"\w+", (start[2] + rest).split("//")[0]):
                    made = alone(one, text)
                    if made:
                        rows.append((f"{name}.{made[0]}", made[1] if one != start[2] or not start[1] or "见上面" in start[1] else tidy(start[1]), made[2]))
                continue
            other = re.fullmatch(r": (\w+),\s*", rest)
            made = other and alone(other[1], text)
            if made:
                rows.append((f"{name}.{start[2]}{made[0].removeprefix(other[1])}", tidy(start[1] or "") or made[1], made[2]))
                continue
            shape, note, used = member(start[2], rest, start[1] or "", text)
            rows.append((f"{name}.{shape}", note, used))
        if "Object.assign" in head[0]:
            made = alone(name)
            shape = re.search(r"Object\.assign\((\([^)]*\))", head[0])[1]
            rows.insert(0, (name + shown(shape[1:-1]), made[1], re.findall(r'"([\w.]+)"', "".join(re.findall(ASKS, head[0])))))
            return "", rows
        note = re.search(rf"/\*\*((?:(?!\*/).)*)\*/\nexport const {name} = ", text, re.S)
        return tidy(note[1]) if note else "", rows
    trouble.append(f"找不到 {name}")
    return "", []


cell = lambda text: text.replace("|", "\\|")
word = {key: re.search(rf"^permission\.{re.escape(key)}(?:\.title|\.name)?:\n  zh: (.+)$", names, re.M) for key in set(CALLS.values()) if key}
lines = [
    "# 开发包里的函数", "",
    "给写工具的人查的，从头学看[写一个工具](PLUGIN_DEVELOPMENT.md)。这一页由 `sdk/list.py` 生成，不要手改；参数的类型看 `sdk/src/` 里的注释。", "",
    "“要的权限”写进 `atlas.json` 的 `permissions`；**粗体**的第一次用时问用户，别的安装时列出。空着是不用写。",
    "“文件夹”“网站”“命令”换成真的，例如 `files.read:~/Downloads`。用户亲手选的文件、`Held` 里的图不用写，能写的文件夹就能读。", "",
    " · ".join(f"[{title}](#{re.sub('[、 ]', lambda m: '-' if m[0] == ' ' else '', title).lower()})" for title, _ in GROUPS),
]
covered = set()
for title, what in GROUPS:
    lines += ["", f"## {title}"]
    single = []
    tables = []
    for name in what.split():
        if name.startswith("="):
            made = alone(name[1:])
            single.append(made) if made else trouble.append(f"找不到 {name[1:]}")
        else:
            tables.append(whole(name))
    if single:
        tables.append(("", single))
    for note, rows in tables:
        lines += ["", *([note, ""] if note else []), "| 写法 | 做什么 | 要的权限 |", "|---|---|---|"]
        for shape, text, used in rows:
            covered.update(used)
            for one in used:
                if one not in CALLS:
                    trouble.append(f"{shape} 用到的 {one} 不在 CALLS 里")
            if not text:
                trouble.append(f"{shape} 没有说明")
            needs = sorted({need for one in used for need in needs_of(one)})
            lines.append(f"| `{cell(shape)}` | {cell(text)} | {'、'.join(f'**`{one}`**' if one in sensitive or one.startswith(('files.', 'shell:')) else f'`{one}`' for one in needs)} |")
everything = "".join(source.values())
trouble += [f"{one} 没有对应的写法" for one in CALLS if one not in covered and one not in INSIDE and f'"{one}"' not in everything]
trouble += [f"{one} 不在 CALLS 里了" for one in INSIDE - set(CALLS)]

text = "\n".join(lines) + "\n"
page = root / "docs/SDK.md"
if "--check" in sys.argv and (not page.exists() or page.read_text() != text):
    trouble.append("docs/SDK.md 旧了，运行 sdk/list.py")
elif "--check" not in sys.argv:
    page.write_text(text)
# 市场的机器人在另一个仓库里跑，看不到主程序，所以把权限名单抄一份给它
levels = {kind: sorted(re.findall(r'"([^"]+)"', next(line for line in rules.splitlines() if line.endswith(f"Some(Level::{kind}),")))) for kind in ("Normal", "Sensitive")}
runs = (root / "app/ext/atlas-native/src/tools/runs.rs").read_text()
levels["anything"] = re.findall(r'"([^"]+)"', runs.split("const ANYTHING", 1)[1].split("];", 1)[0])
roll = root / "market/atlas-plugins/permissions.json"
fresh = json.dumps(levels, ensure_ascii=False, indent=1) + "\n"
if "--check" not in sys.argv:
    roll.write_text(fresh)
elif not roll.exists() or roll.read_text() != fresh:
    trouble.append(f"{roll.relative_to(root)} 旧了，运行 sdk/list.py")
# 假 Atlas（`atlas-sdk/test`）照这份拦权限、给空的回答：每个调用要哪项权限、给什么、路径在哪一栏
def gives(call):
    """从写法里的 `call<类型>("名字"` 认它给什么。"""
    for code in source.values():
        at = code.find(f'("{call}"')
        while at > 0:
            if code[at - 1] == ">":
                depth, start = 0, at - 1
                while start >= 0:
                    depth += (code[start] == ">" and code[start - 1] != "=") - (code[start] == "<")
                    if depth == 0:
                        break
                    start -= 1
                kind = code[start + 1:at - 1].strip()
                if kind in ("void", "null", "unknown", "T") or re.search(r"\| (null|undefined)$", kind):
                    return ""
                if kind.endswith("[]"):
                    return "list"
                return {"boolean": "yes", "number": "number", "string": "text"}.get(kind, "thing")
            at = code.find(f'("{call}"', at + 1)
    return ""


def fields(call):
    found = re.findall(r'\("(\w+)", Touch::(\w+)\)', TOUCHES.get(call, ""))
    return " ".join(f"{name}:{'beside' if kind == 'Beside' else 'write' if 'Write' in kind else 'read'}" for name, kind in found)


rows = "".join(f'  "{name}": {json.dumps([needs, gives(name)] + ([fields(name)] if fields(name) else []))},\n' for name, needs in sorted(CALLS.items()))
table = root / "sdk/src/needs.ts"
made = f"// 由 sdk/list.py 从 permissions.rs 和 works.rs 生成，不要手改。每个调用：要哪项权限、给什么、路径在哪一栏。\nexport const CALLS: Record<string, [needs: string, gives: string, touches?: string]> = {{\n{rows}}};\n"
if "--check" not in sys.argv:
    table.write_text(made)
elif not table.exists() or table.read_text() != made:
    trouble.append("sdk/src/needs.ts 旧了，运行 sdk/list.py")
print("\n".join(trouble) or f"docs/SDK.md：{sum(line.startswith('| `') for line in lines)} 种写法")
sys.exit(bool(trouble))
