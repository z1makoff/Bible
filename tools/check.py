"""Проверка решений, переводов и трактовок по правилам (ПРАВИЛА.md, DATA.md).

Запуск: python tools/check.py            — всё
        python tools/check.py Gen 1      — одна глава ВЗ (и словарь decisions/lexicon)
        python tools/check.py 1En 1      — глава 1 Еноха (и словарь decisions/geez)
Код возврата 1, если есть ошибки. Предупреждения главу не останавливают.
"""
import json
import re
import sys
from functools import lru_cache
from pathlib import Path

import books

ROOT = Path(__file__).resolve().parent.parent
CORPUS = ROOT / "corpus"
LEXICON = ROOT / "decisions" / "lexicon"
TRANSLATIONS = ROOT / "translations" / "ot"
GEEZ_LEXICON = ROOT / "decisions" / "geez"
ENOCH_TRANSLATIONS = ROOT / "translations" / "1En"
ENOCH_CORPUS = CORPUS / "enoch" / "1En"
ENOCH_MORPH = ROOT / "morph" / "enoch"
GEEZ_LEXEMES = CORPUS / "geez-lexemes.json"
INTERPRETATIONS = ROOT / "interpretations"

KINDS = {"word", "name", "divine", "function", "keep"}
SPAN_KINDS = {None, "lat", "fn", "ins", "p"}
GRADES = {"entailed", "strong", "supported", "plausible", "compatible", "speculative", "contradicted"}
OMIT_REASONS = {"et": "метка прямого дополнения"}
STATUSES = {"draft", "approved"}
CHAPTER_STATUSES = {"draft", "ready", "reviewed"}


class Report:
    def __init__(self):
        self.errors, self.warnings = [], []

    def error(self, where, msg):
        self.errors.append(f"{where}: {msg}")

    def warn(self, where, msg):
        self.warnings.append(f"{where}: {msg}")


# Правила 1.3 добавили только раздел о Енохе, 1.4 — перфект с «и» (главы с такими формами
# помечены 1.4): главы ВЗ с отметкой 1.2 действуют.
OT_RULES = ("1.2",)


def rules_version():
    m = re.search(r"Версия (\d+\.\d+)", (ROOT / "ПРАВИЛА.md").read_text("utf-8"))
    return m.group(1) if m else None


@lru_cache(maxsize=None)
def lexemes():
    return json.loads((CORPUS / "lexemes.json").read_text("utf-8"))


@lru_cache(maxsize=None)
def occurrence_verses():
    occ = json.loads((CORPUS / "occurrences.json").read_text("utf-8"))
    return {k: {ref for ref, _ in v} for k, v in occ.items()}


@lru_cache(maxsize=None)
def corpus_chapter(book, chapter):
    if book == "1En":
        path = ENOCH_CORPUS / f"{chapter:03d}.json"
    else:
        path = CORPUS / "ot" / book / f"{chapter:03d}.json"
    return json.loads(path.read_text("utf-8")) if path.exists() else None


@lru_cache(maxsize=None)
def geez_lexemes():
    if not GEEZ_LEXEMES.exists():
        return {}
    return json.loads(GEEZ_LEXEMES.read_text("utf-8"))


@lru_cache(maxsize=None)
def enoch_morph(chapter):
    path = ENOCH_MORPH / f"{chapter:03d}.json"
    if not path.exists():
        return {}
    data = json.loads(path.read_text("utf-8"))
    return data.get("words") or {}


def enoch_word(chapter, word):
    """Лемма и статус берутся из morph/enoch, если разметка этой главы есть."""
    morph = enoch_morph(chapter).get(word["id"])
    if not morph:
        return word
    over = dict(word)
    if morph.get("segs"):
        over["segs"] = morph["segs"]
    for key in ("status", "gram", "alts", "note"):
        if key in morph:
            over[key] = morph[key]
    return over


@lru_cache(maxsize=None)
def enoch_lemma_verses():
    """Лемма → места 1En.c.v, где она стоит в разметке стиха."""
    out = {}
    if not ENOCH_CORPUS.exists():
        return out
    for path in sorted(ENOCH_CORPUS.glob("*.json")):
        chapter = json.loads(path.read_text("utf-8"))
        number = chapter.get("chapter") or int(path.stem)
        for verse in chapter.get("verses", []):
            ref = verse.get("ref") or f"1En.{number}.{verse['n']}"
            for word in verse.get("words", []):
                for lemma in content_lemmas(enoch_word(number, word)):
                    out.setdefault(lemma, set()).add(ref)
    return out


def clear_enoch_caches():
    corpus_chapter.cache_clear()
    geez_lexemes.cache_clear()
    enoch_morph.cache_clear()
    enoch_lemma_verses.cache_clear()


GEEZ_CHAR = re.compile(r"[\u1200-\u137F]")
DILLMANN_EVIDENCE = re.compile(r"^Dillmann:\s*(\S.*)$")
ENOCH_REF = re.compile(r"^1En\.(\d+)\.(\d+)$")
NAME_KEY = re.compile(r"N-[A-Za-z][A-Za-z0-9\-]*")


