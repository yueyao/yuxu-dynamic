#!/usr/bin/env python3
"""按 spec/podcast-analysis-format.md 对成稿做机检（L1 验收）。

只查「机器能判的」：结构、条数、字数区间、版式、标点、禁词。
查不了「写得好不好」——那是 L2 抽检和 L3 人审的事。

用法：
    python3 lint_article.py article.md
    python3 lint_article.py article.md --strict   # 警告也当失败
退出码：0 通过；1 有错误；2 文件不可读
"""
from __future__ import annotations

import argparse
import re
import sys
from dataclasses import dataclass
from pathlib import Path

MODULES = ["Info", "Summary", "Takeaways", "Q & A", "Keywords", "Highlights", "Transcript"]

# 规范区间（与 format.md §1 表格一致）
SPEC = {
    "summary": (220, 300),
    "takeaways": (8, 12, 35, 80),
    "qa": (12, 16, 8, 45, 30, 450),
    "keywords": (12, 18, 45, 90),
    "highlights": (8, 12, 40, 70),
    "abstract": (90, 190),
}

BANNED = ["非常精彩", "值得反复听", "令人深思", "受益匪浅", "综上所述", "不难看出", "由此可见"]
EMOJI_RE = re.compile("[\U0001F300-\U0001FAFF\u2600-\u27BF]")
CJK_LATIN_RE = re.compile(r"([\u4e00-\u9fff])([A-Za-z])|([A-Za-z])([\u4e00-\u9fff])")
SPEAKER_N_RE = re.compile(r"\*\*Speaker\s*\d+:\*\*")
TS_RE = re.compile(r"^\[\((\d{1,2}(?::\d{1,2}){1,2})\)\]")


@dataclass
class Issue:
    level: str  # error | warn
    where: str
    msg: str

    def __str__(self) -> str:
        tag = "ERROR" if self.level == "error" else " WARN"
        return f"[{tag}] {self.where}: {self.msg}"


def ts_to_seconds(ts: str) -> int:
    parts = [int(p) for p in ts.split(":")]
    while len(parts) < 3:
        parts.insert(0, 0)
    return parts[0] * 3600 + parts[1] * 60 + parts[2]


def split_modules(text: str) -> dict[str, str]:
    out, cur, buf = {}, None, []
    for line in text.splitlines():
        m = re.match(r"^# (.+?)\s*$", line)
        if m:
            if cur:
                out[cur] = "\n".join(buf).strip()
            cur, buf = m.group(1), []
        elif cur:
            buf.append(line)
    if cur:
        out[cur] = "\n".join(buf).strip()
    return out


