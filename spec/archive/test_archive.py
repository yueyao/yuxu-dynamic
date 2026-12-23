"""Run with python3 test_archive.py. Fixtures are copied before each test."""
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

from check import check

BASE = Path(__file__).resolve().parent


def hashes(root):
    return {p.relative_to(root): hashlib.sha256(p.read_bytes()).hexdigest()
            for p in root.rglob("*") if p.is_file()}


class ArchiveTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = shutil.copytree(BASE / "example", Path(temp.name) / "archive")
        self.note = next((self.root / "notes").rglob("*.md"))

    def rejected(self, expected):
        result = check(self.root)
        self.assertFalse(result["ok"])
        self.assertIn(expected, str(result["errors"]))

    def test_copy_and_restore(self):
        original = hashes(self.root)
        snapshot = shutil.copytree(self.root, self.root.parent / "backup")
        self.assertTrue(check(self.root)["ok"])
        self.assertEqual(original, hashes(self.root))
        self.note.write_text("模拟丢失", encoding="utf8")
        restored = shutil.copytree(snapshot, self.root.parent / "restored")
        self.assertEqual(original, hashes(restored))
        self.assertTrue(check(restored)["ok"])

    def test_missing_asset(self):
        next(self.root.rglob("*.csv")).unlink()
        self.rejected("断链")

    def test_orphan(self):
        next(self.root.rglob("*.csv")).with_name("extra.csv").touch()
        self.rejected("没有引用")

    def test_duplicate(self):
        shutil.copyfile(self.note, self.note.with_name("额外.md"))
        self.rejected("ID 重复")

    def test_malformed(self):
        text = self.note.read_text(encoding="utf8")
        for old, new, error in [
            ('"2026-12-23"', '"2026-02-30"', 'format'),
            ('"2026-12-23"', '"2025-12-23"', '年份'),
            ('kind: note', 'kind: note\nkind: topic', '重复键'),
            ('kind: note', 'kind: topic', '类型'),
            ('中文短词检索的选择', '{{标题}}', '占位符'),
            ('kind: note', 'kind: note\nsecret_unknown: 123', 'additionalProperties'),
            ('## 依据', '[坏链接](../../../../external.md)', '越出'),
            ('## 依据', '[[不存在]]', '双链'),
        ]:
            with self.subTest(new=new):
                self.note.write_text(text.replace(old, new), encoding="utf8")
                self.rejected(error)

    def test_symlink(self):
        self.note.with_name("镜像.md").symlink_to(self.note)
        self.rejected("符号链接")

    def test_drafts(self):
        for kind, opts in [
            ("note", []), ("topic", []), ("record", ["--event-date", "2025-11-01"]),
            ("source", ["--source-type", "article", "--origin", "文章：测试"])
        ]:
            draft = subprocess.check_output([sys.executable, BASE / "new.py", kind, '案例 "1"', *opts], text=True)
            year = json.loads(draft.split("created_at: ")[1].splitlines()[0])[:4]
            folder = self.root / (kind + "s")
            if kind != "topic":
                folder /= year
            folder.mkdir(exist_ok=True)
            (folder / "2025-11-01-测试.md").write_text(draft + "\n一份测试。\n", encoding="utf8")
        result = check(self.root)
        self.assertTrue(result["ok"], result)


if __name__ == "__main__":
    unittest.main()