def enoch_ref_exists(ref):
    m = ENOCH_REF.fullmatch(str(ref).strip())
    if not m:
        return False
    chapter = corpus_chapter("1En", int(m.group(1)))
    return bool(chapter) and any(verse["n"] == int(m.group(2)) for verse in chapter["verses"])


def cite_in_text(cite, text):
    """Ссылка Дильмана целиком, а не как начало более длинного номера стиха."""
    return re.search(re.escape(cite.strip()) + r"(?!\d)", text) is not None


def dillmann_cite_state(article, cite):
    """ok — ссылка в смысле рядом с геэзом; nogez — ссылка без геэзского примера; missing — нет в тексте."""
    seen = False
    for sense in article.get("senses") or []:
        text = sense.get("text") or ""
        if not cite_in_text(cite, text):
            continue
        seen = True
        if GEEZ_CHAR.search(text):
            return "ok"
    return "nogez" if seen else "missing"


def ref_exists(ref):
    m = re.fullmatch(r"([1-3]?[A-Za-z]+)\.(\d+)\.(\d+)", ref)
    if not m:
        return False
    ch = corpus_chapter(m.group(1), int(m.group(2)))
    return bool(ch) and any(v["n"] == int(m.group(3)) for v in ch["verses"])


def content_lemmas(word):
    return [s.get("lemma") for s in word.get("segs") or [] if s.get("lemma")]


def has_prefix(word):
    """Приставка или местоименное окончание: их можно передать отдельным служебным словом."""
    return any(s.get("prefix") or (s.get("morph") or "").startswith("S") for s in word.get("segs") or [])


def load_lexicon(rep):
    entries = {}
    for path in sorted(LEXICON.glob("*.json")):
        where = f"словарь/{path.name}"
        try:
            e = json.loads(path.read_text("utf-8"))
        except json.JSONDecodeError as exc:
            rep.error(where, f"файл не читается как JSON ({exc})")
            continue
        key = e.get("key")
        if key != path.stem:
            rep.error(where, f"ключ «{key}» не совпадает с именем файла")
        if key not in lexemes():
            rep.error(where, f"слова «{key}» нет в корпусе")
        if e.get("kind") not in KINDS:
            rep.error(where, f"неизвестный вид слова «{e.get('kind')}»")
        if not e.get("display"):
            rep.error(where, "нет латинской формы (display)")
        if e.get("status") not in STATUSES:
            rep.error(where, f"неизвестный статус «{e.get('status')}»")
        if not e.get("history"):
            rep.error(where, "нет истории изменений")
        ids = set()
        for s in e.get("senses", []):
            sid = s.get("id")
            if sid in ids:
                rep.error(where, f"значение «{sid}» повторяется")
            ids.add(sid)
            if not s.get("ru") or not s.get("stems"):
                rep.error(where, f"у значения «{sid}» нет русского слова или основ для проверки")
            if not s.get("evidence"):
                rep.error(where, f"у значения «{sid}» нет ни одного места-свидетельства")
            for ref in s.get("evidence", []):
                if not ref_exists(ref):
                    rep.error(where, f"значение «{sid}»: места {ref} нет в корпусе")
                elif ref not in occurrence_verses().get(key, set()):
                    rep.error(where, f"значение «{sid}»: в {ref} этого слова нет")
        if e.get("kind") == "keep" and not e.get("notes"):
            rep.error(where, "у слова без перевода не объяснено, почему оно не переводится")
        if e.get("kind") == "word" and not e.get("senses"):
            rep.error(where, "у обычного слова нет ни одного значения")
        entries[key] = e
    return entries


def check_name_card(e, key, where, rep):
    """Карточка имени без статьи Дильмана (N-<латиница>): kind name, формы геэза и места.

    Статьи Дильмана у такого имени нет, поэтому n и head не требуются; свидетельство —
    места 1En.c.v, где в разметке стоит эта лемма-карточка.
    """
    if not NAME_KEY.fullmatch(key or ""):
        rep.error(where, f"ключ карточки имени «{key}» должен быть вида N-<латиница>")
    if e.get("kind") != "name":
        rep.error(where, f"карточка имени должна иметь kind name, а не «{e.get('kind')}»")
    display = e.get("display")
    if not display:
        rep.error(where, "нет латинской формы (display)")
    elif key != f"N-{display}":
        rep.error(where, f"ключ «{key}» не совпадает с латинской формой «{display}» (ожидается N-{display})")
    forms = e.get("geez")
    if not forms or not isinstance(forms, list) or not all(isinstance(f, str) and f for f in forms):
        rep.error(where, "нет форм геэза (geez — непустой список строк)")
    if not e.get("notes"):
        rep.error(where, "нет заметки (notes): у Дильмана статьи нет, откуда имя")
    if e.get("status") not in STATUSES:
        rep.error(where, f"неизвестный статус «{e.get('status')}»")
    if not e.get("history"):
        rep.error(where, "нет истории изменений")
    places = e.get("places")
    if not places or not isinstance(places, list):
        rep.error(where, "нет мест (places — непустой список 1En.c.v)")
        return
    for ref in places:
        if not isinstance(ref, str) or not ENOCH_REF.fullmatch(ref.strip()):
            rep.error(where, f"место «{ref}» должно быть вида 1En.c.v")
            continue
        if not enoch_ref_exists(ref):
            rep.error(where, f"места {ref} нет в корпусе")
        elif ref.strip() not in enoch_lemma_verses().get(key, set()):
            rep.error(where, f"в {ref} этой леммы-карточки нет в разметке")


