import re
import shutil
import sys
from pathlib import Path

INPUT_DIR = Path(sys.argv[1]) if len(sys.argv) > 1 else Path("qidian/input/raw/万蛊之王")
BATCH_SIZE = 3
OUTPUT_DIR = Path("qidian/input/merge") / INPUT_DIR.name

def chapter_num(name):
    return int(re.search(r"(\d+)", name).group(1))

chapters = sorted(
    (f for f in INPUT_DIR.iterdir() if re.match(r"chuong_\d+\.txt$", f.name)),
    key=lambda f: chapter_num(f.name),
)

shutil.rmtree(OUTPUT_DIR, ignore_errors=True)
OUTPUT_DIR.mkdir(parents=True)

print(f"Merged {len(chapters)} files ->")
for i in range(0, len(chapters), BATCH_SIZE):
    batch = chapters[i : i + BATCH_SIZE]
    parts = [f.read_text(encoding="utf-8").strip() + "\n" for f in batch]
    out = OUTPUT_DIR / f"merge_{chapter_num(batch[-1].name):03d}.txt"
    out.write_text("\n\n".join(parts), encoding="utf-8")
    print("  " + str(out))
