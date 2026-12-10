"""Черновик разметки Книги Юбилеев: лемма Дильмана на каждое слово.

Вход: corpus/jubilees/Jub/000–050.json (слова j00001…). Выход:
morph/jubilees/<ггг>.json того же вида, что morph/enoch:
{chapter, words: {jNNNNN: {status, segs, gram, alts, note}}}.

Порядок для слова:
1. Прецедент Еноха. Та же форма (NFC) в morph/enoch со статусом checked,
   без разрыва слова (joined). Если все такие места дают одну и ту же
   последовательность лемм, разбор переносится: status auto, в note —
   «по Еноху: …» с числом мест и примером. Если нарезка в Енохе различалась
   при тех же леммах, берётся самая частая и это пишется в note.
   Если леммы различались — unsure, кандидаты в alts.
   Если тегер Дильмана (enoch_tag.analyze) уверенно даёт другую лемму — unsure.
2. Число из цифр: каждая цифра — лемма, которую ей дают проверенные
   однозначные места Еноха; иначе unsure.
3. Та же форма в Енохе через омофон (geez.fold_form) — только кандидат, unsure.
4. Иначе — разбор enoch_tag.analyze без привязки к стиху (ссылки Дильмана
   на стихи Еноха к Юбилеям не относятся).
Ссылка Дильмана «Kuf. N» (глава Юбилеев) на выбранную или возможную статью
пишется в note как подсказка; лемму она не выбирает.

Правила разбора checked не ставят никогда. Статус checked (и unsure после проверки)
приходит только из corpus-input/jubilees-morph-checked.json — итога проверки
разметки по id слова (пишет подготовка/юбилеи/scripts/merge_checked_0712.py); этот
файл накладывается последним. Слово со статусом checked, которого в файле нет,
повторный прогон не трогает.

Правила после разбора (аудит Gemini 145, 06.12.2026; см. refine):
 R1 перенос из Еноха при 1–3 проверенных местах — unsure, даже если тегер по Дильману
    с ним согласен (в гл. 1–3 все 6 ошибок леммы «по Еноху» были при 1–3 местах, две из них —
    с согласием тегера: ወበኃምስ, ተፈጸመ);
 R2 лемма без текста Дильмана (добавка TraCES, senses пуст) — не auto; исключение — имя,
    записанное в тексте так же, как заголовок;
 R3 статья-отсылка «… q.v.» (ዛቲ → ዝንቱ) заменяется целью отсылки;
 R4 слитные приставки: በ/ለ перед основой (ዘበአማን, በርትዕ), እም + ማእከለ (እማእከለ);
 R5 имя + «ሃ» (ይሁዳሃ): S3fs или окончание имени, не решено — unsure;
 R6 ለለ n=145 на слове с приставками (ወለእለሂ) — unsure;
 R7 омофон: у выбранной статьи есть омофонная статья с текстом Дильмана и цитатой Kuf. — unsure;
 R8 существительное, у которого в статье однокоренного глагола напечатана эта же форма
    (ጸሐፍ, ብላዕ) — unsure.
Ручные решения — corpus-input/jubilees-morph-overrides.json (по форме и по id слова);
они накладываются после правил и переживают повторный запуск.

python tools/jubilees_tag.py              # все главы
python tools/jubilees_tag.py --chapter 1  # одна глава
python tools/jubilees_tag.py --probe ወኮነ [--chapter 1]
python tools/jubilees_tag.py --report     # только счёт по готовым файлам
python tools/jubilees_tag.py --sources [--before DIR]   # счёт по источникам разбора (по пометкам в note)
python tools/jubilees_tag.py --sample 40 --seed 1 --from 10 --to 50 [--source TAGGER]   # случайные auto для ручной сверки
"""
import json
import re
import sys
import unicodedata
from collections import Counter, defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import enoch_tag as et  # noqa: E402
import geez  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
CORPUS = ROOT / "corpus" / "jubilees" / "Jub"
MORPH = ROOT / "morph" / "jubilees"
ENOCH_CORPUS = ROOT / "corpus" / "enoch" / "1En"
ENOCH_MORPH = ROOT / "morph" / "enoch"
CHAPTERS = range(0, 51)
KUF_RE = re.compile(r"^(\d+)")
OVERRIDES = ROOT / "corpus-input" / "jubilees-morph-overrides.json"
CHECKED = ROOT / "corpus-input" / "jubilees-morph-checked.json"
QV_RE = re.compile(r"q\.\s*v\.")
PLACES_RE = re.compile(r"так (\d+) из (\d+) проверенных")
PEEL = {"በ": "b", "ለ": "l"}
ENOCH_MIN_PLACES = 4  # перенос из Еноха при меньшем числе проверенных мест — только unsure (R1)