def load_geez_lexicon(rep):
    """Словарь решений геэза: та же схема, что у ВЗ, плюс n и head статьи Дильмана.

    Свидетельство — место 1En.c.v, где эта лемма стоит, или строка «Dillmann: …»,
    которая есть в тексте статьи и в том же смысле есть геэзский пример.
    Карточки имён без статьи Дильмана (N-<латиница>) проверяются отдельно.
    """
    entries = {}
    if not GEEZ_LEXICON.exists():
        return entries
    paths = sorted(GEEZ_LEXICON.glob("*.json"))
    if not paths:
        return entries
    articles = geez_lexemes()
    for path in paths:
        where = f"геэз/{path.name}"
        try:
            e = json.loads(path.read_text("utf-8"))
        except json.JSONDecodeError as exc:
            rep.error(where, f"файл не читается как JSON ({exc})")
            continue
        key = e.get("key")
        if key != path.stem:
            rep.error(where, f"ключ «{key}» не совпадает с именем файла")
        if isinstance(key, str) and key.startswith("N-"):
            check_name_card(e, key, where, rep)
            entries[key] = e
            continue
        if not isinstance(key, str) or not re.fullmatch(r"L[0-9a-fA-F]+", key):
            rep.error(where, f"ключ геэза «{key}» должен быть вида L… или N-…")
        art = articles.get(key) if isinstance(key, str) else None
        if art is None:
            rep.error(where, f"статьи «{key}» нет в словаре Дильмана")
        elif "n" not in e or "head" not in e:
            rep.error(where, "нет номера статьи (n) или заголовка (head)")
        elif str(e.get("n")) != str(art.get("n")) or e.get("head") != art.get("head"):
            rep.error(where, f"n «{e.get('n')}» или заголовок «{e.get('head')}» не совпадают "
                             f"со статьёй Дильмана (n={art.get('n')}, {art.get('head')})")
        if e.get("kind") not in KINDS:
            rep.error(where, f"неизвестный вид слова «{e.get('kind')}»")
        if not e.get("display"):
            rep.error(where, "нет латинской формы (display)")
        if e.get("status") not in STATUSES:
            rep.error(where, f"неизвестный статус «{e.get('status')}»")
        if not e.get("history"):
            rep.error(where, "нет истории изменений")
        ids = set()
        for s in e.get("senses", []):
            sid = s.get("id")
            if sid in ids:
                rep.error(where, f"значение «{sid}» повторяется")
            ids.add(sid)
            if not s.get("ru") or not s.get("stems"):
                rep.error(where, f"у значения «{sid}» нет русского слова или основ для проверки")
            evidence = s.get("evidence") or []
            if not evidence:
                rep.error(where, f"у значения «{sid}» нет ни одного места-свидетельства")
            for ref in evidence:
                if not isinstance(ref, str):
                    rep.error(where, f"значение «{sid}»: свидетельство должно быть строкой")
                    continue
                enoch = ENOCH_REF.fullmatch(ref.strip())
                dillmann = DILLMANN_EVIDENCE.fullmatch(ref.strip())
                if enoch:
                    if not enoch_ref_exists(ref):
                        rep.error(where, f"значение «{sid}»: места {ref} нет в корпусе")
                    elif ref.strip() not in enoch_lemma_verses().get(key, set()):
                        rep.error(where, f"значение «{sid}»: в {ref} этого слова нет")
                elif dillmann:
                    cite = dillmann.group(1).strip()
                    if art is None:
                        rep.error(where, f"значение «{sid}»: статью Дильмана не с чем сверить")
                    else:
                        state = dillmann_cite_state(art, cite)
                        if state == "missing":
                            rep.error(where, f"значение «{sid}»: ссылки «{cite}» нет в тексте статьи Дильмана")
                        elif state == "nogez":
                            rep.error(where, f"значение «{sid}»: у Дильмана «{cite}» без геэзского примера")
                else:
                    rep.error(where, f"значение «{sid}»: свидетельство «{ref}» — нужно место 1En.c.v "
                                     "или «Dillmann: …»")
        if e.get("kind") == "keep" and not e.get("notes"):
            rep.error(where, "у слова без перевода не объяснено, почему оно не переводится")
        if e.get("kind") == "word" and not e.get("senses"):
            rep.error(where, "у обычного слова нет ни одного значения")
        if isinstance(key, str):
            entries[key] = e
    return entries


