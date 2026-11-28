"""Ставит значок ○ (поле «v» у фрагмента) на каждое переведённое слово ВЗ, у карточки которого
больше одного значения (решение пользователя 25.11.2026, ФУНДАМЕНТ §6; ПРАВИЛА §4).

Текст значка собирается из карточки: «ben (1121a) — «сын»; другие значения: «дети», «в возрасте».»
Уже стоящие значки не трогает. Формат файла (отступ, переносы строк) сохраняется.

Запуск (из reader/):
  python tools/add_circles.py --dry-run        — только посчитать
  python tools/add_circles.py                  — все главы ВЗ
  python tools/add_circles.py Num 26           — одна глава
  --refresh   заодно обновить устаревшие значки, собранные этим же сценарием (у карточки появилось
              значение); значки, написанные вручную, не трогаются
"""
import json
import re
import sys
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def load_lexicon():
    return {p.stem: json.loads(p.read_text("utf-8")) for p in (ROOT / "decisions" / "lexicon").glob("*.json")}


def senses(card):
    return [s for s in card.get("senses", []) if s.get("ru")]


def circle_text(card, sense_id):
    ss = senses(card)
    cur = next(s for s in ss if s["id"] == sense_id)
    others = [f"«{s['ru']}»" for s in ss if s["id"] != sense_id]
    label = "другое значение" if len(others) == 1 else "другие значения"
    return f"{card.get('display', card['key'])} ({card['key']}) — «{cur['ru']}»; {label}: {', '.join(others)}."


def is_generated(text, card):
    """Значок собран этим сценарием (а не написан вручную) — его можно пересобрать."""
    head = re.escape(f"{card.get('display', card['key'])} ({card['key']}) — «")
    return re.fullmatch(head + r"[^«»]+»; (другое значение|другие значения): «[^«»]+»(, «[^«»]+»)*\.", text) is not None


def lemma_of(word, sense_id, lex):
    for seg in word["segs"]:
        lem = seg.get("lemma")
        if lem in lex and any(s.get("id") == sense_id for s in lex[lem].get("senses", [])):
            return lem
    return None


def process(path, lex, dry, refresh=False):
    raw = path.read_bytes()
    crlf = b"\r\n" in raw[:4000]
    data = json.loads(raw.decode("utf-8"))
    book, chap = path.parent.name, int(path.stem)
    # слова всей книги: фрагмент может ссылаться на слово соседней главы (другая нумерация стихов)
    words = {}
    for cp in sorted((ROOT / "corpus" / "ot" / book).glob("*.json")):
        corpus = json.loads(cp.read_text("utf-8"))
        for v in corpus["verses"]:
            for w in v["words"]:
                words[w["id"]] = w
                for q in w.get("qere", []):  # кере: в тексте может стоять чтение масоретов
                    words[q["id"]] = q
    if not words:
        return Counter()
    added = Counter()
    for verse in data["verses"]:
        for span in verse["spans"]:
            if "s" not in span:
                continue
            pairs = list(span["s"].items()) if isinstance(span["s"], dict) else [(span["w"][0], span["s"])]
            if span.get("v"):
                if refresh and len(pairs) == 1:
                    wid, sid = pairs[0]
                    word = words.get(wid)
                    lem = lemma_of(word, sid, lex) if word else None
                    if lem and len(senses(lex[lem])) > 1 and is_generated(span["v"], lex[lem]):
                        new = circle_text(lex[lem], sid)
                        if new != span["v"]:
                            span["v"] = new
                            added[lem] += 1
                continue
            texts = []
            for wid, sid in pairs:
                word = words.get(wid)
                lem = lemma_of(word, sid, lex) if word else None
                if lem and len(senses(lex[lem])) > 1:
                    texts.append(circle_text(lex[lem], sid))
                    added[lem] += 1
            if texts:
                span["v"] = " ".join(texts)
    if added and not dry:
        text = json.dumps(data, ensure_ascii=False, indent=1) + "\n"
        if crlf:
            text = text.replace("\n", "\r\n")
        path.write_bytes(text.encode("utf-8"))
    return added


def main(argv):
    dry = "--dry-run" in argv
    refresh = "--refresh" in argv
    args = [a for a in argv if a not in ("--dry-run", "--refresh")]
    lex = load_lexicon()
    if len(args) == 2:
        paths = [ROOT / "translations" / "ot" / args[0] / f"{int(args[1]):03d}.json"]
    else:
        paths = sorted((ROOT / "translations" / "ot").glob("*/*.json"))
    total = Counter()
    for p in paths:
        got = process(p, lex, dry, refresh)
        if got:
            print(f"{p.parent.name} {p.stem}: {sum(got.values())}")
        total += got
    what = "поставить или обновить" if refresh else "поставить"
    print(f"{'нужно ' + what if dry else 'сделано'} ○: {sum(total.values())} (лемм: {len(total)})")


if __name__ == "__main__":
    main(sys.argv[1:])
