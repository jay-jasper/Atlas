#!/usr/bin/env python3
"""做表情的表：tools/emoji/make.py。名字和关键词来自 Unicode 的 CLDR，顺序和分类来自 emoji-test.txt，许可见 docs/NOTICES.md。"""
import json, re, urllib.request
from pathlib import Path

BASE = "https://raw.githubusercontent.com/unicode-org/cldr-json/main/cldr-json/"
NEWEST = 17.0  # 再新的，系统还画不出来
GROUPS = {"Smileys & Emotion": "表情", "People & Body": "人和身体", "Animals & Nature": "动物和自然", "Food & Drink": "吃的喝的", "Travel & Places": "旅行和地点", "Activities": "活动", "Objects": "物品", "Symbols": "符号", "Flags": "旗子"}
TONE = re.compile("[\U0001F3FB-\U0001F3FF]")


def get(url):
    with urllib.request.urlopen(url) as answer:
        return answer.read().decode()


def names(language):
    all = {}
    for kind, key in (("cldr-annotations-full/annotations", "annotations"), ("cldr-annotations-derived-full/annotationsDerived", "annotationsDerived")):
        all |= json.loads(get(f"{BASE}{kind}/{language}/annotations.json"))[key]["annotations"]
    return all


zh, en = names("zh"), names("en")
groups, toned, group = [], set(), None
for line in get("https://unicode.org/Public/emoji/latest/emoji-test.txt").splitlines():
    if line.startswith("# group:"):
        name = line[8:].strip()
        group = [] if name in GROUPS else None
        if group is not None:
            groups.append((GROUPS[name], name, group))
    found = re.match(r"^([0-9A-F ]+?)\s*; fully-qualified\s*# (\S+) E(\d+\.\d+)", line)
    if not found or group is None or float(found[3]) > NEWEST:
        continue
    text = found[2]
    if TONE.search(text):
        toned.add(TONE.sub("", text).replace("\ufe0f", ""))
        continue
    bare = text.replace("\ufe0f", "")
    one, two = zh.get(bare) or zh.get(text) or {}, en.get(bare) or en.get(text) or {}
    a, b = one.get("tts", [""])[0], two.get("tts", [""])[0]
    words = dict.fromkeys(w for w in one.get("default", []) + two.get("default", []) if w not in (a, b))
    group.append([text, a, b, " ".join(words), float(found[3])])
rows = []
for a, b, all in groups:
    rows.append(f"  [{json.dumps(a, ensure_ascii=False)}, {json.dumps(b)}, [")
    for text, x, y, words, since in all:
        more = [int(text.replace("\ufe0f", "") in toned)] + ([since] if since > 15.1 else [])
        rows.append("    " + json.dumps([text, x, y, words, *more], ensure_ascii=False) + ",")
    rows.append("  ]],")
Path(__file__).with_name("table.ts").write_text(
    "// make.py 生成的，不要手改。表情、中文名、英文名、关键词、能不能换肤色、哪一版才有（15.1 以前的不写）。\n"
    "export type Entry = [text: string, zh: string, en: string, words: string, tones: number, since?: number];\n"
    "export const TABLE: [zh: string, en: string, all: Entry[]][] = [\n" + "\n".join(rows) + "\n];\n")
print(sum(len(all) for *_, all in groups))
