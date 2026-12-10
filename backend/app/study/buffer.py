"""Prepare things before they are needed, so there is no waiting.

While you listen to a section: make its reading audio, write its explanation and
the explanation's audio, then do the same for the next section.
"""
import queue
import threading

from .. import db
from ..books.importer import prepare_section
from ..speech import audio
from ..tutor import tutor

_jobs: queue.Queue = queue.Queue()
_generation = 0  # a newer request (you jumped elsewhere) cancels older waiting jobs
_worker = None
_guard = threading.Lock()


def sentences_of(section_id):
    return [r["text"] for r in db.all_("SELECT text FROM sentence WHERE section_id = ? ORDER BY idx", section_id)]


def next_section_id(section_id):
    info = tutor.section_info(section_id)
    row = db.one("SELECT s.id FROM section s JOIN chapter c ON c.id = s.chapter_id WHERE c.book_id = ? AND "
                 "(c.position > ? OR (c.position = ? AND s.position > ?)) ORDER BY c.position, s.position LIMIT 1",
                 info["book_id"], info["chapter_position"], info["chapter_position"], info["position"])
    return row["id"] if row else None


def prepare(section_id, depth, explain, reading_priority, explanation_priority):
    prepare_section(section_id)
    audio.prefetch(sentences_of(section_id), reading_priority)
    if not explain:
        return
    explanation = tutor.explain(section_id, depth, background=True)
    audio.prefetch(explanation["sentences"], explanation_priority)


def _work():
    while True:
        generation, section_id, depth, explain, priorities = _jobs.get()
        if generation != _generation:
            continue
        try:
            prepare(section_id, depth, explain, *priorities)
        except Exception as error:  # background work must never stop the app
            print(f"Background preparation of section {section_id} failed: {error}")


def start(section_id, depth, explain=True):
    global _generation, _worker
    with _guard:
        _generation += 1
        _jobs.put((_generation, section_id, depth, explain, (audio.CURRENT, audio.SOON)))
        following = next_section_id(section_id)
        if following:
            _jobs.put((_generation, following, depth, explain, (audio.LATER, audio.LATER)))
        if _worker is None:
            _worker = threading.Thread(target=_work, daemon=True)
            _worker.start()