def nfc(text):
    return unicodedata.normalize("NFC", text or "")


def _sig(word):
    return tuple(
        (seg.get("t"), seg.get("lemma"), seg.get("prefix"), seg.get("morph"))
        for seg in word.get("segs") or []
    )


def _lemma_seq(sig):
    return tuple(lemma for _t, lemma, _p, _m in sig if lemma)


class EnochPrecedents:
    """Проверенная разметка 1 Еноха по форме слова."""

    def __init__(self):
        self.by_form = defaultdict(lambda: defaultdict(list))  # форма → sig → [(id, word)]
        self.by_fold = defaultdict(set)  # fold_form → формы
        morph = {}
        for path in sorted(ENOCH_MORPH.glob("*.json")):
            morph.update(json.loads(path.read_text(encoding="utf-8"))["words"])
        for path in sorted(ENOCH_CORPUS.glob("*.json")):
            chapter = json.loads(path.read_text(encoding="utf-8"))
            for verse in chapter["verses"]:
                for word in verse["words"]:
                    rec = morph.get(word["id"])
                    if not rec or rec.get("status") != "checked" or word.get("joined"):
                        continue
                    text = nfc(word["text"])
                    if "".join(seg.get("t") or "" for seg in rec.get("segs") or []) != text:
                        continue
                    if not any(seg.get("lemma") for seg in rec.get("segs") or []):
                        continue
                    self.by_form[text][_sig(rec)].append((word["id"], rec))
                    self.by_fold[geez.fold_form(text)].add(text)
        self.digits = {}
        for form, sigs in self.by_form.items():
            if len(form) == 1 and et.is_number(form) and len(sigs) == 1:
                (sig,) = sigs
                if len(sig) == 1 and sig[0][1]:
                    self.digits[form] = (sig[0][1], sigs[sig][0][0])

    def get(self, text):
        return self.by_form.get(text)

    def fold_mates(self, text):
        return sorted(f for f in self.by_fold.get(geez.fold_form(text), ()) if f != text)


def kuf_index(lex):
    """Статьи, у которых Дильман ссылается на главу Юбилеев (Kuf. N)."""
    out = defaultdict(set)
    for eid, item in lex.items.items():
        for place in item.get("places") or []:
            if not str(place.get("cRef") or "").startswith("Kuf"):
                continue
            match = KUF_RE.match(str(place.get("loc") or "").strip())
            if match:
                out[int(match.group(1))].add(eid)
    return out


def _names(lex, ids):
    return et._names(lex, ids)


def _tagger_lemmas(rec):
    return tuple(seg["lemma"] for seg in rec.get("segs") or [] if seg.get("lemma"))


def _from_precedent(text, sigs, tag, lex):
    ranked = sorted(sigs.items(), key=lambda kv: (-len(kv[1]), kv[1][0][0]))
    best_sig, best_items = ranked[0]
    total = sum(len(items) for _sig, items in ranked)
    example = best_items[0][1]
    # словарь, а не множество: порядок перебора (и alts) не должен зависеть от PYTHONHASHSEED
    lemma_seqs = dict.fromkeys(_lemma_seq(sig) for sig, _items in ranked)
    note = [f"по Еноху: так {len(best_items)} из {total} проверенных мест, {best_items[0][0]}"]
    alts = []
    for eid in example.get("alts") or []:
        if eid not in alts:
            alts.append(eid)
    status = "auto"
    if len(ranked) > 1:
        variants = "; ".join(
            " + ".join(t + (f"[{_names(lex, [l])}]" if l else f"<{p or m or ''}>") for t, l, p, m in sig)
            + f" ×{len(items)} ({items[0][0]})"
            for sig, items in ranked
        )
        if len(lemma_seqs) == 1:
            note.append("в Енохе нарезка различалась при тех же леммах: " + variants)
        else:
            status = "unsure"
            note.append("в Енохе разные леммы: " + variants)
            for seq in lemma_seqs:
                for eid in seq:
                    if eid not in alts and eid not in _lemma_seq(best_sig):
                        alts.append(eid)
    seq = _lemma_seq(best_sig)
    tag_seq = _tagger_lemmas(tag)
    if tag.get("status") == "auto" and tag_seq and set(tag_seq) != set(seq):
        status = "unsure"
        note.append("тегер по Дильману уверенно даёт другое: " + _names(lex, list(tag_seq)))
        for eid in tag_seq:
            if eid not in alts:
                alts.append(eid)
    return {
        "status": status,
        "segs": [
            {"t": t, "lemma": lemma, "prefix": prefix, "morph": morph}
            for t, lemma, prefix, morph in best_sig
        ],
        "gram": example.get("gram"),
        "alts": alts,
        "note": "; ".join(note),
    }


