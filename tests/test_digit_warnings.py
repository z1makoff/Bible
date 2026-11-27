"""check.digit_warnings: цифра ed1 внутри слова без своего фрагмента (решение Opus 27.11.2026)."""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "tools"))
import check  # noqa: E402

LEX = {
    "L7": {"kind": "word", "senses": [{"id": "seven", "ru": "семь", "stems": ["сем"]}]},
    "Lstar": {"kind": "word", "senses": [{"id": "star", "ru": "звезда", "stems": ["звёзд"]}]},
}


def word(digit_lemma="L7"):
    return {"id": "e1", "tr": "7kokab", "segs": [
        {"t": "፯", "lemma": digit_lemma, "prefix": None, "morph": None},
        {"t": "ከዋክብተ", "lemma": "Lstar", "prefix": None, "morph": None}]}


def run(spans, w=None, omit=None):
    rep = check.Report()
    v = {"n": 1, "spans": spans}
    if omit:
        v["omit"] = omit
    check.digit_warnings(v, {"e1": w or word()}, LEX, rep, "1En 18:13")
    return rep.warnings


class DigitWarnings(unittest.TestCase):
    def test_number_with_own_span(self):
        self.assertEqual(run([{"t": "семь", "w": ["e1"], "s": "seven"}, {"t": "звёзд", "w": ["e1"], "s": "star"}]), [])

    def test_number_as_gray_insert(self):
        warns = run([{"t": "семь", "k": "ins"}, {"t": "звёзд", "w": ["e1"], "s": "star"}])
        self.assertTrue(any("нет своего фрагмента" in x for x in warns), warns)

    def test_number_as_function_span(self):
        warns = run([{"t": "семь", "w": ["e1"], "k": "fn"}, {"t": "звёзд", "w": ["e1"], "s": "star"}])
        self.assertTrue(any("нет своего фрагмента" in x for x in warns), warns)

    def test_sense_given_per_word(self):
        self.assertEqual(run([{"t": "семь звёзд", "w": ["e1"], "s": {"e1": "seven"}}]), [])

    def test_digit_without_lemma(self):
        warns = run([{"t": "звёзд", "w": ["e1"], "s": "star"}], w=word(None))
        self.assertTrue(any("нет леммы" in x for x in warns), warns)

    def test_omitted_word_skipped(self):
        self.assertEqual(run([{"t": "семь", "k": "ins"}], omit={"e1": "причина"}), [])


if __name__ == "__main__":
    unittest.main()
