"""Собирает данные Книги Юбилеев (этап 0, решение пользователя 06.12.2026). Перевода и разметки нет.

Вход: corpus-input/jubilees-vk.json — эфиопский текст по изданию VanderKam 1989 (набор Ran HaCohen),
извлечён из страниц сайта tools/extract_jubilees_vk.py. Вступление — глава 0.

До 06.12.2026 основой был Beta maṣāḥǝft LIT1697Jubilees (редакция Ran) — отброшен: с 1:20 там от многих
стихов осталась только первая строка, а редакция EOTCed в том же файле повторяет те же потери
(ФУНДАМЕНТ §7, 06.12.2026; отчёт Gemini 138).

Выход: corpus/jubilees/Jub/NNN.json, corpus/jubilees/books.json, corpus/jubilees-build-report.json.
Слово: id j<ннннн> (сквозной номер), text, tr, lat, lang "G" — как у Еноха; bracket: true — слово в
квадратных скобках издателя (дополнение VanderKam); query: true — после слова у издателя «?».
Поправки к набору сайта — corpus-input/jubilees-vk-corrections.json (07.12.2026 З1): применяются после нумерации,
id существующих слов не сдвигаются (удалённые — пропуск, вставленные — j02092a, j02092b…); у слова поле corr.
Стих: ref (Jub.<гл>.<ст>), n, words; свидетели (И1, 06.12.2026): heb — строки Кумрана на еврейском
(corpus-input/jubilees-hebrew-verses.json), lat — латинский перевод (corpus-input/jubilees-latin.json, только текст la),
smirnov — Смирнов 1895 (corpus-input/jubilees-smirnov.json). Описание полей — DATA.md, раздел «Книга Юбилеев».
"""
import json
import sys
from pathlib import Path

import build_enoch as be

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "corpus-input" / "jubilees-vk.json"
OUT = ROOT / "corpus" / "jubilees"
REPORT = ROOT / "corpus" / "jubilees-build-report.json"
CORRECTIONS = ROOT / "corpus-input" / "jubilees-vk-corrections.json"
HEBREW = ROOT / "corpus-input" / "jubilees-hebrew-verses.json"
LATIN = ROOT / "corpus-input" / "jubilees-latin.json"
SMIRNOV = ROOT / "corpus-input" / "jubilees-smirnov.json"
HEB_SHOWN = ("точно", "вероятно")  # «предположительно» остаётся в файле привязки, в читалку не идёт (как у Еноха)


def word_id(n):
    return f"j{n:05d}"


def load_corrections():
    """Поправки к набору Ran HaCohen: corpus-input/jubilees-vk-corrections.json (схема id и операции — в паспорте файла и в DATA.md)."""
    if not CORRECTIONS.exists():
        return []
    return json.loads(CORRECTIONS.read_text(encoding="utf-8"))["corrections"]


def load_witnesses():
    """Свидетели стихов: {ref: {"heb": [...], "lat": [...], "smirnov": [...]}} и сведения для отчёта."""
    by, info = {}, {}
    if HEBREW.exists():
        hd = json.loads(HEBREW.read_text(encoding="utf-8"))
        n = 0
        for ln in hd["lines"]:
            if ln["confidence"] not in HEB_SHOWN:
                continue
            n += 1
            for ref in ln["refs"]:
                by.setdefault(ref, {}).setdefault("heb", []).append(
                    {"scroll": ln["scroll"], "fragment": ln["fragment"], "line": ln["line"],
                     "confidence": ln["confidence"], "text": ln["text"]})
        info["hebrew"] = {"file": HEBREW.name, "lines": len(hd["lines"]), "linesShown": n}
    if LATIN.exists():
        for ref, v in json.loads(LATIN.read_text(encoding="utf-8"))["verses"].items():
            if v.get("la"):  # сноски Charles (note) в читалку не идут
                by.setdefault(ref, {})["lat"] = [{"text": v["la"], "conf": v.get("conf")}]
    if SMIRNOV.exists():
        for ref, v in json.loads(SMIRNOV.read_text(encoding="utf-8"))["verses"].items():
            if v.get("ru"):
                _, c, n = ref.split(".")
                by.setdefault(ref, {})["smirnov"] = [{"c": int(c), "v": int(n), "text": v["ru"], "conf": v.get("conf")}]
    return by, info


