#!/usr/bin/env python3
"""把播客逐字稿切成可投喂给模型的分块，并生成 manifest。

为什么需要它：一份 3 小时播客的逐字稿约 12 万字，远超单次上下文。
方案要求「先切段、再逐段加工、最后合并」，本脚本负责最容易被做错的那一步——
在话题边界切、带上时间范围、可断点续跑。

输入：带 `## 小节标题`、`**说话人:**`、`[(mm:ss)](链接)` 的 Markdown 逐字稿
      （Podwise 导出格式即可；没有标题的纯文本也能切，退化为按对话块切）
输出：chunk-01.md … chunk-NN.md + manifest.json

用法：
    python3 transcript_chunker.py <input.md> --out-dir <dir>
    python3 transcript_chunker.py <input.md> --out-dir <dir> --size 15000
    python3 transcript_chunker.py <input.md> --stats      # 只看统计，不写文件
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from dataclasses import dataclass, asdict
from pathlib import Path

TS_RE = re.compile(r"\[\((\d{1,2}(?::\d{1,2}){1,2})\)\]")
SECTION_RE = re.compile(r"(?m)^##\s+(.+)$")
SPEAKER_RE = re.compile(r"(?m)^\*\*(.+?):\*\*\s*$")
INFO_RE = re.compile(r"(?m)^-\s+(Podcast|Episode|Link|Publish Time|Save Time)\s*:\s*(.+)$")


def ts_to_seconds(ts: str) -> int:
    """'06:13' -> 373, '3:01:13' -> 10873."""
    parts = [int(p) for p in ts.split(":")]
    while len(parts) < 3:
        parts.insert(0, 0)
    h, m, s = parts
    return h * 3600 + m * 60 + s


def seconds_to_ts(sec: int) -> str:
    h, rem = divmod(sec, 3600)
    m, s = divmod(rem, 60)
    return f"{h}:{m:02d}:{s:02d}" if h else f"{m:02d}:{s:02d}"


def timestamps(text: str) -> list[int]:
    return [ts_to_seconds(t) for t in TS_RE.findall(text)]


@dataclass
class Section:
    title: str
    body: str

    @property
    def start(self) -> int | None:
        ts = timestamps(self.body)
        return ts[0] if ts else None

    @property
    def end(self) -> int | None:
        ts = timestamps(self.body)
        return ts[-1] if ts else None

    def __len__(self) -> int:
        return len(self.body)


def parse(path: Path) -> tuple[dict[str, str], list[Section]]:
    text = path.read_text(encoding="utf-8")
    info = {k: v.strip() for k, v in INFO_RE.findall(text)}

    # 只取 # Transcript 之后的内容；没有就整篇当正文
    m = re.search(r"(?m)^#\s+Transcript\s*$", text)
    body = text[m.end():] if m else text

    parts = SECTION_RE.split(body)
    sections: list[Section] = []
    for i in range(1, len(parts) - 1, 2):
        sections.append(Section(title=parts[i].strip(), body=parts[i + 1].strip()))
    if not sections:  # 没有二级标题：整篇一段
        sections = [Section(title="全文", body=body.strip())]
    return info, sections


def split_oversize(sec: Section, size: int) -> list[Section]:
    """单个小节超过 size 时，按对话块边界再切。"""
    if len(sec) <= size:
        return [sec]
    blocks = re.split(r"(?m)^(?=\*\*[^*]+:\*\*\s*$)", sec.body)
    out, buf = [], ""
    for b in blocks:
        if buf and len(buf) + len(b) > size:
            out.append(Section(f"{sec.title}（续 {len(out) + 1}）", buf.strip()))
            buf = ""
        buf += b
    if buf.strip():
        out.append(Section(f"{sec.title}（续 {len(out) + 1}）", buf.strip()))
    return out


def build_chunks(sections: list[Section], size: int, min_size: int) -> list[list[Section]]:
    expanded: list[Section] = []
    for s in sections:
        expanded.extend(split_oversize(s, size))

    chunks, cur, cur_len = [], [], 0
    for s in expanded:
        if cur and cur_len + len(s) > size:
            chunks.append(cur)
            cur, cur_len = [], 0
        cur.append(s)
        cur_len += len(s)
    if cur:
        chunks.append(cur)

    # 末块过短时，从小节边界回补，避免出现几百字的碎块
    if len(chunks) > 1 and sum(len(s) for s in chunks[-1]) < min_size:
        tail = chunks[-1]
        cap = int(size * 1.15)
        while (
            len(chunks) > 1
            and chunks[-2]
            and sum(len(s) for s in tail) < min_size
            and sum(len(s) for s in tail) + len(chunks[-2][-1]) <= cap
        ):
            tail.insert(0, chunks[-2].pop())
        chunks[-1] = tail
        if not chunks[-2]:
            chunks.pop(-2)
    return chunks


def render(chunk: list[Section], idx: int, total: int, info: dict[str, str]) -> str:
    starts = [s.start for s in chunk if s.start is not None]
    ends = [s.end for s in chunk if s.end is not None]
    span = f"{seconds_to_ts(min(starts))}–{seconds_to_ts(max(ends))}" if starts and ends else "未知"

    head = [f"<!-- chunk {idx}/{total} | 音频 {span} | {len(''.join(s.body for s in chunk))} 字 -->", ""]
    for key in ("Podcast", "Episode"):
        if info.get(key):
            head.append(f"<!-- {key}: {info[key]} -->")
    head.append("")
    out = ["\n".join(head)]
    for s in chunk:
        out.append(f"## {s.title}\n{s.body}\n")
    return "\n".join(out)


def main() -> int:
    ap = argparse.ArgumentParser(description="播客逐字稿分块")
    ap.add_argument("input", type=Path)
    ap.add_argument("--out-dir", type=Path, default=None)
    ap.add_argument("--size", type=int, default=12000, help="每块目标字符数（默认 12000）")
    ap.add_argument("--min-size", type=int, default=3000, help="末块回补阈值（默认 3000，回补不越过 1.15×上限）")
    ap.add_argument("--stats", action="store_true", help="只打印统计")
    args = ap.parse_args()

    if not args.input.exists():
        print(f"找不到文件：{args.input}", file=sys.stderr)
        return 1

    info, sections = parse(args.input)
    total_chars = sum(len(s) for s in sections)
    all_ts = [t for s in sections for t in timestamps(s.body)]

    print(f"文件        : {args.input.name}")
    print(f"节目        : {info.get('Episode', '（未识别）')}")
    print(f"小节数      : {len(sections)}")
    print(f"正文字符    : {total_chars:,}")
    if all_ts:
        print(f"音频范围    : {seconds_to_ts(min(all_ts))} – {seconds_to_ts(max(all_ts))}")

    chunks = build_chunks(sections, args.size, args.min_size)
    sizes = [sum(len(s) for s in c) for c in chunks]
    print(f"分块数      : {len(chunks)}（目标 {args.size} 字/块）")
    print(f"块大小      : min {min(sizes):,} / max {max(sizes):,} / avg {sum(sizes)//len(sizes):,}")
    print(f"预算 token  : 约 {int(total_chars/2.2):,}–{int(total_chars/1.6):,}（中文 1.6–2.2 字/token，含格式开销）")

    if args.stats or args.out_dir is None:
        return 0

    args.out_dir.mkdir(parents=True, exist_ok=True)
    manifest = {
        "source": str(args.input),
        "episode": info.get("Episode"),
        "podcast": info.get("Podcast"),
        "link": info.get("Link"),
        "total_chars": total_chars,
        "sections": len(sections),
        "duration_hint": (
            f"{seconds_to_ts(min(all_ts))}–{seconds_to_ts(max(all_ts))}" if all_ts else None
        ),
        "chunks": [],
    }
    for i, chunk in enumerate(chunks, 1):
        name = f"chunk-{i:02d}.md"
        (args.out_dir / name).write_text(render(chunk, i, len(chunks), info), encoding="utf-8")
        starts = [s.start for s in chunk if s.start is not None]
        ends = [s.end for s in chunk if s.end is not None]
        manifest["chunks"].append(
            {
                "index": i,
                "file": name,
                "chars": sum(len(s) for s in chunk),
                "start": seconds_to_ts(min(starts)) if starts else None,
                "end": seconds_to_ts(max(ends)) if ends else None,
                "sections": [s.title for s in chunk],
            }
        )

    (args.out_dir / "manifest.json").write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    print(f"\n已写入      : {args.out_dir}/ （{len(chunks)} 个分块 + manifest.json）")
    for c in manifest["chunks"]:
        print(f"  {c['file']}  {c['chars']:>6,} 字  {c['start']}–{c['end']}  {len(c['sections'])} 个小节")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
