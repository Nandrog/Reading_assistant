"""The database: a local SQLite file, or PostgreSQL when DATABASE_URL is set.

The queries are written once, in SQL that both accept, with ? for values.
On PostgreSQL the tables live in their own "reading" schema. That keeps them apart from
the accounts and discussion tables that Prisma manages, and Supabase does not publish
them through its web interface.
"""
import json
import sqlite3
import time
from contextlib import contextmanager
import os
import queue
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit
from contextvars import ContextVar

from . import config

_current_user_id: ContextVar[str | None] = ContextVar("current_user_id", default=None)


def set_user_id(user_id):
    return _current_user_id.set(user_id)


def reset_user_id(token):
    _current_user_id.reset(token)


def current_user_id():
    return _current_user_id.get()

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
CREATE TABLE IF NOT EXISTS book_file (   -- a copy of each PDF, for servers whose disk is wiped (PostgreSQL only)
    book_id INTEGER NOT NULL REFERENCES book(id) ON DELETE CASCADE, part INTEGER NOT NULL, data BLOB NOT NULL,
    PRIMARY KEY (book_id, part));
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


def postgres_url():
    return os.getenv("DATABASE_URL", "")


def _libpq_url(url):
    """Supabase's address carries options meant for Prisma, which PostgreSQL itself rejects."""
    parts = urlsplit(url)
    prisma_only = {"pgbouncer", "connection_limit", "pool_timeout", "schema"}
    query = urlencode([(k, v) for k, v in parse_qsl(parts.query) if k not in prisma_only])
    return urlunsplit(parts._replace(query=query))


def schema_for_postgres():
    sql = SCHEMA.replace("INTEGER PRIMARY KEY AUTOINCREMENT", "SERIAL PRIMARY KEY")
    sql = sql.replace("id INTEGER PRIMARY KEY,", "id SERIAL PRIMARY KEY,")
    # REAL is too coarse for times in PostgreSQL.
    return sql.replace(" REAL", " DOUBLE PRECISION").replace(" BLOB", " BYTEA")


class Row:
    """Behaves like sqlite3.Row: read by name or by position, and dict(row) works."""

    def __init__(self, names, values):
        self.names, self.values = names, values

    def keys(self):
        return self.names

    def __getitem__(self, key):
        return self.values[key if isinstance(key, int) else self.names.index(key)]

    def __iter__(self):
        return iter(self.values)

    def __len__(self):
        return len(self.values)


def _row_factory(cursor):
    names = [c.name for c in cursor.description] if cursor.description else []
    return lambda values: Row(names, values)


def _clean(values):
    # Text taken from PDFs can hold a zero byte, which PostgreSQL refuses.
    return tuple(v.replace("\x00", "") if isinstance(v, str) else v for v in values)


class _Postgres:
    """Gives a PostgreSQL connection the same two methods the code uses on SQLite."""

    def __init__(self, conn):
        self.conn = conn

    def execute(self, sql, args=()):
        return self.conn.execute(sql.replace("?", "%s"), _clean(args))

    def executemany(self, sql, rows):
        cursor = self.conn.cursor()
        cursor.executemany(sql.replace("?", "%s"), [_clean(r) for r in rows])
        return cursor


# Connecting to an online database takes a moment, so finished connections are kept for reuse.
_idle: queue.LifoQueue = queue.LifoQueue(maxsize=5)


def _open():
    try:
        import psycopg
    except ImportError as error:
        raise RuntimeError("Install the psycopg dependency to use DATABASE_URL.") from error
    while True:
        try:
            url, conn = _idle.get_nowait()
        except queue.Empty:
            break
        if url == postgres_url() and not conn.closed:
            try:
                conn.execute("SELECT 1")  # the server may have dropped it while it waited
                return conn
            except psycopg.Error:
                pass
        conn.close()
    # Supabase's shared pooler cannot keep prepared statements.
    return psycopg.connect(_libpq_url(postgres_url()), row_factory=_row_factory, prepare_threshold=None,
                           connect_timeout=20)


@contextmanager
def connect():
    if postgres_url():
        conn = _open()
        try:
            conn.execute("SET LOCAL search_path TO reading")  # lasts for this transaction only
            yield _Postgres(conn)
            conn.commit()
        except BaseException:
            conn.close()  # closing also rolls back
            raise
        try:
            _idle.put_nowait((postgres_url(), conn))
        except queue.Full:
            conn.close()
        return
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
        if postgres_url():
            c.execute("SELECT pg_advisory_xact_lock(7462001)")  # two servers starting at once take turns
            c.execute("CREATE SCHEMA IF NOT EXISTS reading")
            for statement in schema_for_postgres().split(";\n"):
                if statement.strip():
                    c.conn.execute(statement)
        else:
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
        c.execute(sql, args)


def get_settings():
    settings = dict(DEFAULT_SETTINGS)
    for row in all_("SELECT key, value FROM setting"):
        settings[row["key"]] = json.loads(row["value"])
    return settings


def set_settings(changes: dict):
    with connect() as c:
        for key, value in changes.items():
            if key in DEFAULT_SETTINGS:
                c.execute("INSERT INTO setting (key, value) VALUES (?, ?) "
                          "ON CONFLICT (key) DO UPDATE SET value = excluded.value", (key, json.dumps(value)))


def add_message(type_, book_id, chapter_id, section_id, role, text):
    return one("INSERT INTO message (type, book_id, chapter_id, section_id, role, text, created) "
               "VALUES (?,?,?,?,?,?,?) RETURNING id",
               type_, book_id, chapter_id, section_id, role, text, time.time())["id"]


def add_struggle(book_id, chapter_id, section_id, kind, detail, pending=False):
    detail = detail[:600]
    if pending and one("SELECT 1 FROM struggle WHERE section_id = ? AND detail = ? AND pending = 1", section_id, detail):
        return None  # pressed twice on the same paragraph
    return one("INSERT INTO struggle (book_id, chapter_id, section_id, kind, detail, created, pending) "
               "VALUES (?,?,?,?,?,?,?) RETURNING id",
               book_id, chapter_id, section_id, kind, detail, time.time(), int(pending))["id"]