def _from_digits(text, prec, lex):
    segs = []
    missing = []
    for ch in text:
        hit = prec.digits.get(ch)
        if hit:
            segs.append({"t": ch, "lemma": hit[0], "prefix": None, "morph": None})
        else:
            segs.append({"t": ch, "lemma": None, "prefix": None, "morph": None})
            missing.append(ch)
    if missing:
        return None
    return {
        "status": "auto",
        "segs": segs,
        "gram": "число",
        "alts": [],
        "note": "число по цифрам; лемма каждой цифры — как в проверенных местах Еноха: "
        + ", ".join(f"{ch} {prec.digits[ch][1]}" for ch in dict.fromkeys(text)),
    }


def _from_fold(text, mates, prec, tag, lex):
    """Омофон формы Еноха: только кандидат."""
    cands = []
    examples = []
    for form in mates:
        for sig, items in prec.get(form).items():
            if sum(len(t) for t, *_ in sig) != len(text):
                continue
            examples.append(f"{form} ({items[0][0]})")
            for eid in _lemma_seq(sig):
                if eid not in cands:
                    cands.append(eid)
    if not cands:
        return None
    seqs = {
        _lemma_seq(sig)
        for form in mates
        for sig in prec.get(form)
        if sum(len(t) for t, *_ in sig) == len(text)
    }
    tag_all = set(_tagger_lemmas(tag)) | set(tag.get("alts") or [])
    if len(seqs) == 1 and tag_all and tag_all == set(cands):
        # Два независимых указания совпали: тегер по Дильману и проверенный омофон Еноха.
        form = next(f for f in mates for sig in prec.get(f) if _lemma_seq(sig) == next(iter(seqs)))
        sig, items = max(prec.get(form).items(), key=lambda kv: len(kv[1]))
        segs, pos = [], 0
        for t, lemma, prefix, morph in sig:
            segs.append({"t": text[pos:pos + len(t)], "lemma": lemma, "prefix": prefix, "morph": morph})
            pos += len(t)
        return {
            "status": "auto",
            "segs": segs,
            "gram": items[0][1].get("gram"),
            "alts": [],
            "note": f"по Еноху через омофон: {form} ({items[0][0]}) — " + _names(lex, cands)
            + "; тегер по Дильману даёт ту же статью",
        }
    rec = dict(tag)
    rec["status"] = "unsure"
    alts = list(rec.get("alts") or [])
    for eid in cands:
        if eid not in alts and eid not in _tagger_lemmas(rec):
            alts.append(eid)
    rec["alts"] = alts
    extra = "в Енохе проверен омофон: " + ", ".join(examples[:4]) + " — " + _names(lex, cands[:6])
    rec["note"] = "; ".join(x for x in (rec.get("note"), extra) if x)
    return rec


def _mark_names(chapter, words, verified=()):
    """Как enoch_tag._mark_names, без ручного списка Еноха."""
    for verse in chapter["verses"]:
        group = []
        for word in verse["words"]:
            _pref, core = et._name_core(nfc(word["text"]))
            if core.endswith(("ኤል", "ያል")) and et.syllables(core) >= 2:
                group.append(word["id"])
        if len(group) < 2:
            continue
        for wid in group:
            if wid not in verified and not et._has_lemma(words[wid]):
                text = nfc(next(w["text"] for w in verse["words"] if w["id"] == wid))
                words[wid] = et._unlisted_name(text)