def apply_corrections(chapters, items):
    """chapters: {глава: [{"ref", "n", "words": [запись слова]}]}; запись слова — {"id", "text", ...}.

    Нумерация id уже проставлена по jubilees-vk.json и НЕ меняется: replace/merge оставляют id первого слова,
    delete оставляет пропуск, insert даёт слова с id «<id предыдущего слова><буква>». Несовпадение «было» с
    корпусом — остановка сборки. Возвращает {"replaced", "merged", "deleted", "inserted"}.
    """
    pos = {}
    for c, verses in chapters.items():
        for vi, v in enumerate(verses):
            for wi, w in enumerate(v["words"]):
                pos[w["id"]] = (c, vi, wi)
    touched = {}
    delete = set()
    inserts = {}
    stat = {"replaced": 0, "merged": 0, "deleted": 0, "inserted": 0}

    def find(item, wid):
        if wid not in pos:
            raise SystemExit(f"{CORRECTIONS.name}: {item['id']}: нет слова {wid}")
        if wid in touched:
            raise SystemExit(f"{CORRECTIONS.name}: {item['id']}: слово {wid} уже изменено поправкой {touched[wid]}")
        touched[wid] = item["id"]
        c, vi, wi = pos[wid]
        v = chapters[c][vi]
        if v["ref"] != item["ref"]:
            raise SystemExit(f"{CORRECTIONS.name}: {item['id']}: слово {wid} в {v['ref']}, в поправке {item['ref']}")
        return v["words"][wi]

    for item in items:
        op = item["op"]
        if op == "replace":
            w = find(item, item["word"])
            if w["text"] != item["was"]:
                raise SystemExit(f"{CORRECTIONS.name}: {item['id']}: {w['id']} — «{w['text']}», в поправке «{item['was']}»")
            w["text"], w["corr"] = item["now"], item["id"]
            stat["replaced"] += 1
        elif op == "merge":
            ws = [find(item, wid) for wid in item["words"]]
            if [w["text"] for w in ws] != item["was"].split():
                raise SystemExit(f"{CORRECTIONS.name}: {item['id']}: слова {[w['text'] for w in ws]}, в поправке «{item['was']}»")
            c0, vi0, wi0 = pos[item["words"][0]]
            for k, wid in enumerate(item["words"][1:], 1):
                if pos[wid] != (c0, vi0, wi0 + k):
                    raise SystemExit(f"{CORRECTIONS.name}: {item['id']}: слова не подряд в одном стихе")
                delete.add(wid)
            if "".join(w["text"] for w in ws) != item["now"]:
                raise SystemExit(f"{CORRECTIONS.name}: {item['id']}: «{item['now']}» не равно склейке слов")
            ws[0]["text"], ws[0]["corr"] = item["now"], item["id"]
            stat["merged"] += 1
        elif op == "delete":
            ws = [find(item, wid) for wid in item["words"]]
            if " ".join(w["text"] for w in ws) != item["was"]:
                raise SystemExit(f"{CORRECTIONS.name}: {item['id']}: слова «{' '.join(w['text'] for w in ws)}», в поправке «{item['was']}»")
            delete.update(item["words"])
            stat["deleted"] += len(ws)
        elif op == "insert":
            wid = item["after"]
            find(item, wid)  # слово должно быть, того же стиха; само оно не меняется
            touched.pop(wid)
            if wid in inserts:
                raise SystemExit(f"{CORRECTIONS.name}: {item['id']}: после {wid} уже вставляют")
            if len(item["words"]) > 26:
                raise SystemExit(f"{CORRECTIONS.name}: {item['id']}: больше 26 слов")
            inserts[wid] = item
            stat["inserted"] += len(item["words"])
        else:
            raise SystemExit(f"{CORRECTIONS.name}: {item['id']}: неизвестная операция {op}")
    for wid, item in inserts.items():
        if wid in delete:
            raise SystemExit(f"{CORRECTIONS.name}: {item['id']}: вставка после удалённого слова {wid}")
    for c, verses in chapters.items():
        for v in verses:
            words = []
            for w in v["words"]:
                if w["id"] in delete:
                    continue
                words.append(w)
                item = inserts.get(w["id"])
                if item:
                    for k, text in enumerate(item["words"]):
                        words.append({"id": w["id"] + "abcdefghijklmnopqrstuvwxyz"[k], "text": text, "corr": item["id"]})
            if not words:
                raise SystemExit(f"{v['ref']}: стих остался без слов")
            v["words"] = words
    return stat


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    data = json.loads(SRC.read_text(encoding="utf-8"))
    (OUT / "Jub").mkdir(parents=True, exist_ok=True)
    total = 0
    report = {"source": "corpus-input/jubilees-vk.json (VanderKam 1989, набор Ran HaCohen)",
              "chapters": 0, "verses": 0, "words": 0, "translit": [], "brackets": [], "query": [], "corrections": {}}
    chapters = sorted(int(c) for c in data["chapters"])
    built = {}
    for c in chapters:
        out = []
        for n, words in data["chapters"][str(c)]:
            recs = []
            for w in words:
                w = {"text": w} if isinstance(w, str) else w
                total += 1
                rec = {"id": word_id(total), "text": w["text"]}
                for k in ("bracket", "query"):
                    if w.get(k):
                        rec[k] = True
                recs.append(rec)
            out.append({"ref": f"Jub.{c}.{n}", "n": n, "words": recs})
        built[c] = out
    items = load_corrections()
    stat = apply_corrections(built, items)
    report["corrections"] = {"file": "corpus-input/jubilees-vk-corrections.json", "items": len(items), **stat,
                             "words_before": total}
    total = 0
    witnesses, winfo = load_witnesses()
    known = {v["ref"] for c in chapters for v in built[c]}
    report["witnesses"] = {**winfo, "notInBase": sorted(set(witnesses) - known),
                           "verses": {k: sum(1 for w in witnesses.values() if k in w) for k in ("heb", "lat", "smirnov")}}
    for c in chapters:
        verses = []
        for v in built[c]:
            recs = []
            for w in v["words"]:
                total += 1
                tr, lat = be.translit_word(w["text"])
                if tr is None:
                    report["translit"].append({"id": w["id"], "text": w["text"], "error": lat})
                    lat = None
                rec = {"id": w["id"], "text": w["text"], "tr": tr, "lat": lat, "lang": "G"}
                for k in ("bracket", "query", "corr"):
                    if w.get(k):
                        rec[k] = True if k != "corr" else w[k]
                        if k != "corr":
                            report["brackets" if k == "bracket" else "query"].append({"ref": v["ref"], "id": w["id"], "text": w["text"]})
                recs.append(rec)
            item = {"ref": v["ref"], "n": v["n"], "words": recs}
            item.update(witnesses.get(v["ref"], {}))
            verses.append(item)
        (OUT / "Jub" / f"{c:03d}.json").write_text(
            json.dumps({"book": "Jub", "chapter": c, "verses": verses}, ensure_ascii=False, indent=1) + "\n", "utf-8")
        report["chapters"] += 1
        report["verses"] += len(verses)
    report["words"] = total
    (OUT / "books.json").write_text(json.dumps(
        [{"id": "Jub", "name": "Юбилеи", "chapters": max(chapters), "prologue": True, "titleGeez": data["title"]}],
        ensure_ascii=False, indent=1) + "\n", "utf-8")
    REPORT.write_text(json.dumps(report, ensure_ascii=False, indent=1) + "\n", "utf-8")
    print(f"глав {report['chapters']} (с вступлением), стихов {report['verses']}, слов {total}")
    wv = report["witnesses"]["verses"]
    print(f"свидетели: еврейский (Кумран) {wv['heb']} стихов, латынь {wv['lat']}, Смирнов {wv['smirnov']}; вне основы: {len(report['witnesses']['notInBase'])}")
    print(f"транслитерация: {len(report['translit'])}; в скобках издателя: {len(report['brackets'])}; «?»: {len(report['query'])}")


if __name__ == "__main__":
    main()
