"""check_chapter: глава Еноха «готово» только при полностью проверенной разметке (ФУНДАМЕНТ §6, 25.11.2026)."""
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "tools"))
import check  # noqa: E402


def run(status, morph_status):
    with tempfile.TemporaryDirectory() as d:
        path = Path(d) / "1En" / "001.json"
        path.parent.mkdir()
        path.write_text(json.dumps({"book": "1En", "chapter": 1, "rules": check.rules_version(),
                                    "status": status, "verses": []}), "utf-8")
        rep = check.Report()
        with mock.patch.object(check, "corpus_chapter", return_value={"verses": []}), \
             mock.patch.object(check, "enoch_morph", return_value={"e1": {"status": morph_status}}):
            check.check_chapter(path, {}, rep, check.rules_version())
        return [m for m in rep.errors if "не проверена" in m]


class EnochReady(unittest.TestCase):
    def test_ready_with_unchecked_word_is_error(self):
        self.assertTrue(run("ready", "auto"))

    def test_ready_fully_checked_ok(self):
        self.assertEqual(run("ready", "checked"), [])

    def test_draft_with_unchecked_word_ok(self):
        self.assertEqual(run("draft", "unsure"), [])


if __name__ == "__main__":
    unittest.main()