def lat_form_ok(t, allowed):
    """Латинская форма из словаря; заглавная первая буква (начало фразы или прямой речи:
    Chata, Reshit) разрешена без исключения x (решение Opus по Чис 22–25, находка 25)."""
    return any(t == a or (a and t == a[0].upper() + a[1:]) for a in allowed)


def stem_at_word_start(stem, text):
    """Основа ищется внутри слова (при-ходить, две-сти), но короткая (1–2 буквы) — только
    в начале слова или после приставки (по-шли, на-поил): иначе «дн» находится в «сегодня»."""
    stem, text = stem.lower(), text.lower()
    if len(stem) > 2:
        return stem in text
    return re.search(r"(?<![а-яёa-z])" + RU_PREFIX + re.escape(stem), text) is not None


RU_PREFIX = r"(?:в|во|вз|вс|вы|до|за|из|ис|на|над|о|об|от|ото|по|под|пере|при|про|раз|рас|с|со|у)?"


def sense_of(span, wid):
    s = span.get("s")
    return s.get(wid) if isinstance(s, dict) else s


def check_geez_content(sp, w, keys, lex, rep, here, wid):
    """Перевод или латиница геэзского слова. Смысл s может относиться к любому сегменту.

    x снимает несовпадение основы и отсутствующее значение. Имя, титул и слово
    со словарным запретом (keep) не переводятся и с исключением.
    """
    k = sp.get("k")
    if not keys:
        rep.error(here, f"{w['tr']}: нет словарной формы в разметке")
        return
    known = []
    for lemma in keys:
        entry = lex.get(lemma)
        if entry is None:
            rep.error(here, f"{w['tr']}: для слова {lemma} нет решения в словаре")
        else:
            known.append(entry)
    if k == "lat":
        if not known:
            return
        allowed = [form for entry in known for form in [entry["display"], *entry.get("displayForms", [])]]
        if not lat_form_ok(sp["t"], allowed) and not sp.get("x"):
            rep.error(here, f"латинская форма должна быть «{'» или «'.join(allowed)}» (словарь решений)")
        return
    if not known:
        return
    words = [entry for entry in known if entry["kind"] == "word"]
    blocked = [entry for entry in known if entry["kind"] in ("name", "divine", "keep")]
    sid = sense_of(sp, wid)
    match = None
    for entry in words:
        sense = next((item for item in entry.get("senses", []) if item["id"] == sid), None)
        if sense is not None:
            match = (entry, sense)
            break
    if match is None:
        if not words and blocked:
            entry = blocked[0]
            if entry["kind"] == "keep":
                rep.error(here, f"{entry['display']}: по словарю решений это слово не переводится")
            else:
                rep.error(here, f"{entry['display']}: имена и титулы не переводятся (правила, раздел 2)")
            return
        if sp.get("x"):
            return
        shown = words[0] if words else known[0]
        rep.error(here, f"значение «{sid}» не найдено в словаре для {shown['display']}")
        return
    if not sp.get("x") and not any(stem_at_word_start(stem, sp["t"]) for stem in match[1]["stems"]):
        rep.error(here, f"для значения «{sid}» по словарю решений ожидается «{match[1]['ru']}»; "
                        "если здесь иначе, нужно исключение с причиной (x)")


LAT_TOKEN = re.compile(r"[A-Za-z][A-Za-z0-9\-]*")


def gray_name_warnings(v, words, rep, where):
    """Серая вставка, повторяющая слово корпуса из omit (имя или число без статьи Дильмана).

    Решение пользователя 25.11.2026: такие имена идут обычной латиницей с карточкой имени,
    а не серой вставкой. Здесь только предупреждение — данные правит сценарий переноса.
    """
    omit = v.get("omit", {})
    if not omit:
        return
    ins = [s for s in v.get("spans", []) if s.get("k") == "ins" and not s.get("w")]
    if not ins:
        return
    for wid, reason in omit.items():
        w = words.get(wid)
        if not w:
            continue
        reason = str(reason)
        gram = w.get("gram") or ""
        note = w.get("note") or ""
        is_name = gram == "имя" or "имя" in note or "имя" in reason
        is_number = gram.startswith("числ") or gram == "число"
        if not (is_name or is_number):
            continue
        lat = (w.get("lat") or "").lower()
        for s in ins:
            t = s.get("t", "")
            core = next((m for m in LAT_TOKEN.findall(t) if m[0].isupper()), None)
            if is_name and core and (core.lower() == lat
                                     or re.search(r"(?<![A-Za-z])" + re.escape(core) + r"(?![A-Za-z])", reason)):
                rep.warn(where, f"{w.get('tr')} ({wid}): имя есть в тексте — дай латиницей (k: lat, карточка имени), "
                                f"а не серой вставкой «{t}»")
                break
            if is_number and t and t in reason:
                rep.warn(where, f"{w.get('tr')} ({wid}): число есть в тексте — дай латиницей или числительным, "
                                f"а не серой вставкой «{t}»")
                break


GEEZ_DIGITS = re.compile(r"^[፩-፼]+$")


