"""Read-only checks for the Yuxu 1.0 archive, never for a raw import."""
import argparse
import json
import re
import unicodedata
from pathlib import Path
from urllib.parse import unquote, urlsplit

import yaml
from jsonschema import Draft202012Validator, FormatChecker

SCHEMA = json.loads(Path(__file__).with_name("entry.schema.json").read_text(encoding="utf8"))
RULES = Draft202012Validator(SCHEMA, format_checker=FormatChecker())
KINDS = {"notes": "note", "records": "record", "sources": "source", "topics": "topic"}


class UniqueLoader(yaml.SafeLoader):
    def construct_mapping(self, node, deep=False):
        result = super().construct_mapping(node, deep)
        if len(result) != len(node.value):
            raise yaml.YAMLError("duplicate key")
        return result


def norm(value):
    return unicodedata.normalize("NFC", str(value)).casefold()


def check(base):
    root = base.resolve()
    errors, ids, names, assets, owners, linked = [], {}, {}, {}, {}, set()
    count = 0

    def error(path, message):
        errors.append(f"{path} · {message}")

    def walk(folder):
        for file in sorted(folder.iterdir()):
            if file.is_symlink():
                error(file.relative_to(root), "不允许符号链接")
            elif file.name in (".DS_Store", ".gitignore", ".gitattributes", ".gitkeep"):
                continue
            elif folder == root and file.name in (".git", ".obsidian"):
                continue
            elif file.is_dir():
                yield from walk(file)
            else:
                yield file

    if not root.is_dir():
        error(".", "请提供存在的规范库目录")
    files = {p.relative_to(root) for p in walk(root)} if not errors else set()
    if Path("README.md") not in files:
        error(".", "缺少入口 README.md")
    for rel in sorted(files):
        parts = rel.parts
        if norm(rel) in names:
            error(rel, "路径大小写或 Unicode 冲突")
        names[norm(rel)] = rel
        for part in parts:
            if (re.search(r'[<>:"\\|?*#%\[\]\x00-\x1f]|[. ]$', part)
                    or re.match(r'(?i)^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)', part)):
                error(rel, "文件名不可移植")
                break
        kind = KINDS.get(parts[0])
        depth = 2 if kind == "topic" else 3
        if rel != Path("README.md"):
            if not kind or (depth == 3 and (len(parts) < 3 or not re.fullmatch(r'[0-9]{4}', parts[1]))):
                error(rel, "目录层级错误")
                continue
            if len(parts) == depth + 2 and parts[-3] == "assets":
                assets[rel] = parts[-2]
                continue
            if len(parts) != depth or rel.suffix != ".md":
                error(rel, "正文或附件路径错误")
                continue
        try:
            text = (root / rel).read_bytes().decode("utf8")
        except UnicodeDecodeError:
            error(rel, "需要 UTF-8")
            continue
        if "\r" in text:
            error(rel, "需要 LF 换行")
            text = text.replace("\r\n", "\n")
        if kind:
            count += 1
            front = re.match(r"\A---\n(.+?)\n---\n(.*)\Z", text, re.S)
            if not front:
                error(rel, "缺少顶部元数据")
                continue
            try:
                data = yaml.load(front[1], Loader=UniqueLoader)
                json.dumps(data, allow_nan=False)
            except (yaml.YAMLError, TypeError, ValueError, RecursionError):
                error(rel, "YAML 非法、重复键或非 JSON 值，请给日期加双引号")
                continue
            if re.search(r"\{\{(?:新UUID|标题|入库日期|事件日期|来源类型|可核对的出处)\}\}", text):
                error(rel, "模板占位符未填写")
            failures = list(RULES.iter_errors(data))
            for issue in failures:
                error(rel, f"{issue.json_path} 未通过 {issue.validator}")
            if failures:
                continue
            ident = data["id"]
            if ident in ids:
                error(rel, f"ID 重复，已有 {ids[ident]}")
            ids[ident] = rel
            owners[ident] = rel.parent
            if kind != data["kind"] or (depth == 3 and data["created_at"][:4] != parts[1]):
                error(rel, "类型或入库年份不符")
            if kind == "record" and not rel.name.startswith(data.get("event_date", "") + "-"):
                error(rel, "事件日期与文件名不一致")
            if data.get("updated_at", data["created_at"]) < data["created_at"]:
                error(rel, "更新日期早于入库日期")
            text = front[2].strip()
            if text.split("\n")[0] != "# " + data["title"] or not re.sub(r"^#+ .*", "", text, flags=re.M).strip():
                error(rel, "正文首行标题不符或没有正文")
        text = re.sub(r"(?ms)^(\x60{3}|~{3})[^\n]*\n.*?^\1[ \t]*$|\x60[^\x60\n]*\x60", "", text)
        if "[[" in text:
            error(rel, "双链需要人工转换为相对链接")
        for value in re.findall(r"\]\(\s*(<[^>\n]+>|[^\s)]+)", text):
            try:
                url = urlsplit(value.strip("<>"))
                if url.scheme.lower() in ("http", "https", "mailto"):
                    continue
                dest = unquote(url.path)
                if url.scheme or url.netloc or dest.startswith("/") or "\\" in dest:
                    raise ValueError
                if not dest:
                    continue
                target = (root / rel.parent / dest).resolve().relative_to(root)
            except (OSError, RuntimeError, ValueError):
                error(rel, "非法链接或越出存档目录")
                continue
            if target not in files:
                error(rel, f"断链 {target}")
            else:
                linked.add((rel, target))
    for asset, owner in assets.items():
        if owners.get(owner) != asset.parents[2]:
            error(asset, "没有同位置的所属条目")
        elif (ids[owner], asset) not in linked:
            error(asset, "所属条目没有引用此附件")
    return {"ok": not errors, "entries": count, "assets": len(assets), "links": len(linked), "errors": errors}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    parser.add_argument("--json", action="store_true")
    args = parser.parse_args()
    try:
        result = check(args.directory)
    except OSError:
        parser.error("无法完整读取目录，未完成校验")
    if args.json:
        print(json.dumps(result, ensure_ascii=False))
    else:
        print(f"{result['entries']} 条正文 · {result['assets']} 份附件 · {result['links']} 条本地链接")
        print("\n".join(result["errors"]) or "通过")
    raise SystemExit(0 if result["ok"] else 1)
