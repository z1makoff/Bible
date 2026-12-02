"""Значок ○ в 1 Енохе по пунктам статьи Дильмана (решение пользователя 01.12.2026, ФУНДАМЕНТ §6 (г)).

Два шага.

1. --import <tsv>: недостающие значения из выписки по Дильману (аудит Gemini 118, цитаты сверены
   Opus 02.12) записываются в карточку `decisions/geez/L….json` полем `dillmannOther`:
   [{"p": пункт статьи, "lat": латынь пункта (до 12 слов), "ru": русское значение, "late": true|false}].
   Пустой список — статья прочитана, других значений нет.

2. Без --import: каждому переведённому слову Еноха (фрагмент с `s`, карточка `kind: "word"`) значок
   собирается заново: другие значения карточки + `dillmannOther`, кроме поздних церковных (`late`) и
   неизвестных («?»). Нет других значений — значка нет, но уже стоящий значок не снимается
   (он мог различать пункты, у которых одно русское слово). Остальные прежние тексты заменяются.

Запуск (из reader/):
  python tools/enoch_circles.py --import ../аудит-gemini/118_другие-значения.tsv
  python tools/enoch_circles.py --dry-run
  python tools/enoch_circles.py
"""
import csv
import json
import sys
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
GEEZ = ROOT / "decisions" / "geez"


def read_json(path):
    raw = path.read_bytes()
    return json.loads(raw.decode("utf-8")), b"\r\n" in raw[:4000]


def write_json(path, data, crlf):
    text = json.dumps(data, ensure_ascii=False, indent=1) + "\n"
    if crlf:
        text = text.replace("\n", "\r\n")
    path.write_bytes(text.encode("utf-8"))


def import_tsv(tsv):
    rows = list(csv.reader(open(tsv, encoding="utf-8"), delimiter="\t"))[1:]
    by_n = {}
    for r in rows:
        n, display, point, lat, ru, conf = (r + [""] * 6)[:6]
        lst = by_n.setdefault(n, [])
        if point.strip() in ("—", "") or ru.strip() == "нет":
            continue
        lst.append({"p": point.strip(), "lat": lat.strip(), "ru": ru.strip(), "late": conf.strip() == "позднее"})
    done = 0
    for path in sorted(GEEZ.glob("L*.json")):
        card, crlf = read_json(path)
        if card.get("n") not in by_n:
            continue
        new = by_n[card["n"]]
        if card.get("dillmannOther") == new:
            continue
        card["dillmannOther"] = new
        card.setdefault("history", []).append({
            "date": "2026-12-02", "by": "claude",
            "change": f"dillmannOther: {len(new)} других значений по Дильману (аудит Gemini 118, цитаты сверены)"})
        write_json(path, card, crlf)
        done += 1
    print(f"карточек обновлено: {done}; в выписке: {len(by_n)}")


def ru_list(items):
    seen, out = set(), []
    for x in items:
        if x and x not in seen:
            seen.add(x)
            out.append(f"«{x}»")
    return out


def circle_text(card, sid):
    cur = next((s for s in card.get("senses", []) if s["id"] == sid), None)
    if cur is None:
        return None
    from_card = [s["ru"] for s in card["senses"] if s["id"] != sid and s.get("ru") and s["ru"] != cur["ru"]]
    from_dill = [d["ru"] for d in card.get("dillmannOther", []) if not d.get("late") and d["ru"] not in ("?", "")]
    others = ru_list(from_card + from_dill)
    others = [o for o in others if o != f"«{cur['ru']}»"]
    if not others:
        return ""
    label = "другое значение" if len(others) == 1 else "другие значения"
    return f"{card['display']} (Дильман {card['n']}) — здесь «{cur['ru']}»; {label}: {', '.join(others)}."


def main(argv):
    if "--import" in argv:
        import_tsv(Path(argv[argv.index("--import") + 1]))
        return
    dry = "--dry-run" in argv
    cards = {}
    for path in GEEZ.glob("L*.json"):
        c, _ = read_json(path)
        cards[c["key"]] = c
    morph = {}
    for path in (ROOT / "morph" / "enoch").glob("*.json"):
        m, _ = read_json(path)
        for wid, w in m["words"].items():
            morph[wid] = [s["lemma"] for s in w["segs"] if s.get("lemma")]
    stat = Counter()
    for path in sorted((ROOT / "translations" / "1En").glob("*.json")):
        data, crlf = read_json(path)
        changed = False
        for verse in data["verses"]:
            for sp in verse["spans"]:
                if "s" not in sp or sp.get("k"):
                    continue
                pairs = list(sp["s"].items()) if isinstance(sp["s"], dict) else [(sp["w"][0], sp["s"])]
                texts, word_cards = [], 0
                for wid, sid in pairs:
                    card = next((cards[L] for L in morph.get(wid, []) if L in cards
                                 and any(s["id"] == sid for s in cards[L].get("senses", []))), None)
                    if card is None or card.get("kind") != "word":
                        continue
                    word_cards += 1
                    t = circle_text(card, sid)
                    if t:
                        texts.append(t)
                if not word_cards:
                    stat["не слово (не тронуто)"] += 1 if sp.get("v") else 0
                    continue
                new = " ".join(texts)
                old = sp.get("v", "")
                if not new and old:
                    # значок поставлен вручную по различию, которого нет в русских словах (п.a/п.b «двери»)
                    stat["прежний оставлен"] += 1
                    continue
                if new == old:
                    stat["без изменений"] += 1
                    continue
                stat["поставлено" if not old else ("снято" if not new else "заменено")] += 1
                if new:
                    sp["v"] = new
                else:
                    sp.pop("v", None)
                changed = True
        if changed and not dry:
            write_json(path, data, crlf)
    print(("нужно: " if dry else "сделано: ") + ", ".join(f"{k} {v}" for k, v in stat.items()))


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    main(sys.argv[1:])