def _has_text(item):
    return et._has_dillmann_sense(item)


def _is_name_item(item):
    return any("n. pr" in str(p) for p in item.get("pos") or [])


def _seg_surface(rec):
    return "".join(seg.get("t") or "" for seg in rec.get("segs") or [])


def _lemma_segs(rec):
    return [seg for seg in rec.get("segs") or [] if seg.get("lemma")]


def _add_note(rec, text):
    rec["note"] = "; ".join(x for x in (rec.get("note"), text) if x)


def _add_alt(rec, eid):
    alts = rec.setdefault("alts", [])
    if eid not in alts:
        alts.append(eid)


def _demote(rec, text):
    if rec.get("status") == "auto":
        rec["status"] = "unsure"
    _add_note(rec, text)


class Overrides:
    """Ручные решения: по форме (все места) и по id слова. Файл corpus-input/jubilees-morph-overrides.json."""

    def __init__(self, lex, path=OVERRIDES):
        self.lex = lex
        self.forms = {}
        self.words = {}
        self.stale = []
        self.applied = Counter()
        if not path.exists():
            return
        data = json.loads(path.read_text(encoding="utf-8"))
        self.forms = {nfc(k): v for k, v in (data.get("forms") or {}).items()}
        self.words = dict(data.get("words") or {})

    def _eid(self, n):
        eid = self.lex.by_n.get(str(n))
        if not eid:
            raise SystemExit(f"overrides: статья n={n} не найдена или не единственная")
        return eid

    def build(self, entry, text):
        segs = []
        for seg in entry["segs"]:
            lemma = seg.get("lemma")
            if seg.get("n") is not None:
                lemma = self._eid(seg["n"])
            segs.append({"t": nfc(seg["t"]), "lemma": lemma, "prefix": seg.get("prefix"), "morph": seg.get("morph")})
        if "".join(seg["t"] for seg in segs) != text:
            return None
        gram = entry.get("gram")
        if gram is None:
            for seg in segs:
                if seg["lemma"]:
                    gram = et.coarse_gram(self.lex.items[seg["lemma"]])
                    break
        note = str(entry.get("note") or "")
        if not note.startswith("Ручное:"):
            note = "Ручное: " + note
        return {
            "status": entry.get("status", "auto"),
            "segs": segs,
            "gram": gram,
            "alts": [self._eid(n) for n in entry.get("alts") or []],
            "note": note,
        }

    def apply(self, wid, text):
        text = nfc(text)
        for kind, entry in (("word", self.words.get(wid)), ("form", self.forms.get(text))):
            if not entry:
                continue
            if entry.get("text") and nfc(entry["text"]) != text:
                self.stale.append((wid, kind, "текст слова изменился"))
                continue
            rec = self.build(entry, text)
            if rec is None:
                self.stale.append((wid, kind, "нарезка не собирается в текст"))
                continue
            self.applied[kind] += 1
            return rec
        return None


class Checked:
    """Проверенный разбор по id слова. Файл corpus-input/jubilees-morph-checked.json."""

    def __init__(self, lex, path=CHECKED):
        self.words = {}
        self.stale = []
        self.applied = Counter()
        if not path.exists():
            return
        self.words = json.loads(path.read_text(encoding="utf-8"))["words"]
        for wid, entry in self.words.items():
            for seg in entry["segs"]:
                if seg.get("lemma") and seg["lemma"] not in lex.items:
                    raise SystemExit(f"checked: {wid}: статьи {seg['lemma']} нет в словаре")

    def apply(self, wid, text):
        entry = self.words.get(wid)
        if not entry:
            return None
        text = nfc(text)
        if nfc(entry["text"]) != text or "".join(nfc(seg["t"]) for seg in entry["segs"]) != text:
            self.stale.append((wid, "checked", "текст слова изменился"))
            return None
        self.applied[entry["status"]] += 1
        return {key: json.loads(json.dumps(entry[key])) for key in ("status", "segs", "gram", "alts", "note")}


