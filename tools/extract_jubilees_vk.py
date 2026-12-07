"""Эфиопский текст Юбилеев по изданию VanderKam 1989 из страниц Ran HaCohen → corpus-input/jubilees-vk.json.

Вход (только чтение, в git не хранится): sources/jubilees-hacohen/jubil-NN.html — по главе на страницу,
таблица «эфиопский | английский». Английский перевод VanderKam не извлекается (авторское право).
Почему не Beta maṣāḥǝft LIT1697Jubilees: там с 1:20 от многих стихов осталась только первая строка
(ФУНДАМЕНТ §7, 06.12.2026).

Разбор:
- ячейка таблицы — эфиопская, если эфиопских букв в ней больше, чем латинских (знак «።» букв не считается);
- номер стиха — <span style='font-size:70%'>N</span> внутри эфиопской ячейки; номер переносится через строки
  таблицы (перенос страницы издания);
- глава 1: слова до «1» — вступление (глава 0), первые два слова «መጽሐፈ ኩፋሌ» — заглавие книги;
- глава, где у первого стиха нет номера (37), начинается со стиха 1;
- FIX — границы стихов, номера которых на сайте нет (проверено по английской колонке сайта);
- [ … ] — дополнение издателя: слова получают bracket: true; «?» внутри скобок — query: true у слова перед ним.

Выход: {"source", "title", "chapters": {"0": [[n, [слово, …]], …], …}}; слово — строка или
{"text", "bracket", "query"}.

python tools/extract_jubilees_vk.py
"""
import html
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "sources" / "jubilees-hacohen"
OUT = ROOT / "corpus-input" / "jubilees-vk.json"
TITLE = ["መጽሐፈ", "ኩፋሌ"]
ETH = re.compile(r"[ሀ-ፚ]")  # только буквы слога (U+1200–135A): «።» и другая эфиопская пунктуация ячейку эфиопской не делают
LAT = re.compile(r"[A-Za-z]")
TOKEN = re.compile(r"§(\d+)§|(\[)|(\])|(\?)|([ሀ-፠፩-፿]+)")
MARK = re.compile(r"<span style='font-size:70%'>\s*([0-9]+)\s*</span>")
# (глава, стих, первые слова стиха): номера на сайте нет
FIX = [
    (26, 33, ["ወአውሥአ", "ይስሐቅ", "ወይቤሎ", "ናሁ", "እምጠለ"]),  # англ. колонка: «33 Isaac said in reply to him»
]


def parse(path, chapter):
    """[[стих, слово-запись]] главы в порядке текста."""
    t = MARK.sub(r" §\1§ ", path.read_text(encoding="utf-8"))
    out = []
    v = 0 if chapter == 1 else 1
    depth = 0
    for td in re.findall(r"<td[^>]*>(.*?)</td>", t, re.S):
        s = html.unescape(re.sub(r"<[^>]+>", " ", td))
        # колонка английская, если в ней нет эфиопских букв или латиницы больше: в гл. 32 английская ячейка
        # стихов 16–29 начинается со случайного «።» (аудит Gemini 143, 06.12.2026)
        if len(ETH.findall(s)) <= len(LAT.findall(s)):
            continue
        for m in TOKEN.finditer(s):
            num, opn, cls, q, word = m.groups()
            if num:
                v = int(num)
            elif opn:
                depth += 1
            elif cls:
                depth -= 1
                if depth < 0:
                    raise SystemExit(f"гл. {chapter}: лишняя ]")
            elif q:
                if not out:
                    raise SystemExit(f"гл. {chapter}: ? в начале")
                out[-1][1]["query"] = True
            else:
                rec = {"text": word}
                if depth:
                    rec["bracket"] = True
                out.append([v, rec])
    if depth:
        raise SystemExit(f"гл. {chapter}: не закрыта [")
    for c, n, head in FIX:
        if c != chapter:
            continue
        ws = [r["text"] for _, r in out]
        hits = [i for i in range(len(ws)) if ws[i:i + len(head)] == head]
        if len(hits) != 1 or out[hits[0] - 1][0] != n - 1:
            raise SystemExit(f"FIX {c}:{n} не встал: {hits}")
        i = hits[0]
        while i < len(out) and out[i][0] == n - 1:
            out[i][0] = n
            i += 1
    return out


def group(pairs):
    verses = []
    for n, rec in pairs:
        if not verses or verses[-1][0] != n:
            if verses and n <= verses[-1][0]:
                raise SystemExit(f"номер стиха идёт назад: {verses[-1][0]} → {n}")
            verses.append([n, []])
        w = rec if len(rec) > 1 else rec["text"]
        verses[-1][1].append(w)
    return verses


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    chapters = {}
    for c in range(1, 51):
        pairs = parse(SRC / f"jubil-{c:02d}.html", c)
        if c == 1:
            pro = [r for n, r in pairs if n == 0]
            if [r["text"] for r in pro[:2]] != TITLE:
                raise SystemExit(f"заглавие: {[r['text'] for r in pro[:2]]}")
            chapters["0"] = group([(1, r) for r in pro[2:]])
            pairs = [p for p in pairs if p[0] != 0]
        vs = group(pairs)
        ns = [n for n, _ in vs]
        if ns != list(range(1, len(ns) + 1)):
            raise SystemExit(f"гл. {c}: номера {ns}")
        chapters[str(c)] = vs
    data = {"source": "sources/jubilees-hacohen (Ran HaCohen по VanderKam 1989)", "title": " ".join(TITLE),
            "chapters": chapters}
    OUT.write_text(json.dumps(data, ensure_ascii=False, indent=0) + "\n", "utf-8")
    nw = sum(len(w) for vs in chapters.values() for _, w in vs)
    nv = sum(len(vs) for vs in chapters.values())
    nb = sum(1 for vs in chapters.values() for _, ws in vs for w in ws if isinstance(w, dict) and w.get("bracket"))
    print(f"глав {len(chapters)} (с вступлением), стихов {nv}, слов {nw}, в скобках издателя {nb}")


if __name__ == "__main__":
    main()
