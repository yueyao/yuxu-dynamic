"""Generate a Markdown draft on stdout. Never writes to the archive."""
import argparse
import datetime
import json
import sys
import uuid
from pathlib import Path

parser = argparse.ArgumentParser(description="生成草稿到标准输出，不自动写入存档。")
parser.add_argument("kind", choices=["note", "record", "source", "topic"])
parser.add_argument("title")
parser.add_argument("--event-date", type=datetime.date.fromisoformat)
schema = json.loads(Path(__file__).with_name("entry.schema.json").read_text(encoding="utf8"))
parser.add_argument("--source-type", choices=schema["properties"]["source_type"]["enum"])
parser.add_argument("--origin")
args = parser.parse_args()
if args.kind == "record" and not args.event_date:
    parser.error("记录需要 --event-date YYYY-MM-DD")
if args.kind == "source" and not (args.source_type and args.origin):
    parser.error("来源卡需要 --source-type 与 --origin")
for value in (args.title, args.origin):
    if value is not None and (not value.strip() or len(value.splitlines()) != 1 or value != value.strip()):
        parser.error("标题和出处需要单行文字，无首尾空白")
data = dict(id=str(uuid.uuid4()), title=args.title, kind=args.kind, created_at=datetime.date.today().isoformat())
if args.kind == "record":
    data["event_date"] = args.event_date.isoformat()
if args.kind == "source":
    data.update(source_type=args.source_type, origin=args.origin)
template = Path(__file__).with_name("templates") / (args.kind + ".md")
body = template.read_text(encoding="utf8").split("\n---\n", 1)[1].replace("{{标题}}", args.title)
print("---")
for key, value in data.items():
    print(key + ": " + json.dumps(value, ensure_ascii=False))
print("---")
sys.stdout.write(body)