def check(issues: list[Issue], text: str) -> None:
    mods = split_modules(text)

    # ---------- 结构 ----------
    missing = [m for m in MODULES if m not in mods]
    for m in missing:
        issues.append(Issue("error", "结构", f"缺少模块 `# {m}`"))
    present = [m for m in MODULES if m in mods]
    if not missing and present != MODULES:
        issues.append(Issue("error", "结构", f"模块顺序不对：{present}"))

    # ---------- Info ----------
    info = mods.get("Info", "")
    for key in ("Podcast", "Episode", "Link", "Publish Time", "Save Time"):
        if not re.search(rf"^-\s+{key}\s*:", info, re.M):
            issues.append(Issue("error", "Info", f"缺少必填字段 `{key}`"))

    # ---------- Summary ----------
    s = re.sub(r"\s+", "", mods.get("Summary", ""))
    lo, hi = SPEC["summary"]
    if s:
        if not (lo <= len(s) <= hi):
            issues.append(Issue("error", "Summary", f"{len(s)} 字，超出 {lo}–{hi}"))
        if len([x for x in mods["Summary"].split("\n\n") if x.strip()]) > 1:
            issues.append(Issue("error", "Summary", "应为单一自然段"))
        n = s.count("。")
        if not (4 <= n <= 6):
            issues.append(Issue("warn", "Summary", f"{n} 个句号，建议 4–6 句"))

    # ---------- Takeaways ----------
    tk = [l for l in mods.get("Takeaways", "").splitlines() if l.strip()]
    bullets = [l for l in tk if l.startswith("* ")]
    lo, hi, clo, chi = SPEC["takeaways"]
    if not (lo <= len(bullets) <= hi):
        issues.append(Issue("error", "Takeaways", f"{len(bullets)} 条，应为 {lo}–{hi}"))
    for l in tk:
        if not l.startswith("* "):
            issues.append(Issue("error", "Takeaways", f"非 `* ` 开头：{l[:24]}"))
            continue
        n = len(l[2:].strip())
        if not (clo <= n <= chi):
            issues.append(Issue("error", "Takeaways", f"{n} 字（{clo}–{chi}）：{l[:24]}"))
    named = [l for l in bullets if re.match(r"^\* .{1,6}(认为|表示|提到)", l)]
    if len(named) > 1:
        issues.append(Issue("warn", "Takeaways", f"{len(named)} 条以「XX 认为」开头，规范只允许 1 条"))

    # ---------- Q & A ----------
    qa = mods.get("Q & A", "")
    qs = re.findall(r"(?m)^\*\*Q: (.+?)\*\*$", qa)
    as_ = re.findall(r"(?m)^A: (.+)$", qa)
    lo, hi, qlo, qhi, alo, ahi = SPEC["qa"]
    if not (lo <= len(qs) <= hi):
        issues.append(Issue("error", "Q & A", f"{len(qs)} 组，应为 {lo}–{hi}"))
    if len(qs) != len(as_):
        issues.append(Issue("error", "Q & A", f"Q {len(qs)} 个 / A {len(as_)} 个，不成对"))
    for q in qs:
        if not (qlo <= len(q) <= qhi):
            issues.append(Issue("warn", "Q & A", f"Q {len(q)} 字（{qlo}–{qhi}）：{q[:20]}"))
    for a in as_:
        n = len(a.strip())
        if not (alo <= n <= ahi):
            issues.append(Issue("warn", "Q & A", f"A {n} 字（{alo}–{ahi}）：{a[:20]}"))

    # ---------- Keywords ----------
    kw = mods.get("Keywords", "")
    if "|Keywords|Explanation|" not in kw.replace(" ", ""):
        if not re.search(r"\|\s*Keywords\s*\|\s*Explanation\s*\|", kw):
            issues.append(Issue("error", "Keywords", "表头应为 `|Keywords|Explanation|`"))
    rows = [l for l in kw.splitlines() if l.startswith("|") and not re.match(r"^\|[\s\-:|]+\|$", l)]
    rows = [r for r in rows if "Keywords" not in r]
    lo, hi, clo, chi = SPEC["keywords"]
    if not (lo <= len(rows) <= hi):
        issues.append(Issue("error", "Keywords", f"{len(rows)} 行，应为 {lo}–{hi}"))
    for r in rows:
        cells = [c.strip() for c in r.strip().strip("|").split("|")]
        if len(cells) != 2:
            issues.append(Issue("error", "Keywords", f"不是两列：{r[:30]}"))
            continue
        if not (clo <= len(cells[1]) <= chi):
            issues.append(Issue("warn", "Keywords", f"解释 {len(cells[1])} 字（{clo}–{chi}）：{cells[0]}"))

    # ---------- Highlights ----------
    hl = [l for l in mods.get("Highlights", "").splitlines() if l.strip().startswith("- [")]
    lo, hi, clo, chi = SPEC["highlights"]
    if not (lo <= len(hl) <= hi):
        issues.append(Issue("error", "Highlights", f"{len(hl)} 条，应为 {lo}–{hi}"))
    last_ts = -1
    for l in hl:
        m = re.match(r"^- \[\((\d{1,2}(?::\d{1,2}){1,2})\)\]\(([^)]*)\)\s*(.+)$", l)
        if not m:
            issues.append(Issue("error", "Highlights", f"格式不对：{l[:30]}"))
            continue
        ts, url, quote = m.groups()
        sec = ts_to_seconds(ts)
        if sec < last_ts:
            issues.append(Issue("error", "Highlights", f"时间戳回退：{ts}"))
        last_ts = sec
        lm = re.search(r"locate=(\d+)", url)
        if lm and int(lm.group(1)) != sec:
            issues.append(Issue("error", "Highlights", f"locate={lm.group(1)} 与 {ts} 不一致"))
        n = len(quote.strip())
        if not (clo <= n <= chi):
            issues.append(Issue("warn", "Highlights", f"金句 {n} 字（{clo}–{chi}）：{quote[:20]}"))

    # ---------- Transcript ----------
    tr = mods.get("Transcript", "")
    lines = tr.splitlines()
    heads = [(i, l) for i, l in enumerate(lines) if l.startswith("## ")]
    if len(heads) < 10:
        issues.append(Issue("error", "Transcript", f"只有 {len(heads)} 段，至少应有 10 段"))
    for idx, (i, l) in enumerate(heads):
        title = l[3:].strip()
        if not (10 <= len(title) <= 34):
            issues.append(Issue("warn", "Transcript", f"标题 {len(title)} 字：{title}"))
        if title.endswith(("？", "?")):
            issues.append(Issue("error", "Transcript", f"标题用了问句：{title}"))
        nxt = lines[i + 1] if i + 1 < len(lines) else ""
        if not nxt.strip():
            issues.append(Issue("error", "Transcript", f"标题后有空行（应紧接摘要）：{title}"))
            continue
        if nxt.startswith("**"):
            issues.append(Issue("error", "Transcript", f"标题后缺摘要段：{title}"))
            continue
        n = len(nxt.strip())
        lo, hi = SPEC["abstract"]
        if not (lo <= n <= hi):
            issues.append(Issue("warn", "Transcript", f"摘要 {n} 字（{lo}–{hi}）：{title}"))

    # ---------- 全局排版 ----------
    if SPEAKER_N_RE.search(text):
        n = len(SPEAKER_N_RE.findall(text))
        issues.append(Issue("error", "Transcript", f"{n} 处未解析的 `Speaker N` 标签"))
    for i, l in enumerate(text.splitlines(), 1):
        if l.startswith("```") or l.startswith("<!--"):
            continue
        if EMOJI_RE.search(l):
            issues.append(Issue("warn", f"第 {i} 行", "出现 emoji"))
        if '"' in l:
            issues.append(Issue("warn", f"第 {i} 行", "出现半角双引号"))
        plain = re.sub(r"`[^`]*`", "", l)
        if "「" in plain:
            issues.append(Issue("warn", f"第 {i} 行", "出现直角引号「」"))
        for m in CJK_LATIN_RE.finditer(plain):
            issues.append(Issue("warn", f"第 {i} 行", f"中英文之间缺空格：…{plain[max(0,m.start()-4):m.end()+4]}…"))
            break
        for w in BANNED:
            if w in plain:
                issues.append(Issue("warn", f"第 {i} 行", f"禁用词「{w}」"))


def main() -> int:
    ap = argparse.ArgumentParser(description="播客成稿机检")
    ap.add_argument("file", type=Path)
    ap.add_argument("--strict", action="store_true", help="警告也视为失败")
    args = ap.parse_args()

    if not args.file.exists():
        print(f"找不到文件：{args.file}", file=sys.stderr)
        return 2
    text = args.file.read_text(encoding="utf-8")

    issues: list[Issue] = []
    check(issues, text)

    errs = [i for i in issues if i.level == "error"]
    warns = [i for i in issues if i.level == "warn"]
    for i in errs + warns:
        print(i)
    print(f"\n错误 {len(errs)} · 警告 {len(warns)} · 共 {len(text.splitlines())} 行")
    if errs or (args.strict and warns):
        return 1
    print("L1 通过")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
