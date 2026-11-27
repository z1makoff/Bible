"""Карточки имён без статьи Дильмана (N-<латиница>): проверка check.py. Данные во временной папке.

Запуск: python -X utf8 -m unittest discover -s tests
"""
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "tools"))
import check  # noqa: E402

HIST = [{"date": "2026-11-27", "by": "test", "change": "создано"}]
PATCH = ("GEEZ_LEXICON", "ENOCH_TRANSLATIONS", "ENOCH_CORPUS", "ENOCH_MORPH", "GEEZ_LEXEMES")


def name_card(display="Tameel", geez=None, places=None, **extra):
    data = {
        "key": f"N-{display}", "kind": "name", "display": display,
        "geez": geez if geez is not None else ["ጣሚኤል"], "tr": "ṭāmiʾel",
        "places": places if places is not None else ["1En.1.1"],
        "senses": [], "status": "draft", "notes": "У Дильмана статьи нет.", "history": HIST,
    }
    data.update(extra)
    return data


class NameCardCheck(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.saved = {name: getattr(check, name) for name in PATCH}
        check.GEEZ_LEXICON = self.root / "decisions" / "geez"
        check.ENOCH_TRANSLATIONS = self.root / "translations" / "1En"
        check.ENOCH_CORPUS = self.root / "corpus" / "enoch" / "1En"
        check.ENOCH_MORPH = self.root / "morph" / "enoch"
        check.GEEZ_LEXEMES = self.root / "corpus" / "geez-lexemes.json"
        for folder in (check.GEEZ_LEXICON, check.ENOCH_TRANSLATIONS, check.ENOCH_CORPUS, check.ENOCH_MORPH):
            folder.mkdir(parents=True)
        version = check.rules_version() or "1.4"
        (self.root / "ПРАВИЛА.md").write_text(f"Версия {version}\n", encoding="utf-8")
        self.write_json(check.GEEZ_LEXEMES, {})
        self.write_json(check.ENOCH_CORPUS / "001.json", self.corpus())
        self.write_json(check.ENOCH_MORPH / "001.json", self.morph("N-Tameel"))
        self.write_json(check.GEEZ_LEXICON / "N-Tameel.json", name_card())
        self.save_translation(self.translation())
        check.clear_enoch_caches()

    def tearDown(self):
        for name, value in self.saved.items():
            setattr(check, name, value)
        check.clear_enoch_caches()
        self.tmp.cleanup()

    def write_json(self, path, data):
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")

    def corpus(self):
        return {"book": "1En", "chapter": 1, "verses": [{
            "ref": "1En.1.1", "n": 1,
            "words": [{"id": "e10001", "text": "ጣሚኤል", "tr": "ṭāmiʾel", "lat": "tamiel", "lang": "G",
                       "segs": [{"t": "ጣሚኤል", "lemma": None, "prefix": None, "morph": None}]}],
        }]}

    def morph(self, lemma):
        return {"chapter": 1, "words": {
            "e10001": {"status": "unsure", "gram": "имя", "alts": [], "note": "имя, в словаре нет",
                       "segs": [{"t": "ጣሚኤል", "lemma": lemma, "prefix": None, "morph": None}]},
        }}

    def translation(self):
        return {"book": "1En", "chapter": 1, "rules": check.rules_version() or "1.4", "status": "draft",
                "verses": [{"n": 1, "spans": [{"t": "Tameel", "w": ["e10001"], "k": "lat"}]}]}

    def save_translation(self, data):
        self.write_json(check.ENOCH_TRANSLATIONS / "001.json", data)

    def run_check(self):
        check.clear_enoch_caches()
        rep = check.Report()
        lex = check.load_geez_lexicon(rep)
        check.check_chapter(check.ENOCH_TRANSLATIONS / "001.json", lex, rep, check.rules_version())
        return rep

    def run_lexicon(self):
        check.clear_enoch_caches()
        rep = check.Report()
        check.load_geez_lexicon(rep)
        return rep

    def assertError(self, rep, fragment):
        self.assertTrue(any(fragment in e for e in rep.errors), f"нет ошибки «{fragment}»: {rep.errors}")

    def test_name_lat_accepted(self):
        rep = self.run_check()
        self.assertEqual(rep.errors, [])
        self.assertTrue(any("не checked" in w for w in rep.warnings))

    def test_name_wrong_latin_form(self):
        data = self.translation()
        data["verses"][0]["spans"][0]["t"] = "Tamiel"
        self.save_translation(data)
        self.assertError(self.run_check(), "латинская форма должна быть «Tameel»")

    def test_name_display_form_allowed(self):
        self.write_json(check.GEEZ_LEXICON / "N-Tameel.json", name_card(displayForms=["Tameel"]))
        data = self.translation()
        data["verses"][0]["spans"][0]["t"] = "Tameel"
        self.save_translation(data)
        self.assertEqual(self.run_check().errors, [])

    def test_name_cannot_be_translated(self):
        data = self.translation()
        data["verses"][0]["spans"][0] = {"t": "Тамеэль", "w": ["e10001"], "s": "name"}
        self.save_translation(data)
        self.assertError(self.run_check(), "имена и титулы не переводятся")

    def test_missing_name_card(self):
        (check.GEEZ_LEXICON / "N-Tameel.json").unlink()
        self.assertError(self.run_check(), "для слова N-Tameel нет решения в словаре")

    def test_name_card_kind_must_be_name(self):
        self.write_json(check.GEEZ_LEXICON / "N-Tameel.json", name_card(kind="word"))
        self.assertError(self.run_lexicon(), "карточка имени должна иметь kind name")

    def test_name_card_key_matches_display(self):
        card = name_card(display="Tamiel")
        card["key"] = "N-Tameel"
        self.write_json(check.GEEZ_LEXICON / "N-Tameel.json", card)
        self.assertError(self.run_lexicon(), "не совпадает с латинской формой")

    def test_name_card_needs_geez_forms(self):
        self.write_json(check.GEEZ_LEXICON / "N-Tameel.json", name_card(geez=[]))
        self.assertError(self.run_lexicon(), "нет форм геэза")

    def test_name_card_needs_notes(self):
        self.write_json(check.GEEZ_LEXICON / "N-Tameel.json", name_card(notes=""))
        self.assertError(self.run_lexicon(), "нет заметки")

    def test_name_card_places_must_exist(self):
        self.write_json(check.GEEZ_LEXICON / "N-Tameel.json", name_card(places=["1En.9.9"]))
        self.assertError(self.run_lexicon(), "места 1En.9.9 нет в корпусе")

    def test_name_card_place_must_have_lemma(self):
        self.write_json(check.ENOCH_MORPH / "001.json", self.morph(None))
        self.assertError(self.run_lexicon(), "в 1En.1.1 этой леммы-карточки нет")

    def test_gray_ins_omit_warns(self):
        self.write_json(check.ENOCH_MORPH / "001.json", self.morph(None))
        (check.GEEZ_LEXICON / "N-Tameel.json").unlink()
        data = self.translation()
        data["verses"][0]["spans"] = [{"t": "Tameel", "k": "ins"}]
        data["verses"][0]["omit"] = {"e10001": "ጣሚኤል — имя без статьи Дильмана; написание Tameel дано серой вставкой"}
        self.save_translation(data)
        rep = self.run_check()
        self.assertEqual(rep.errors, [])
        self.assertTrue(any("имя есть в тексте" in w and "e10001" in w for w in rep.warnings), rep.warnings)

    def test_gray_number_omit_warns(self):
        corpus = self.corpus()
        corpus["verses"][0]["words"] = [{"id": "e10001", "text": "፪፻", "tr": "200", "lat": "200", "lang": "G",
                                         "segs": [{"t": "፪፻", "lemma": None}]}]
        self.write_json(check.ENOCH_CORPUS / "001.json", corpus)
        morph = {"chapter": 1, "words": {"e10001": {"status": "checked", "gram": "числительное", "alts": [],
                                                   "segs": [{"t": "፪፻", "lemma": None}]}}}
        self.write_json(check.ENOCH_MORPH / "001.json", morph)
        (check.GEEZ_LEXICON / "N-Tameel.json").unlink()
        data = self.translation()
        data["verses"][0]["spans"] = [{"t": "двести", "k": "ins"}]
        data["verses"][0]["omit"] = {"e10001": "፪፻ — числительное без статьи; «двести» дано серой вставкой"}
        self.save_translation(data)
        rep = self.run_check()
        self.assertEqual(rep.errors, [])
        self.assertTrue(any("число есть в тексте" in w for w in rep.warnings), rep.warnings)

    def test_check_enoch_accepts_name_lemma(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "morph" / "enoch").mkdir(parents=True)
            (root / "corpus" / "enoch" / "1En").mkdir(parents=True)
            (root / "decisions" / "geez").mkdir(parents=True)
            self.write_json(root / "morph" / "enoch" / "001.json", self.morph("N-Tameel"))
            self.write_json(root / "corpus" / "enoch" / "1En" / "001.json", self.corpus())
            self.write_json(root / "corpus" / "geez-lexemes.json", {})
            self.write_json(root / "decisions" / "geez" / "N-Tameel.json", name_card())
            rep = check.Report()
            with mock.patch.object(check, "ROOT", root), mock.patch.object(check, "CORPUS", root / "corpus"), \
                    mock.patch.object(check, "GEEZ_LEXICON", root / "decisions" / "geez"):
                check.check_enoch(rep)
            self.assertEqual(rep.errors, [])

    def test_check_enoch_missing_name_card(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "morph" / "enoch").mkdir(parents=True)
            (root / "corpus" / "enoch" / "1En").mkdir(parents=True)
            self.write_json(root / "morph" / "enoch" / "001.json", self.morph("N-Tameel"))
            self.write_json(root / "corpus" / "enoch" / "1En" / "001.json", self.corpus())
            self.write_json(root / "corpus" / "geez-lexemes.json", {})
            rep = check.Report()
            with mock.patch.object(check, "ROOT", root), mock.patch.object(check, "CORPUS", root / "corpus"), \
                    mock.patch.object(check, "GEEZ_LEXICON", root / "decisions" / "geez"):
                check.check_enoch(rep)
            self.assertTrue(any("карточки имени N-Tameel нет" in e for e in rep.errors), rep.errors)


class ServerNameCard(unittest.TestCase):
    """Карточка имени в API читалки (app/server.py): name_public и lexeme."""

    def setUp(self):
        sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "app"))
        import server  # noqa: E402
        self.server = server
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        (self.root / "decisions" / "geez").mkdir(parents=True)
        self.card = name_card(places=["1En.6.7", "1En.69.2"])
        (self.root / "decisions" / "geez" / "N-Tameel.json").write_text(
            json.dumps(self.card, ensure_ascii=False), encoding="utf-8")
        self.data = object.__new__(server.Data)
        self.patches = [mock.patch.object(server, "ROOT", self.root),
                        mock.patch.object(server, "USER", self.root / "user")]
        for p in self.patches:
            p.start()

    def tearDown(self):
        for p in self.patches:
            p.stop()
        self.tmp.cleanup()

    def test_name_public(self):
        pub = self.data.name_public("N-Tameel")
        self.assertTrue(pub["info"]["nameCard"])
        self.assertTrue(pub["info"]["geez"])
        self.assertEqual(pub["info"]["lemma"], "ጣሚኤል")
        self.assertEqual(pub["info"]["xlit"], "ṭāmiʾel")
        self.assertIsNone(pub["info"]["n"])
        self.assertEqual(pub["count"], 2)
        self.assertEqual(pub["occurrences"], [{"book": "1En", "refs": ["1En.6.7", "1En.69.2"]}])
        self.assertEqual(pub["decision"]["display"], "Tameel")

    def test_lexeme_route(self):
        lx = self.data.lexeme("N-Tameel", "1En.6.7")
        self.assertEqual(lx["key"], "N-Tameel")
        self.assertIn("interpretations", lx)
        self.assertIn("note", lx)

    def test_missing_card(self):
        self.assertIsNone(self.data.name_public("N-Nope"))
        self.assertIsNone(self.data.lexeme("N-Nope", "1En.6.7"))


if __name__ == "__main__":
    unittest.main()
