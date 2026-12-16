"""The facts behind "time left": how long each section sounds, and how you really study.

The arithmetic itself is in frontend/lib/estimate.js, so the answer changes the moment
you move the speed control, and still works offline.
"""
import json
import threading
import time

import pymupdf

from .. import db
from ..books import files, importer
from ..speech import audio

KINDS = ("read", "ask", "full", "section", "chapter", "book")  # three study modes, three conversations
EXPLANATION_LETTERS = {"quick": 1450, "normal": 3500, "deep": 7000}  # guesses until some are written
LETTERS_PER_WORD = 5.0  # spoken letters for each word printed in the PDF (a guess until sections are opened)


LOCK = threading.Lock()  # held while a book's PDF is open for counting, so it cannot be removed meanwhile


def count_words(book_id):
    """Count the printed words of every section, once per book."""
    with LOCK:
        _count_words(book_id)


def _count_words(book_id):
    missing = db.all_("SELECT s.* FROM section s JOIN chapter c ON c.id = s.chapter_id WHERE c.book_id = ? "
                      "AND s.id NOT IN (SELECT section_id FROM section_size)", book_id)
    if not missing:
        return
    with pymupdf.open(files.pdf_path(book_id)) as doc:
        offsets, texts, total = importer._word_offsets(doc)

    def place(page, heading):
        """Number of words in the book before this heading."""
        return importer._entries([(1, heading, page)], offsets, texts, total)[0][3]

    rows = []
    for s in missing:
        start = place(s["start_page"], s["start_heading"])
        if s["end_heading"]:
            end = place(s["end_page"], s["end_heading"])
        else:  # to the end of the last page
            end = offsets[s["end_page"]] if s["end_page"] < len(offsets) else total
        rows.append((s["id"], max(0, end - start) // s["parts"]))
    with db.connect() as c:
        c.executemany("INSERT INTO section_size (section_id, words) VALUES (?,?) "
                      "ON CONFLICT (section_id) DO UPDATE SET words = excluded.words", rows)


def letters_per_second():
    """How fast the voice speaks at normal speed, measured from audio already made."""
    import soundfile
    letters = seconds = 0.0
    for row in db.all_("SELECT text, path FROM audio_clip WHERE path IS NOT NULL ORDER BY created DESC LIMIT 40"):
        try:
            seconds += soundfile.info(row["path"]).duration
            letters += len(row["text"])
        except (OSError, RuntimeError):
            continue  # the file was removed
    return letters / seconds if seconds > 20 else audio._pace["letters_per_second"]


def totals():
    """Your recent study habits, added up for each kind."""
    result = {}
    for kind in KINDS:
        result[kind] = db.one("SELECT COALESCE(SUM(seconds), 0) AS seconds, COALESCE(SUM(covered), 0) AS covered, "
                              "COUNT(*) AS count FROM (SELECT * FROM pace WHERE kind = ? ORDER BY id DESC LIMIT 500) AS recent",
                              kind)
    return result


def record(kind, seconds, covered):
    if kind not in KINDS:
        raise ValueError("Unknown kind of study time")
    limit = lambda value: min(3600.0, max(0.0, float(value)))
    db.run("INSERT INTO pace (kind, seconds, covered, created) VALUES (?,?,?,?)",
           kind, limit(seconds), limit(covered), time.time())


def for_book(book_id):
    if not db.one("SELECT 1 FROM book WHERE id = ?", book_id):
        raise KeyError("No such book")
    count_words(book_id)
    sections = db.all_(
        "SELECT s.id, z.words, s.blocks IS NOT NULL AS opened, "
        "(SELECT COALESCE(SUM(LENGTH(text)), 0) FROM sentence WHERE section_id = s.id) AS letters, "
        "(SELECT COUNT(*) FROM sentence WHERE section_id = s.id) AS sentences "
        "FROM section s JOIN chapter c ON c.id = s.chapter_id JOIN section_size z ON z.section_id = s.id "
        "WHERE c.book_id = ?", book_id)

    opened = [s for s in sections if s["opened"]]
    ratio = ((1500 * LETTERS_PER_WORD + sum(s["letters"] for s in opened))
             / (1500 + sum(s["words"] for s in opened)))

    written = {}
    for row in db.all_("SELECT section_id, depth, sentences FROM explanation"):
        written[row["section_id"], row["depth"]] = sum(map(len, json.loads(row["sentences"])))
    usual = {}
    for depth, guess in EXPLANATION_LETTERS.items():
        found = [letters for (_, d), letters in written.items() if d == depth]
        usual[depth] = (2 * guess + sum(found)) / (2 + len(found))

    speed = letters_per_second()
    return {
        "sections": {s["id"]: {
            "read": round((s["letters"] if s["opened"] else s["words"] * ratio) / speed, 1),
            "explain": {d: round(written.get((s["id"], d), usual[d]) / speed, 1) for d in usual},
            "sentences": s["sentences"],
        } for s in sections},
        "letters_per_second": round(speed, 2),
        "totals": totals(),
    }