def digit_warnings(v, words, lex, rep, where):
    """Цифра ed1 внутри слова (сегмент ፩…፼) без своего фрагмента.

    Решение Opus 27.11.2026 (как 6:6, 60:1): число из текста — русское числительное
    со спаном w:[id] и значением цифры, а не серая вставка и не служебный фрагмент.
    Предупреждение, если у цифры нет леммы или ни один фрагмент слова не несёт значения её леммы.
    Слова из omit не проверяются: там своя причина (и gray_name_warnings).
    """
    omit = v.get("omit", {})
    spans = [s for s in v.get("spans", []) if s.get("k") not in ("ins", "p", "fn")]
    for wid, w in words.items():
        if wid in omit:
            continue
        digits = [s for s in w.get("segs") or [] if GEEZ_DIGITS.match(s.get("t") or "")]
        if not digits:
            continue
        bare = [s["t"] for s in digits if not s.get("lemma")]
        if bare:
            rep.warn(where, f"{w.get('tr')} ({wid}): у цифры {' '.join(bare)} нет леммы — число не передать своим фрагментом")
            continue
        senses = {x["id"] for s in digits for x in lex.get(s["lemma"], {}).get("senses", [])}
        given = {sense_of(sp, wid) for sp in spans if wid in sp.get("w", [])}
        if not senses & given:
            rep.warn(where, f"{w.get('tr')} ({wid}): число есть в тексте, но у цифры нет своего фрагмента "
                            "(числительное со значением цифры, не серая вставка и не служебное)")


