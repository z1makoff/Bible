"""Тесты проверки на Бытии 1:1. Нужен собранный корпус (python tools/build_corpus.py).

Запуск: python -m unittest discover -s tests
"""
import copy
import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "tools"))
import check  # noqa: E402

HIST = [{"date": "2026-10-17", "by": "test", "change": "создано"}]


def sense(sid, ru, stems, refs):
    return {"id": sid, "ru": ru, "stems": stems, "gloss": "", "evidence": refs}


LEXICON = {
    "7225": {"kind": "word", "display": "reshit", "senses": [sense("beginning", "начало", ["начал"], ["Gen.1.1"])]},
    "1254a": {"kind": "word", "display": "bara", "senses": [sense("create", "создать", ["созда"], ["Gen.1.1"])]},
    "430": {"kind": "divine", "display": "Elohim", "senses": []},
    "853": {"kind": "function", "display": "et", "senses": []},
    "8064": {"kind": "word", "display": "shamayim", "senses": [sense("sky", "небеса", ["небес", "небо"], ["Gen.1.1"])]},
    "776": {"kind": "word", "display": "erets", "senses": [sense("land", "земля", ["земл"], ["Gen.1.1"])]},
}

GEN_1_1 = {
    "n": 1,
    "spans": [
        {"t": "В начале", "w": ["01xeN"], "s": "beginning", "g": "два разбора конструкции"},
        {"t": "создал", "w": ["01Nvk"], "s": "create"},
        {"t": "Elohim", "w": ["01TyA"], "k": "lat"},
        {"t": "небеса", "w": ["01TSc"], "s": "sky"},
        {"t": "и", "w": ["01k5P"], "k": "fn"},
        {"t": "землю", "w": ["01nPh"], "s": "land"},
        {"t": ".", "k": "p"},
    ],
    "omit": {"01vuQ": "et"},
    "places": {"01Nvk": {"fits": ["create"], "why": "одно значение подходит"}},
}


