"""Юбилеи: свидетели стихов (кумранский еврейский, латынь, Смирнов) в сборке build_jubilees.py (И1, 06.12.2026).

Запуск из reader: python -m unittest discover -s tests
"""
import json
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "tools"))

import build_jubilees  # noqa: E402

CORPUS = ROOT / "corpus" / "jubilees" / "Jub"


class JubileesWitnesses(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.by, cls.info = build_jubilees.load_witnesses()

    def test_hebrew_line_at_21_2(self):
        heb = self.by["Jub.21.2"]["heb"]
        self.assertTrue(any(h["scroll"] == "4Q219" for h in heb))
        self.assertTrue(all(h["confidence"] in ("точно", "вероятно") for h in heb))
        self.assertTrue(all(h["text"].strip() for h in heb))

    def test_hebrew_at_2_20_and_33_12(self):
        self.assertTrue(any(h["scroll"] == "4Q216" for h in self.by["Jub.2.20"]["heb"]))
        self.assertTrue(any(h["scroll"] == "4Q221" for h in self.by["Jub.33.12"]["heb"]))

    def test_weak_binding_not_shown(self):
        # «предположительно» остаётся в jubilees-hebrew-verses.json, в читалку не идёт
        for ref, w in self.by.items():
            for h in w.get("heb", []):
                self.assertNotEqual(h["confidence"], "предположительно", ref)

    def test_latin_only_text_in_13_49(self):
        lat = self.by["Jub.21.2"]["lat"]
        self.assertEqual(set(lat[0]), {"text", "conf"})  # сноски Charles (note) не берутся
        chapters = {int(ref.split(".")[1]) for ref, w in self.by.items() if "lat" in w}
        self.assertEqual((min(chapters), max(chapters)), (13, 49))

    def test_smirnov_like_enoch(self):
        s = self.by["Jub.1.1"]["smirnov"]
        self.assertEqual((s[0]["c"], s[0]["v"]), (1, 1))
        self.assertTrue(s[0]["text"])

    @unittest.skipUnless((CORPUS / "021.json").exists(), "корпус Юбилеев не собран: python tools/build_jubilees.py")
    def test_built_corpus_has_witnesses(self):
        ch = json.loads((CORPUS / "021.json").read_text(encoding="utf-8"))
        v = {x["n"]: x for x in ch["verses"]}[2]
        self.assertTrue(v["heb"])
        self.assertTrue(v["lat"][0]["text"])
        self.assertTrue(v["smirnov"][0]["text"])


if __name__ == "__main__":
    unittest.main()
