"""SQLite database: one file, one user.

Every function opens a short-lived connection, so the web server's threads and
the background workers never share one.
"""
import json
import sqlite3
import time
from contextlib import contextmanager

from . import config

# AUTOINCREMENT: an id is never reused, so a phone cannot mix up a removed book with a new one.
SCHEMA = """
CREATE TABLE IF NOT EXISTS book (
    id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, file TEXT NOT NULL, source TEXT NOT NULL,
    library_order INTEGER NOT NULL, engine TEXT NOT NULL, created REAL NOT NULL,
    mode TEXT NOT NULL DEFAULT 'full');   -- default study mode: read, ask or full
CREATE TABLE IF NOT EXISTS chapter (
    id INTEGER PRIMARY KEY AUTOINCREMENT, book_id INTEGER NOT NULL REFERENCES book(id) ON DELETE CASCADE,
    position INTEGER NOT NULL, title TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS section (
    id INTEGER PRIMARY KEY AUTOINCREMENT, chapter_id INTEGER NOT NULL REFERENCES chapter(id) ON DELETE CASCADE,
    position INTEGER NOT NULL, title TEXT NOT NULL,
    start_page INTEGER NOT NULL, start_heading TEXT NOT NULL,
    end_page INTEGER NOT NULL, end_heading TEXT NOT NULL,
    part INTEGER NOT NULL, parts INTEGER NOT NULL,
    blocks TEXT,           -- JSON, filled the first time the section is prepared
    summary TEXT);
CREATE TABLE IF NOT EXISTS sentence (
    section_id INTEGER NOT NULL REFERENCES section(id) ON DELETE CASCADE,
    idx INTEGER NOT NULL, paragraph INTEGER NOT NULL, text TEXT NOT NULL,
    PRIMARY KEY (section_id, idx));
CREATE TABLE IF NOT EXISTS figure (
    id INTEGER PRIMARY KEY AUTOINCREMENT, section_id INTEGER NOT NULL REFERENCES section(id) ON DELETE CASCADE,
    label TEXT NOT NULL, image_path TEXT NOT NULL, caption TEXT NOT NULL, description TEXT);
CREATE TABLE IF NOT EXISTS explanation (
    section_id INTEGER NOT NULL REFERENCES section(id) ON DELETE CASCADE,
    depth TEXT NOT NULL, text TEXT NOT NULL, sentences TEXT NOT NULL, created REAL NOT NULL,
    PRIMARY KEY (section_id, depth));
CREATE TABLE IF NOT EXISTS audio_clip (
    hash TEXT PRIMARY KEY, text TEXT NOT NULL, voice TEXT NOT NULL, path TEXT, created REAL NOT NULL);
CREATE TABLE IF NOT EXISTS progress (
    book_id INTEGER PRIMARY KEY REFERENCES book(id) ON DELETE CASCADE,
    chapter_id INTEGER NOT NULL, section_id INTEGER NOT NULL,
    sentence INTEGER NOT NULL, phase TEXT NOT NULL, updated REAL NOT NULL);
CREATE TABLE IF NOT EXISTS message (
    id INTEGER PRIMARY KEY, type TEXT NOT NULL, book_id INTEGER NOT NULL REFERENCES book(id) ON DELETE CASCADE,
    chapter_id INTEGER, section_id INTEGER, role TEXT NOT NULL, text TEXT NOT NULL, created REAL NOT NULL);
CREATE TABLE IF NOT EXISTS struggle (
    id INTEGER PRIMARY KEY, book_id INTEGER NOT NULL REFERENCES book(id) ON DELETE CASCADE,
    chapter_id INTEGER, section_id INTEGER, kind TEXT NOT NULL, detail TEXT NOT NULL, created REAL NOT NULL,
    pending INTEGER NOT NULL DEFAULT 0);  -- 1 = on the "Needs explaining" list
CREATE TABLE IF NOT EXISTS chapter_summary (
    chapter_id INTEGER PRIMARY KEY REFERENCES chapter(id) ON DELETE CASCADE,
    text TEXT NOT NULL, sentences TEXT NOT NULL, created REAL NOT NULL);
CREATE TABLE IF NOT EXISTS setting (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS goal (   -- reading goal: chapters a day, counted from a start date and chapter
    book_id INTEGER PRIMARY KEY REFERENCES book(id) ON DELETE CASCADE,
    chapters REAL NOT NULL, started TEXT NOT NULL, first_chapter INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS section_size (   -- printed words, for the "time left" estimate
    section_id INTEGER PRIMARY KEY REFERENCES section(id) ON DELETE CASCADE, words INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS pace (   -- how long you really took; covered = length of the audio you got through
    id INTEGER PRIMARY KEY, kind TEXT NOT NULL, seconds REAL NOT NULL, covered REAL NOT NULL, created REAL NOT NULL);
"""

DEFAULT_SETTINGS = {
    "reading_speed": 1.0,
    "explaining_speed": 1.0,
    "depth": "deep",
    "voice_gender": "female",
    "current_book": None,
}


def db_path():
    return config.DATA_DIR / "reading_bot.db"


@contextmanager
def connect():
    config.DATA_DIR.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(db_path(), timeout=30)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    try:
        with conn:  # commits on success, rolls back on error
            yield conn
    finally:
        conn.close()


def init():
    with connect() as c:
        c.execute("PRAGMA journal_mode = WAL")  # lets reads continue while a worker writes
        c.executescript(SCHEMA)


def one(sql, *args):
    with connect() as c:
        row = c.execute(sql, args).fetchone()
    return dict(row) if row else None


def all_(sql, *args):
    with connect() as c:
        return [dict(r) for r in c.execute(sql, args).fetchall()]


def run(sql, *args):
    with connect() as c:
        return c.execute(sql, args).lastrowid


def get_settings():
    settings = dict(DEFAULT_SETTINGS)
    for row in all_("SELECT key, value FROM setting"):
        settings[row["key"]] = json.loads(row["value"])
    return settings


def set_settings(changes: dict):
    with connect() as c:
        for key, value in changes.items():
            if key in DEFAULT_SETTINGS:
                c.execute("INSERT OR REPLACE INTO setting VALUES (?, ?)", (key, json.dumps(value)))


def add_message(type_, book_id, chapter_id, section_id, role, text):
    return run("INSERT INTO message (type, book_id, chapter_id, section_id, role, text, created) "
               "VALUES (?,?,?,?,?,?,?)", type_, book_id, chapter_id, section_id, role, text, time.time())


def add_struggle(book_id, chapter_id, section_id, kind, detail, pending=False):
    detail = detail[:600]
    if pending and one("SELECT 1 FROM struggle WHERE section_id = ? AND detail = ? AND pending = 1", section_id, detail):
        return None  # pressed twice on the same paragraph
    return run("INSERT INTO struggle (book_id, chapter_id, section_id, kind, detail, created, pending) "
               "VALUES (?,?,?,?,?,?,?)", book_id, chapter_id, section_id, kind, detail, time.time(), int(pending))
