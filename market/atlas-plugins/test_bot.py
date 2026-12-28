"""python3 -m unittest"""

import io
import json
import unittest
import zipfile

import bot

MANIFEST = {"id": "alice.tool", "name": "工具", "version": "1.0.0", "atlasApi": "1.0", "category": "developer"}


def pack(manifest=MANIFEST, **files):
    data = io.BytesIO()
    with zipfile.ZipFile(data, "w") as package:
        for name, text in {"atlas.json": json.dumps(manifest), "bundle.js": "1", **files}.items():
            package.writestr(name, text)
    return data.getvalue()


def release(version="1.0.0", permissions=None, repo=1, owner=1):
    return {"id": "alice.tool", "repoId": repo, "ownerId": owner, "version": {"version": version, "permissions": permissions or {}}}


class Packages(unittest.TestCase):
    def refused(self, data, word):
        with self.assertRaises(bot.Refused) as caught:
            bot.open_package(data, "alice.tool")
        self.assertIn(word, str(caught.exception))

    def test_a_good_package(self):
        manifest, programs = bot.open_package(pack(), "alice.tool")
        self.assertEqual((manifest["version"], programs), ("1.0.0", []))

    def test_bad_packages(self):
        self.refused(b"junk", "zip")
        self.refused(pack(**{"../evil": "x"}), "包外面")
        self.refused(pack(**{"bundle.js": b"\xff\xfe\x00"}), "字节码")
        self.refused(pack(**{"assets/run": b"\xcf\xfa\xed\xfe1234"}), "可执行")
        self.refused(pack({**MANIFEST, "id": "bob.tool"}), "不一样")
        self.refused(pack({**MANIFEST, "category": "games"}), "类别")
        self.refused(pack({**MANIFEST, "permissions": {"fs": "读"}}), "没有这项权限")
        self.refused(pack({**MANIFEST, "permissions": {"clipboard.read": ""}}), "拿来做什么")

    def test_programs(self):
        wants = {**MANIFEST, "permissions": {"program": "录音"}}
        self.assertEqual(len(bot.open_package(pack(wants, **{"bin/macos-aarch64/tool-helper": "x"}), "alice.tool")[1]), 1)
        self.refused(pack(**{"bin/macos-aarch64/tool-helper": "x"}), "program")
        self.refused(pack(wants, **{"bin/macos-aarch64/helper": "x"}), "文件名要包含")
        self.refused(pack(wants, **{"bin/macos-aarch64/Atlas-tool": "x"}), "不能有 atlas")


class Reviews(unittest.TestCase):
    def test_what_needs_a_person(self):
        old = bot.merged(None, release())
        self.assertEqual(bot.questions(None, release()), ["首次收录"])
        self.assertEqual(bot.questions(old, release("1.1.0")), [])
        self.assertIn("clipboard.read", bot.questions(old, release("1.1.0", {"clipboard.read": "读"}))[0])
        self.assertIn("主人", bot.questions(old, release("1.1.0", owner=2))[0])

    def test_keeps_five_versions(self):
        kept = None
        for n in range(7):
            kept = bot.merged(kept, release(f"1.{n}.0"))
        self.assertEqual([v["version"] for v in kept["versions"]], ["1.6.0", "1.5.0", "1.4.0", "1.3.0", "1.2.0"])

    def test_versions_compare_as_numbers(self):
        self.assertGreater(bot.order("1.10.0"), bot.order("1.9.0"))


if __name__ == "__main__":
    unittest.main()