class Tagger:
    def __init__(self):
        self.lex = et.LexIndex.load(et.LEXICON)
        self.prec = EnochPrecedents()
        self.kuf = kuf_index(self.lex)
        self.overrides = Overrides(self.lex)
        self.checked = Checked(self.lex)
        self.cache = {}
        self.source = Counter()
        self.rules = Counter()  # слов, у которых сработало правило
        self.rules_over = Counter()  # слов, у которых правило сработало, но их заменило ручное решение

    # ---- правила после разбора ---------------------------------------------------

    def _twins(self, eid):
        item = self.lex.items[eid]
        head = item.get("head") or ""
        folded = geez.fold_form(head)
        out = []
        for tid in self.lex.by_fold_head.get(folded, []):
            other = self.lex.items[tid]
            if tid == eid or other.get("head") == head:
                continue
            if not _has_text(other) or et.pointer_targets(self.lex, tid) is not None:
                continue
            # Омофон считается, только если Дильман сам цитирует эту статью по Юбилеям (Kuf.):
            # иначе при ርእየ/ርዕየ каждое второе слово стало бы спорным.
            if not any(str(pl.get("cRef") or "").startswith("Kuf") for pl in other.get("places") or []):
                continue
            if _is_name_item(item) and _is_name_item(other):
                continue
            out.append(tid)
        return out

    def _verb_siblings(self, eid, stem):
        item = self.lex.items[eid]
        if et.is_verb(item):
            return []
        skel = item.get("skeleton") or geez.skeleton(item.get("head") or "")
        out = []
        for tid in self.lex.by_skel.get(skel, []):
            other = self.lex.items[tid]
            if tid == eid or not et.is_verb(other) or not _has_text(other):
                continue
            if stem in set(et._article_tokens(other)):
                out.append(tid)
        return out

    def _qv_target(self, eid):
        """Статья-отсылка «… ዝንቱ፡, q.v.»: единственная статья-цель или None."""
        item = self.lex.items.get(eid) or {}
        body = " ".join((s.get("text") or "") for s in (item.get("senses") or [])[:3])
        if not QV_RE.search(body) or len(body) >= 200:
            return None
        targets = []
        for w in et._geez_words(body):
            for tid in self.lex.by_head.get(w, []):
                if tid != eid and tid not in targets and not et.pointer_targets(self.lex, tid):
                    targets.append(tid)
        return targets[0] if len(targets) == 1 else None

    def _follow_qv(self, rec):
        """То же для результата тегера: сравнение с Енохом идёт по настоящей лемме."""
        changed = []
        for seg in rec.get("segs") or []:
            target = self._qv_target(seg.get("lemma") or "")
            if target:
                changed.append((seg["lemma"], target))
                seg["lemma"] = target
        rec["alts"] = [self._qv_target(a) or a for a in rec.get("alts") or []]
        return changed

    def _peel(self, rec):
        """R4: слитные приставки, которые разбор оставил внутри основы."""
        out = []
        changed = False
        for seg in rec.get("segs") or []:
            item = self.lex.items.get(seg.get("lemma") or "")
            if not item or seg.get("prefix") or seg.get("morph"):
                out.append(seg)
                continue
            head = nfc(item.get("head") or "")
            t = seg["t"]
            pieces = []
            while len(t) == len(head) + 1 and t[1:] == head and t[0] in PEEL:
                pieces.append({"t": t[0], "lemma": None, "prefix": PEEL[t[0]], "morph": None})
                t = t[1:]
            if t == "እ" + head and head and geez.fold_skeleton(head[0]).startswith("m"):
                pieces.append({"t": "እ", "lemma": None, "prefix": "m", "morph": None})
                t = head
            if pieces:
                changed = True
                out.extend(pieces)
                out.append(dict(seg, t=t))
            else:
                out.append(seg)
        if changed:
            rec["segs"] = out
        return changed

    def refine(self, text, rec, how, tag):
        rec = json.loads(json.dumps(rec))
        if rec.get("status") == "checked":
            return rec
        rules = []
        weak = how in ("tagger", "fold")
        # R1: перенос из Еноха при 1–3 проверенных местах
        if how == "enoch" and rec["status"] == "auto":
            match = PLACES_RE.search(rec.get("note") or "")
            places = int(match.group(2)) if match else 0
            if places < ENOCH_MIN_PLACES:
                weak = True  # R7 и R8 проверяют и такой перенос
                _demote(rec, f"перенос из Еноха при {places} проверенных местах ненадёжен (Gemini 145 §4: все 6 ошибок леммы «по Еноху» в гл. 1–3 — при 1–3 местах), не auto")
                rules.append("R1 Енох 1–3 места")
        # R4: приставки
        if self._peel(rec):
            rules.append("R4 нарезка приставок")
        for seg in _lemma_segs(rec):
            eid = seg["lemma"]
            item = self.lex.items.get(eid)
            if not item:
                continue
            # R3: статья-отсылка q.v.
            target = self._qv_target(eid)
            if target:
                seg["lemma"] = target
                _add_note(rec, f"статья-отсылка {et._names(self.lex, [eid])} (q.v.) заменена целью {et._names(self.lex, [target])}")
                rules.append("R3 отсылка q.v.")
                eid = target
                item = self.lex.items[eid]
            # R2: статья без текста Дильмана
            if not _has_text(item):
                verbatim = _is_name_item(item) and nfc(item.get("head") or "") in text
                if not verbatim:
                    seg["lemma"] = None
                    _add_alt(rec, eid)
                    _demote(rec, f"статья {et._names(self.lex, [eid])} без текста Дильмана (добавка TraCES), не auto")
                    rules.append("R2 нет текста Дильмана")
                    continue
            # R6: ለለ на слове с приставками
            head = nfc(item.get("head") or "")
            if len(head) == 2 and head[0] == head[1] and seg["t"] != head:
                seg["lemma"] = None
                _add_alt(rec, eid)
                _demote(rec, f"{et._names(self.lex, [eid])} — распределительное слово; здесь оно только совпало с началом {seg['t']}, не auto")
                rules.append("R6 ለለ")
                continue
            if weak and rec["status"] == "auto":
                # R7: омофон
                twins = self._twins(eid)
                if twins:
                    for tid in twins:
                        _add_alt(rec, tid)
                    _demote(rec, "в словаре Дильмана есть омофонная статья: " + et._names(self.lex, twins) + "; не auto")
                    rules.append("R7 омофон")
                    continue
                # R8: существительное и однокоренной глагол с той же формой
                sib = self._verb_siblings(eid, seg["t"])
                if sib:
                    for tid in sib:
                        _add_alt(rec, tid)
                    _demote(rec, "эта же форма напечатана в статье глагола " + et._names(self.lex, sib) + "; не auto")
                    rules.append("R8 сущ. или глагол")
        # R5: имя + ሃ
        segs = rec.get("segs") or []
        for i, seg in enumerate(segs[:-1]):
            nxt = segs[i + 1]
            item = self.lex.items.get(seg.get("lemma") or "")
            if item and nxt.get("t") == "ሃ" and nxt.get("morph") == "S3fs" and (_is_name_item(item) or rec.get("gram") == "имя"):
                _demote(rec, "ሃ после имени: суффикс «её» (S3fs) или окончание имени — не решено (Gemini 145 предполагает окончание, в статье Дильмана этого нет), не auto")
                rules.append("R5 имя + ሃ")
        rec["_rules"] = rules
        return rec

    def base(self, text):
        if text not in self.cache:
            tag = et.analyze(text, None, self.lex)
            qv = self._follow_qv(tag)
            sigs = self.prec.get(text)
            if sigs:
                rec, how = _from_precedent(text, sigs, tag, self.lex), "enoch"
            elif et.is_number(text) and _from_digits(text, self.prec, self.lex):
                rec, how = _from_digits(text, self.prec, self.lex), "digits"
            else:
                mates = self.prec.fold_mates(text)
                rec = _from_fold(text, mates, self.prec, tag, self.lex) if mates else None
                how = "fold"
                if rec is None:
                    rec, how = tag, "tagger"
            rec = self.refine(text, rec, how, tag)
            if qv and how == "tagger":
                for old, new in qv:
                    _add_note(rec, f"статья-отсылка {et._names(self.lex, [old])} (q.v.) заменена целью {et._names(self.lex, [new])}")
                rec["_rules"].append("R3 отсылка q.v.")
            self.cache[text] = (rec, how)
        rec, how = self.cache[text]
        return json.loads(json.dumps(rec)), how

    def word(self, text, chapter):
        rec, how = self.base(nfc(text))
        lemmas = set(_tagger_lemmas(rec)) | set(rec.get("alts") or [])
        cited = sorted(lemmas & self.kuf.get(chapter, set()))
        if cited:
            hint = f"Дильман цитирует Kuf. {chapter} у статьи " + _names(self.lex, cited)
            rec["note"] = "; ".join(x for x in (rec.get("note"), hint) if x)
        return rec, how

    def chapter(self, chapter):
        words = {}
        number = chapter["chapter"]
        for verse in chapter["verses"]:
            for word in verse["words"]:
                rec, how = self.word(word["text"], number)
                rules = rec.pop("_rules", [])
                manual = self.overrides.apply(word["id"], word["text"])
                if manual:
                    for rule in rules:
                        self.rules_over[rule] += 1
                    rec, how = manual, "override"
                else:
                    for rule in rules:
                        self.rules[rule] += 1
                verified = self.checked.apply(word["id"], word["text"])
                if verified:
                    rec, how = verified, "проверка"
                words[word["id"]] = rec
                self.source[(how, rec["status"])] += 1
        _mark_names(chapter, words, self.checked.words)
        return {"chapter": number, "words": {key: words[key] for key in sorted(words)}}


