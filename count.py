import re
from pathlib import Path

PUNCT = re.compile(r"[\s\u3000，。？！、；：\"\"''《》（）…—·~@#$%^&*()_+=\[\]{}|\\:;\"'<>,.?/!`]")

file = Path("qidian/input/raw/万蛊之王/chuong_001.txt")
lines = file.read_text(encoding="utf-8").splitlines()
body = lines[2] if len(lines) > 2 else ""
chars = len(PUNCT.sub("", body))

minutes = round(chars / 300 * 60)
print(f"{chars} | {minutes // 3600:02d}:{minutes % 3600 // 60:02d}:{minutes % 60:02d}")