def check_chapter(path, lex, rep, version):
    book, chapter = path.parent.name, int(path.stem)
    where0 = f"{book} {chapter}"
    try:
        tr = json.loads(path.read_text("utf-8"))
    except json.JSONDecodeError as exc:
        rep.error(where0, f"файл не читается как JSON ({exc})")
        return
    src = corpus_chapter(book, chapter)
    if src is None:
        rep.error(where0, "такой главы нет в корпусе")
        return
    if (tr.get("book"), tr.get("chapter")) != (book, chapter):
        rep.error(where0, "книга или глава внутри файла не совпадают с путём")
    if tr.get("rules") not in (version, *OT_RULES):
        rep.warn(where0, f"подготовлена по правилам {tr.get('rules')}, действуют {version}")
    if tr.get("status") not in CHAPTER_STATUSES:
        rep.error(where0, f"неизвестный статус «{tr.get('status')}»")
    if book == "1En" and tr.get("status") in ("ready", "reviewed"):
        # ФУНДАМЕНТ §6, 25.11.2026: готово — только после двух пословных проверок разметки
        # Решение пользователя 05.12.2026: слово «unsure» допускается в готовой главе, если оба чтения
        # остались и показаны читателю в разборе места (`places`) этого слова.
        shown = {wid for v in tr.get("verses", []) for wid in v.get("places", {})}
        unchecked = sorted(wid for wid, w in enoch_morph(chapter).items()
                           if w.get("status") != "checked" and not (w.get("status") == "unsure" and wid in shown))
        if unchecked:
            rep.error(where0, f"глава отмечена готовой, но разметка {len(unchecked)} слов не проверена "
                              f"дважды (первые: {', '.join(unchecked[:5])})")
    src_verses = {v["n"]: v for v in src["verses"]}
    done = {v.get("n") for v in tr.get("verses", [])}
    if done != set(src_verses):
        missing = sorted(set(src_verses) - done)
        if tr.get("status") == "draft":
            rep.warn(where0, f"не подготовлены стихи {missing}")
        else:
            rep.error(where0, f"глава отмечена готовой, но нет стихов {missing}")
    for v in tr.get("verses", []):
        where = f"{book} {chapter}:{v.get('n')}"
        sv = src_verses.get(v.get("n"))
        if sv is None:
            rep.error(where, "такого стиха нет в корпусе")
            continue
        raw_words = sv["words"]
        words = {w["id"]: enoch_word(chapter, w) if book == "1En" else w for w in raw_words}
        alt_of = {q["id"]: w["id"] for w in raw_words for q in w.get("qere", [])}
        alt_words = {q["id"]: q for w in raw_words for q in w.get("qere", [])}
        all_words = words | alt_words
        omit = v.get("omit", {})
        rendered = set()  # слова, чьё значимое слово передано переводом или транслитерацией
        touched = set(omit)
        origin = "геэзские" if book == "1En" else "еврейские"
        for i, sp in enumerate(v.get("spans", [])):
            k = sp.get("k")
            here = f"{where}, фрагмент {i + 1} «{sp.get('t')}»"
            if k not in SPAN_KINDS:
                rep.error(here, f"неизвестный вид фрагмента «{k}»")
                continue
            if not sp.get("t"):
                rep.error(here, "пустой текст")
            ids = sp.get("w", [])
            if k in ("ins", "p"):
                if ids:
                    rep.error(here, f"вставка или знак препинания не должны ссылаться на {origin} слова")
                continue
            if not ids:
                rep.error(here, f"не указано, какие {origin} слова переданы")
            for wid in ids:
                if wid not in all_words:
                    rep.error(here, f"слова {wid} нет в этом стихе")
                    continue
                touched.add(alt_of.get(wid, wid))
                w = all_words[wid]
                keys = content_lemmas(w)
                if k == "fn":
                    if book != "1En" and sp.get("x") and keys and not any(
                            lex.get(c, {}).get("kind") == "function" for c in keys):
                        # Ошибка леммы OSHB: служебное слово размечено значимой леммой
                        # (Чис 24:20, 24 adei — 5703 вместо 5704). Причина — в x.
                        rendered.add(alt_of.get(wid, wid))
                        continue
                    if not has_prefix(w) and not any(lex.get(c, {}).get("kind") == "function" for c in keys):
                        rep.error(here, f"{w['tr']}: служебным может быть только приставка, окончание или служебное слово")
                    if book == "1En":
                        # Служебная лемма передаёт слово, только если других лемм нет.
                        # Иначе приставка рядом со значимым сегментом слово ещё не переводит.
                        others = [c for c in keys if lex.get(c, {}).get("kind") != "function"]
                        if keys and not others:
                            rendered.add(alt_of.get(wid, wid))
                    else:
                        for c in keys:
                            if lex.get(c, {}).get("kind") == "function":
                                rendered.add(alt_of.get(wid, wid))
                    continue
                if book == "1En":
                    check_geez_content(sp, w, keys, lex, rep, here, wid)
                    rendered.add(alt_of.get(wid, wid))
                    continue
                for c in keys:
                    e = lex.get(c)
                    if e is None:
                        rep.error(here, f"{w['tr']}: для слова {c} нет решения в словаре")
                        continue
                    if k == "lat":
                        allowed = [e["display"]] + e.get("displayForms", [])
                        if not lat_form_ok(sp["t"], allowed) and not sp.get("x"):
                            rep.error(here, f"латинская форма должна быть «{'» или «'.join(allowed)}» (словарь решений)")
                    else:
                        if e["kind"] in ("name", "divine"):
                            rep.error(here, f"{e['display']}: имена и титулы не переводятся (правила, раздел 2)")
                            continue
                        if e["kind"] == "keep":
                            rep.error(here, f"{e['display']}: по словарю решений это слово не переводится")
                            continue
                        sid = sense_of(sp, wid)
                        sense = next((s for s in e.get("senses", []) if s["id"] == sid), None)
                        if sense is None and not sp.get("x"):
                            rep.error(here, f"значение «{sid}» не найдено в словаре для {e['display']}")
                        elif sense and not sp.get("x") and not any(stem_at_word_start(st, sp["t"]) for st in sense["stems"]):
                            rep.error(here, f"для значения «{sid}» по словарю решений ожидается «{sense['ru']}»; "
                                            "если здесь иначе, нужно исключение с причиной (x)")
                        if sense and not sp.get("v") and len([s for s in e.get("senses", []) if s.get("ru")]) > 1:
                            rep.warn(here, f"{e['display']}: у слова несколько значений — нужен значок ○ "
                                           "(решение 25.11; python tools/add_circles.py)")
                rendered.add(alt_of.get(wid, wid))
            if sp.get("x") is not None and not str(sp.get("x")).strip():
                rep.error(here, "исключение без причины")
        for wid, reason in omit.items():
            if wid not in all_words:
                rep.error(where, f"пропущенного слова {wid} нет в стихе")
            elif not str(reason).strip():
                rep.error(where, f"слово {wid} пропущено без причины")
            rendered.add(alt_of.get(wid, wid))
        for wid, w in words.items():
            if wid not in touched:
                rep.error(where, f"слово {w['tr']} ({wid}) не передано и не указано как пропущенное")
            elif content_lemmas(w) and wid not in rendered:
                rep.error(where, f"слово {w['tr']} ({wid}) передано только служебной частью")
        # Союз ve- везде передаётся как «и» (правила, раздел 4); иначе нужна причина в x или omit
        by_word = {}
        for sp in v.get("spans", []):
            for wid in sp.get("w", []):
                by_word.setdefault(alt_of.get(wid, wid), []).append(sp)
        for wid, w in words.items():
            segs = w.get("segs") or [{}]
            if segs[0].get("prefix") != "c" or wid in omit:
                continue
            sps = by_word.get(wid, [])
            # причина (x) засчитывается только на служебном фрагменте самого союза, а не на любом фрагменте слова
            if not any(sp["t"].lower() == "и" or (sp.get("x") and sp.get("k") == "fn") for sp in sps):
                conjunction = "союз ወ" if book == "1En" else "союз ve-"
                rep.error(where, f"{w['tr']}: {conjunction} не передан как «и» (правила, раздел 4); иначе нужна причина (x)")
        if book == "1En":
            for wid, w in words.items():
                if wid not in touched:
                    continue
                status = w.get("status")
                if status != "checked" and not (status == "unsure" and wid in v.get("places", {})):
                    rep.warn(where, f"слово {w.get('tr')} ({wid}): разметка «{status or 'нет'}», не checked")
            gray_name_warnings(v, words, rep, where)
            digit_warnings(v, words, lex, rep, where)
        for wid, place in v.get("places", {}).items():
            if wid not in all_words:
                rep.error(where, f"разбор места: слова {wid} нет в стихе")
                continue
            keys = content_lemmas(all_words[wid])
            senses = {s["id"] for c in keys for s in lex.get(c, {}).get("senses", [])}
            for f in place.get("fits", []):
                if f not in senses:
                    rep.error(where, f"разбор места {all_words[wid]['tr']}: значения «{f}» нет в словаре")
            if not place.get("why"):
                rep.error(where, f"разбор места {all_words[wid]['tr']}: не объяснено решение")