def load_chapter(number):
    return json.loads((CORPUS / f"{number:03d}.json").read_text(encoding="utf-8"))


def coverage(numbers):
    rows = []
    forms = Counter()
    for number in numbers:
        path = MORPH / f"{number:03d}.json"
        if not path.exists():
            continue
        data = json.loads(path.read_text(encoding="utf-8"))
        st = Counter()
        for word in data["words"].values():
            has = et._has_lemma(word)
            manual = str(word.get("note") or "").startswith("Ручное:")
            if not has and not word.get("alts") and not et.is_unlisted_name(word):
                st["none"] += 1
                forms["".join(seg["t"] for seg in word["segs"])] += 1
            st[word["status"]] += 1
            if manual:
                st["manual"] += 1
            if "по Еноху" in str(word.get("note") or ""):
                st["enoch"] += 1
        rows.append((number, len(data["words"]), st))
    return rows, forms


def print_report(numbers, top=40):
    rows, forms = coverage(numbers)
    total = Counter()
    print("глава\tслов\tauto\tunsure\tбез кандидата\tпо Еноху\tРучное")
    for number, n, st in rows:
        total["words"] += n
        total.update(st)
        print(f"{number}\t{n}\t{st['auto']}\t{st['unsure']}\t{st['none']}\t{st['enoch']}\t{st['manual']}")
    print(
        f"всего\t{total['words']}\t{total['auto']}\t{total['unsure']}\t{total['none']}\t"
        f"{total['enoch']}\t{total['manual']}"
    )
    print("частые формы без кандидата:")
    for form, count in forms.most_common(top):
        print(f"{count}\t{form}")