class CheckGen11(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        root = Path(self.tmp.name)
        check.LEXICON = root / "lexicon"
        check.TRANSLATIONS = root / "translations"
        check.INTERPRETATIONS = root / "interpretations"
        for d in (check.LEXICON, check.TRANSLATIONS / "Gen", check.INTERPRETATIONS):
            d.mkdir(parents=True)
        for key, e in LEXICON.items():
            data = {"key": key, "status": "draft", "notes": "", "history": HIST} | e
            (check.LEXICON / f"{key}.json").write_text(json.dumps(data, ensure_ascii=False), "utf-8")

    def tearDown(self):
        self.tmp.cleanup()

    def run_check(self, verse=None, interpretation=None):
        chapter = {"book": "Gen", "chapter": 1, "rules": check.rules_version(), "status": "draft",
                   "verses": [verse or GEN_1_1]}
        (check.TRANSLATIONS / "Gen" / "001.json").write_text(json.dumps(chapter, ensure_ascii=False), "utf-8")
        if interpretation:
            (check.INTERPRETATIONS / f"{interpretation['id']}.json").write_text(
                json.dumps(interpretation, ensure_ascii=False), "utf-8")
        rep = check.Report()
        lex = check.load_lexicon(rep)
        check.check_chapter(check.TRANSLATIONS / "Gen" / "001.json", lex, rep, check.rules_version())
        check.check_interpretations(rep)
        return rep

    def edited(self, i, **changes):
        v = copy.deepcopy(GEN_1_1)
        v["spans"][i].update(changes)
        return v

    def assertError(self, rep, fragment):
        self.assertTrue(any(fragment in e for e in rep.errors), f"нет ошибки «{fragment}»: {rep.errors}")

    def test_valid_verse_passes(self):
        rep = self.run_check()
        self.assertEqual(rep.errors, [])

    def test_divine_name_cannot_be_translated(self):
        rep = self.run_check(self.edited(2, t="Бог", k=None, s="god"))
        self.assertError(rep, "имена и титулы не переводятся")

    def test_other_russian_word_needs_exception(self):
        rep = self.run_check(self.edited(1, t="сотворил"))
        self.assertError(rep, "ожидается «создать»")
        rep = self.run_check(self.edited(1, t="сотворил", x="проверка исключения"))
        self.assertEqual(rep.errors, [])

    def test_missing_word_is_reported(self):
        v = copy.deepcopy(GEN_1_1)
        del v["spans"][5]
        rep = self.run_check(v)
        self.assertError(rep, "не передано и не указано как пропущенное")

    def test_latin_form_must_match_lexicon(self):
        rep = self.run_check(self.edited(2, t="Elohiym"))
        self.assertError(rep, "латинская форма должна быть «Elohim»")

    def test_latin_form_capital_first_letter(self):
        # Заглавная в начале прямой речи (Чис 22:34 Chata, 24:20 Reshit) — без исключения x
        v = self.edited(0, t="Reshit", k="lat")
        del v["spans"][0]["s"]
        rep = self.run_check(v)
        self.assertFalse(any("латинская форма" in e for e in rep.errors), rep.errors)
        for wrong in ("RESHIT", "ReShit", "Reshiyt"):
            v["spans"][0]["t"] = wrong
            rep = self.run_check(v)
            self.assertError(rep, "латинская форма должна быть «reshit»")

    def test_function_span_on_content_lemma_needs_exception(self):
        # Ошибка леммы OSHB (Чис 24:20 adei под 5703): служебный фрагмент на значимом слове — только с x
        v = self.edited(5, k="fn")
        del v["spans"][5]["s"]
        rep = self.run_check(v)
        self.assertError(rep, "передано только служебной частью")
        v["spans"][5]["x"] = "OSHB: лемма ошибочна, по форме служебное слово"
        rep = self.run_check(v)
        self.assertEqual(rep.errors, [])

    def test_word_without_decision(self):
        (check.LEXICON / "776.json").unlink()
        rep = self.run_check()
        self.assertError(rep, "нет решения в словаре")

    def test_conjunction_alone_does_not_render_noun(self):
        v = copy.deepcopy(GEN_1_1)
        v["spans"][3] = {"t": "и", "w": ["01TSc"], "k": "fn"}
        rep = self.run_check(v)
        self.assertError(rep, "передано только служебной частью")
        v["spans"][3] = {"t": "и", "w": ["01Nvk"], "k": "fn"}
        rep = self.run_check(v)
        self.assertError(rep, "служебным может быть только приставка, окончание")

    def interpretation(self, **source):
        return {"id": "test-claim", "tradition": "Автор", "claim": "утверждение", "lemmas": ["430"],
                "places": ["Gen.1.1"], "source": source,
                "support": [{"claim": "часть", "grade": "compatible", "for": ["Gen.1.1"], "against": []}]}

    def book_source(self, **changes):
        src = {"kind": "book", "book": "test-book", "quote": "короткий отрывок из книги",
               "quoteRu": "короткий отрывок из книги", "checked": "2026-10-17"}
        src.update(changes)
        return src

    def with_book(self, found, pages=False, lang="it"):
        """Подменяет каталог книг: одна книга test-book, цитата находится или нет."""
        orig = check.books.book, check.books.find_quote, check.books.file_matches
        check.books.book = lambda i: {"id": i, "title": "Тест", "pages": pages, "lang": lang} if i == "test-book" else None
        check.books.find_quote = lambda i, q: found
        check.books.file_matches = lambda b: True
        self.addCleanup(lambda: setattr(check.books, "book", orig[0]))
        self.addCleanup(lambda: setattr(check.books, "find_quote", orig[1]))
        self.addCleanup(lambda: setattr(check.books, "file_matches", orig[2]))

    def test_interpretation_needs_checked_source(self):
        rep = self.run_check(interpretation=self.interpretation(title="Книга"))
        self.assertError(rep, "нет проверенного источника")
        self.assertError(rep, "неизвестный вид источника")

    def test_book_quote_found_passes(self):
        self.with_book(found=True)
        rep = self.run_check(interpretation=self.interpretation(**self.book_source()))
        self.assertEqual(rep.errors, [])
        self.assertFalse(any("трактовка" in w for w in rep.warnings))

    def test_book_quote_not_found(self):
        self.with_book(found=False)
        rep = self.run_check(interpretation=self.interpretation(**self.book_source()))
        self.assertError(rep, "отрывок не найден")

    def test_book_unavailable_is_warning(self):
        self.with_book(found=None)
        rep = self.run_check(interpretation=self.interpretation(**self.book_source()))
        self.assertEqual(rep.errors, [])
        self.assertTrue(any("не проверен" in w for w in rep.warnings))

    def test_book_source_rules(self):
        self.with_book(found=True)
        rep = self.run_check(interpretation=self.interpretation(**self.book_source(book="other")))
        self.assertError(rep, "нет в каталоге")
        long_quote = " ".join(["слово"] * 16)
        rep = self.run_check(interpretation=self.interpretation(**self.book_source(quote=long_quote, quoteRu="")))
        self.assertError(rep, "длиннее 15 слов")
        self.assertError(rep, "нет русского перевода")
        rep = self.run_check(interpretation=self.interpretation(**self.book_source(page="12")))
        self.assertError(rep, "нет печатных страниц")

    def test_grade_without_places_needs_source_in_note(self):
        self.with_book(found=True)
        it = self.interpretation(**self.book_source())
        it["support"] = [{"claim": "Внешний факт", "grade": "supported"}]
        self.assertError(self.run_check(interpretation=it), "нет мест в пользу")
        it["support"][0]["note"] = "Геродот 2.59"
        self.assertEqual(self.run_check(interpretation=it).errors, [])

    def test_russian_book_needs_no_translation(self):
        self.with_book(found=True, lang="ru")
        rep = self.run_check(interpretation=self.interpretation(**self.book_source(quoteRu="")))
        self.assertEqual(rep.errors, [])

    def test_letters_ignore_hyphenation_and_quotes(self):
        self.assertEqual(check.books.letters("dell’ac-\nqua «là-acque»"), check.books.letters("dell'acqua \"là acque\""))

    def test_enoch_place_and_geez_lemma(self):
        self.assertTrue(check.ref_exists("1En.1.1"))
        self.assertFalse(check.ref_exists("1En.999.1"))
        lemma = next(iter(check.geez_lexemes()))
        self.assertTrue(str(lemma).startswith("L"))
        self.assertNotIn(lemma, check.lexemes())
        self.with_book(found=True)
        it = self.interpretation(**self.book_source())
        it["places"] = ["1En.1.1"]
        it["lemmas"] = [lemma]
        it["support"] = [{"claim": "часть", "grade": "compatible", "for": ["1En.1.1"], "against": []}]
        self.assertEqual(self.run_check(interpretation=it).errors, [])
        it_ot = self.interpretation(**self.book_source())
        it_ot["lemmas"] = [lemma]
        self.assertError(self.run_check(interpretation=it_ot), "нет в корпусе")
        it_bad = self.interpretation(**self.book_source())
        it_bad["places"] = ["1En.1.1"]
        it_bad["lemmas"] = ["Lno-such-lemma"]
        it_bad["support"] = [{"claim": "часть", "grade": "compatible", "for": ["1En.1.1"], "against": []}]
        self.assertError(self.run_check(interpretation=it_bad), "нет в корпусе")


class StemMatch(unittest.TestCase):
    def test_long_stem_inside_word(self):
        self.assertTrue(check.stem_at_word_start("ход", "приходил"))

    def test_short_stem_after_prefix(self):
        self.assertTrue(check.stem_at_word_start("шл", "пошли"))
        self.assertTrue(check.stem_at_word_start("дн", "дни"))

    def test_short_stem_not_inside_other_word(self):
        self.assertFalse(check.stem_at_word_start("дн", "сегодня"))


class SharedRussian(unittest.TestCase):
    def lex(self, notes=""):
        word = lambda key, display, n="": {"key": key, "kind": "word", "display": display, "notes": n,
                                            "senses": [{"id": "x", "ru": "дело", "gloss": ""}]}
        return {"1697": word("1697", "davar", notes), "4639": word("4639", "maaseh")}

    def test_same_russian_word_warns(self):
        rep = check.Report()
        check.check_shared_ru(self.lex(), rep)
        self.assertEqual(len(rep.warnings), 1)

    def test_reason_in_notes_allows_it(self):
        rep = check.Report()
        check.check_shared_ru(self.lex("«дело» — как у maaseh: …"), rep)
        self.assertEqual(rep.warnings, [])


if __name__ == "__main__":
    unittest.main()