def check_source(src, where, rep):
    """Источник трактовки (правила, раздел 6): книга из каталога и дословный отрывок, найденный в ней."""
    if not src.get("checked"):
        rep.error(where, "нет проверенного источника (дата проверки) — такую трактовку вносить нельзя")
    kind = src.get("kind")
    if kind == "book":
        b = books.book(src.get("book", ""))
        if not b:
            rep.error(where, f"книги «{src.get('book')}» нет в каталоге library/books.json")
            return
        quote = src.get("quote", "")
        if not quote:
            rep.error(where, "нет отрывка цитаты из книги")
            return
        if books.quote_words(quote) > books.MAX_QUOTE_WORDS:
            rep.error(where, f"отрывок длиннее {books.MAX_QUOTE_WORDS} слов")
        if b.get("lang") != "ru" and not src.get("quoteRu"):
            rep.error(where, "нет русского перевода отрывка (quoteRu)")
        if src.get("page") and not b.get("pages"):
            rep.error(where, "в этом издании нет печатных страниц — страницу не указывают")
        found = books.find_quote(b["id"], quote)
        if found is False:
            rep.error(where, f"отрывок не найден в книге «{b['title']}»")
        elif found is None:
            rep.warn(where, f"отрывок не проверен: книги «{b['title']}» нет на диске или PDF нечем прочитать")
    elif kind == "video":
        if not (src.get("title") and src.get("url") and src.get("time")):
            rep.error(where, "у видео нужны название, ссылка и минута")
    elif kind == "web":
        if not (src.get("title") and src.get("url")):
            rep.error(where, "у страницы нужны название и ссылка")
    else:
        rep.error(where, f"неизвестный вид источника «{kind}» (book, video, web)")


def check_interpretations(rep):
    used_books = set()
    for path in sorted(INTERPRETATIONS.glob("*.json")):
        where = f"трактовка/{path.name}"
        try:
            it = json.loads(path.read_text("utf-8"))
        except json.JSONDecodeError as exc:
            rep.error(where, f"файл не читается как JSON ({exc})")
            continue
        if it.get("id") != path.stem:
            rep.error(where, "id не совпадает с именем файла")
        for field in ("tradition", "claim"):
            if not it.get(field):
                rep.error(where, f"не заполнено поле {field}")
        src = it.get("source") or {}
        check_source(src, where, rep)
        if src.get("kind") == "book" and books.book(src.get("book", "")):
            used_books.add(src["book"])
        about_enoch = any(str(p).startswith("1En.") for p in it.get("places") or [])
        for c in it.get("lemmas", []):
            if c in lexemes():
                continue
            if about_enoch and c in geez_lexemes():
                continue
            if about_enoch and isinstance(c, str) and c.startswith("N-") and (GEEZ_LEXICON / f"{c}.json").exists():
                continue
            rep.error(where, f"слова {c} нет в корпусе")
        for ref in it.get("places", []):
            if not ref_exists(ref):
                rep.error(where, f"места {ref} нет в корпусе")
        if not it.get("support"):
            rep.error(where, "нет оценки, на чём держится трактовка")
        for s in it.get("support", []):
            if s.get("grade") not in GRADES:
                rep.error(where, f"неизвестная оценка «{s.get('grade')}»")
            if s.get("grade") in ("entailed", "strong", "supported") and not s.get("for") and not str(s.get("note", "")).strip():
                rep.error(where, f"«{s.get('claim')}»: нет мест в пользу и нет источника в пояснении (правила, раздел 6)")
            for ref in s.get("for", []) + s.get("against", []):
                if not ref_exists(ref):
                    rep.error(where, f"места {ref} нет в корпусе")
    for book_id in sorted(used_books):
        if books.file_matches(books.book(book_id)) is False:
            rep.warn(f"книга/{book_id}", "файл на диске не совпадает с каталогом (SHA-256): другое издание или копия")