def source_of(word):
    """Источник разбора слова по пометке в note (для счёта; тегер пометок не ставит)."""
    note = str(word.get("note") or "")
    if word.get("status") == "checked":
        return "checked"
    if "Читали:" in note:
        return "проверка"
    if note.startswith("Ручное:"):
        return "ручное"
    if "по Еноху через омофон" in note:
        return "FOLD"
    if "в Енохе проверен омофон" in note:
        return "FOLD"
    if "по Еноху:" in note:
        return "ENOCH"
    if "число по цифрам" in note:
        return "цифры"
    return "TAGGER"


def count_sources(directory):
    table = Counter()
    for path in sorted(Path(directory).glob("*.json")):
        for word in json.loads(path.read_text(encoding="utf-8"))["words"].values():
            table[(source_of(word), word["status"])] += 1
    return table


def print_sources(directory, title):
    table = count_sources(directory)
    print(title)
    print("источник	auto	unsure	chchecked	всего".replace("chchecked", "checked"))
    total = Counter()
    for src in ("ENOCH", "FOLD", "TAGGER", "цифры", "ручное", "проверка", "checked"):
        auto, unsure, checked = table[(src, "auto")], table[(src, "unsure")], table[(src, "checked")]
        total.update({"auto": auto, "unsure": unsure, "checked": checked})
        print(f"{src}	{auto}	{unsure}	{checked}	{auto + unsure + checked}")
    print(f"всего	{total['auto']}	{total['unsure']}	{total['checked']}	{sum(total.values())}")


