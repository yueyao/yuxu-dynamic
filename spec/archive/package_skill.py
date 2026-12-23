"""Assemble a portable Codex skill without changing an existing installation."""
import argparse
import os
import re
import shutil
from pathlib import Path

ROOT = Path(__file__).resolve().parent
NAME = "yuxu-archive"


def package(output):
    if output.exists() or output.is_symlink():
        raise FileExistsError(output)
    skill = ROOT / "skills" / NAME
    text = (skill / "SKILL.md").read_text(encoding="utf-8")
    text = text.replace("../../../workspace/README.md", "references/workspace.md")
    text = text.replace("../../README.md", "references/archive.md")
    text = text.replace("目录的 ../../ 下", "目录的 scripts/ 下")
    output.mkdir(parents=True)
    (output / "SKILL.md").write_text(text, encoding="utf-8")
    shutil.copytree(skill / "agents", output / "agents")
    tools = output / "scripts"
    tools.mkdir()
    for name in ("check.py", "entry.schema.json", "new.py", "requirements.txt"):
        shutil.copy2(ROOT / name, tools / name)
    shutil.copytree(ROOT / "templates", tools / "templates")
    refs = output / "references"
    refs.mkdir()
    for name, path in (("workspace", ROOT.parent / "workspace"), ("archive", ROOT)):
        doc = (path / "README.md").read_text(encoding="utf-8")
        # Omit package navigation and instructions for the standalone demo.
        doc = doc.split("## 06　直接试用")[0].split("[AI 整理提示词与技能]")[0]
        doc = re.sub(r"(?m)^\*\*快捷入口.*\n", "", doc)
        doc = re.sub(r"\[AI 提示词与技能\]\(PROMPTS.md\)供分类、起稿、修订和只读审查使用。", "", doc)
        doc = doc.replace("../workspace/README.md", "workspace.md").replace("../archive/README.md", "archive.md")
        (refs / f"{name}.md").write_text(doc.strip() + "\n", encoding="utf-8")
    shutil.copy2(ROOT / "migration.csv", refs / "migration.csv")


if __name__ == "__main__":
    default = Path(os.getenv("CODEX_HOME") or Path.home() / ".codex") / "skills" / NAME
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=default, help="完整目标目录路径，末级用 yuxu-archive")
    args = parser.parse_args()
    if args.output.name != NAME:
        parser.error("目标目录名必须为 yuxu-archive")
    try:
        package(args.output)
    except FileExistsError:
        parser.error("目标已存在，未覆盖。可用 --output 指定其他空位置。")
    print(args.output)