def check_shared_ru(lex, rep):
    """Правила, раздел 3: разные еврейские слова — разные русские. Совпадение `ru` у разных
    статей допустимо, только если хотя бы одна из них называет другую в notes или gloss."""
    by_ru = {}
    for key, e in lex.items():
        if e.get("kind") == "word":
            for s in e.get("senses", []):
                by_ru.setdefault(s.get("ru", "").strip().lower(), set()).add(key)

    def text(e):
        return " ".join([e.get("notes", "")] + [s.get("gloss", "") for s in e.get("senses", [])]).lower()

    def names(e):
        # Как записка может назвать другую статью: по display, а у геэза ещё по заголовку
        # Дильмана (head) или по номеру статьи в виде «n=1234».
        out = [e["display"].lower()]
        if e.get("head"):
            out.append(e["head"].lower())
        if e.get("n"):
            out.append(f"n={e['n']}")
        return out

    for ru, keys in sorted(by_ru.items()):
        keys = sorted(keys)
        for i, a in enumerate(keys):
            for b in keys[i + 1:]:
                ea, eb = lex[a], lex[b]
                if not any(nm in text(ea) for nm in names(eb)) and not any(nm in text(eb) for nm in names(ea)):
                    rep.warn(f"словарь/{a}, {b}", f"«{ru}» — и у {ea['display']}, и у {eb['display']}: "
                                                  "развести или записать причину в notes (правила, раздел 3)")


def check_enoch(rep):
    """Разметка Еноха: статусы, леммы и формы против словаря Дильмана и корпуса."""
    lex_path = CORPUS / "geez-lexemes.json"
    morph = sorted((ROOT / "morph" / "enoch").glob("*.json"))
    if not morph or not lex_path.exists():
        return
    geez = json.loads(lex_path.read_text("utf-8"))
    for path in morph:
        data = json.loads(path.read_text("utf-8"))
        where = f"Енох {data['chapter']}"
        corpus_path = CORPUS / "enoch" / "1En" / path.name
        words = {}
        if corpus_path.exists():
            corpus = json.loads(corpus_path.read_text("utf-8"))
            words = {w["id"]: w["text"] for v in corpus["verses"] for w in v["words"]}
        for wid, w in data["words"].items():
            if w["status"] not in ("auto", "unsure", "checked"):
                rep.error(where, f"{wid}: неизвестный статус {w['status']}")
            lemmas = [s["lemma"] for s in w["segs"] if s.get("lemma")]
            for lemma in lemmas + list(w.get("alts") or []):
                if lemma in geez:
                    continue
                if isinstance(lemma, str) and lemma.startswith("N-"):
                    if not (GEEZ_LEXICON / f"{lemma}.json").exists():
                        rep.error(where, f"{wid}: карточки имени {lemma} нет в decisions/geez")
                    continue
                rep.error(where, f"{wid}: леммы {lemma} нет в словаре Дильмана")
            only_prefixes = all(s.get("prefix") for s in w["segs"])  # ወበ 78:8: союз + предлог отдельным словом
            if w["status"] == "checked" and not lemmas and w.get("gram") != "числительное" and not only_prefixes:
                rep.error(where, f"{wid}: проверенное слово без леммы")
            if words and "".join(s["t"] for s in w["segs"]) != words.get(wid):
                rep.error(where, f"{wid}: сегменты не складываются в слово корпуса")


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    if not (CORPUS / "lexemes.json").exists():
        print("Корпус не собран: python tools/build_corpus.py")
        sys.exit(1)
    rep = Report()
    version = rules_version()
    single = len(sys.argv) == 3
    geez = {}
    enoch_paths = []
    if single and sys.argv[1] == "1En":
        lex = {}
        geez = load_geez_lexicon(rep)
        paths = [ENOCH_TRANSLATIONS / f"{int(sys.argv[2]):03d}.json"]
        chapter_lex = geez
    elif single:
        lex = load_lexicon(rep)
        paths = [TRANSLATIONS / sys.argv[1] / f"{int(sys.argv[2]):03d}.json"]
        chapter_lex = lex
    else:
        lex = load_lexicon(rep)
        geez = load_geez_lexicon(rep)
        paths = sorted(TRANSLATIONS.glob("*/*.json"))
        enoch_paths = sorted(ENOCH_TRANSLATIONS.glob("*.json")) if ENOCH_TRANSLATIONS.exists() else []
        chapter_lex = lex
    for path in paths:
        if path.exists():
            check_chapter(path, chapter_lex, rep, version)
        else:
            rep.error(path.name, "файла перевода нет")
    for path in enoch_paths:
        check_chapter(path, geez, rep, version)
    check_interpretations(rep)
    if not single:
        check_shared_ru(lex, rep)
        if geez:
            check_shared_ru(geez, rep)
        check_enoch(rep)
    for w in rep.warnings:
        print("предупреждение —", w)
    for e in rep.errors:
        print("ошибка —", e)
    n_chapters = len(paths) + len(enoch_paths)
    if geez or enoch_paths:
        print(f"\nправила {version}; словарь: {len(lex)} слов; геэз: {len(geez)} слов; глав: {n_chapters}; "
              f"ошибок: {len(rep.errors)}, предупреждений: {len(rep.warnings)}")
    else:
        print(f"\nправила {version}; словарь: {len(lex)} слов; глав: {len(paths)}; "
              f"ошибок: {len(rep.errors)}, предупреждений: {len(rep.warnings)}")
    sys.exit(1 if rep.errors else 0)


if __name__ == "__main__":
    main()