def _keep_checked(path, data, verified=()):
    """Слова со статусом checked переживают повторный запуск, если их написание не изменилось.

    Слова из файла проверки (verified) не берутся из старой разметки: файл главнее."""
    if not path.exists():
        return data, 0
    old = json.loads(path.read_text(encoding="utf-8"))
    kept = 0
    for wid, word in data.get("words", {}).items():
        prev = (old.get("words") or {}).get(wid)
        if wid in verified or not prev or prev.get("status") != "checked":
            continue
        if _seg_surface(prev) != _seg_surface(word):
            continue
        data["words"][wid] = prev
        kept += 1
    return data, kept


def sample_auto(first, last, count, seed, source=None):
    """Случайные auto-слова глав first..last для ручной сверки: id, стих, слово, разбор, источник."""
    import random

    lex = et.LexIndex.load(et.LEXICON)
    pool = []
    for number in range(first, last + 1):
        path = MORPH / f"{number:03d}.json"
        words = json.loads(path.read_text(encoding="utf-8"))["words"]
        chapter = load_chapter(number)
        where = {w["id"]: (v["ref"], w["text"]) for v in chapter["verses"] for w in v["words"]}
        for wid, rec in words.items():
            if rec["status"] == "auto" and (source is None or source_of(rec) == source):
                pool.append((wid, where[wid][0], where[wid][1], rec))
    random.Random(seed).shuffle(pool)
    for wid, ref, text, rec in pool[:count]:
        cut = " + ".join(
            (seg["prefix"] + ":" if seg.get("prefix") else "") + seg["t"]
            + (f"->{lex.items[seg['lemma']]['head']}(n={lex.items[seg['lemma']]['n']})" if seg.get("lemma") in lex.items else "")
            + (f"<{seg['morph']}>" if seg.get("morph") else "")
            for seg in rec["segs"]
        )
        print(f"{wid}	{ref}	{text}	{source_of(rec)}	{cut}	{rec.get('note') or ''}")


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    numbers = list(CHAPTERS)
    if "--chapter" in sys.argv:
        numbers = [int(sys.argv[sys.argv.index("--chapter") + 1])]
    if "--report" in sys.argv:
        print_report(numbers)
        return
    if "--sources" in sys.argv:
        if "--before" in sys.argv:
            print_sources(sys.argv[sys.argv.index("--before") + 1], "до")
        print_sources(MORPH, "после" if "--before" in sys.argv else "сейчас")
        return
    if "--sample" in sys.argv:
        count = int(sys.argv[sys.argv.index("--sample") + 1])
        seed = int(sys.argv[sys.argv.index("--seed") + 1]) if "--seed" in sys.argv else 1
        first = int(sys.argv[sys.argv.index("--from") + 1]) if "--from" in sys.argv else 1
        last = int(sys.argv[sys.argv.index("--to") + 1]) if "--to" in sys.argv else 50
        source = sys.argv[sys.argv.index("--source") + 1] if "--source" in sys.argv else None
        sample_auto(first, last, count, seed, source)
        return
    tagger = Tagger()
    if "--probe" in sys.argv:
        word = sys.argv[sys.argv.index("--probe") + 1]
        rec, how = tagger.word(word, numbers[0] if len(numbers) == 1 else 0)
        rules = rec.pop("_rules", [])
        print(how, rules)
        print(json.dumps(rec, ensure_ascii=False, indent=2))
        return
    for number in numbers:
        path = MORPH / f"{number:03d}.json"
        data = tagger.chapter(load_chapter(number))
        data, kept = _keep_checked(path, data, tagger.checked.words)
        if kept:
            print(f"глава {number}: сохранено checked-слов {kept}")
        et.write_morph(data, path)
    print("источник разбора:", dict(sorted(tagger.source.items())))
    print("правила (слов):", dict(sorted(tagger.rules.items())))
    print("правила, но слово заменено ручным решением (слов):", dict(sorted(tagger.rules_over.items())))
    print("ручные решения применены:", dict(tagger.overrides.applied))
    for item in tagger.overrides.stale:
        print("ручное решение не применено:", item)
    print("проверенный разбор (jubilees-morph-checked.json) применён:", dict(tagger.checked.applied))
    for item in tagger.checked.stale:
        print("проверенный разбор не применён:", item)
    print_report(numbers)


if __name__ == "__main__":
    main()
