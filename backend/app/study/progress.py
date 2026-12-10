"""Saved position, shared by your devices. The most recent change wins."""
import time

from .. import db

PHASES = ("READING", "EXPLAINING", "SECTION_CONVERSATION", "CHAPTER_CONVERSATION", "BOOK_REVIEW")


def get(book_id):
    return db.one("SELECT * FROM progress WHERE book_id = ?", book_id)


def save(book_id, chapter_id, section_id, sentence, phase, updated):
    """Store a position unless a newer one is already saved. Returns what is stored."""
    if phase not in PHASES:
        raise ValueError(f"Unknown phase {phase}")
    belongs = db.one("SELECT 1 FROM section s JOIN chapter c ON c.id = s.chapter_id "
                     "WHERE s.id = ? AND c.id = ? AND c.book_id = ?", section_id, chapter_id, book_id)
    if not belongs:
        raise ValueError("That section is not in that chapter and book.")
    updated = min(float(updated), time.time() + 60)  # a device with a fast clock cannot block the others
    db.run("INSERT INTO progress (book_id, chapter_id, section_id, sentence, phase, updated) VALUES (?,?,?,?,?,?) "
           "ON CONFLICT(book_id) DO UPDATE SET chapter_id = excluded.chapter_id, section_id = excluded.section_id, "
           "sentence = excluded.sentence, phase = excluded.phase, updated = excluded.updated "
           "WHERE excluded.updated >= progress.updated",
           book_id, chapter_id, section_id, max(0, int(sentence)), phase, updated)
    return get(book_id)
