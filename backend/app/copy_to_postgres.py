"""Copy the books and progress in the local database file into PostgreSQL.

    python -m app.copy_to_postgres           shows what would be copied
    python -m app.copy_to_postgres --copy    copies it

It refuses if the PostgreSQL library already has books, so nothing is ever overwritten.
"""
import sqlite3
import sys

from . import db
from .books import files

TABLES = ("book", "chapter", "section", "sentence", "figure", "explanation", "audio_clip", "progress",
          "message", "struggle", "chapter_summary", "setting", "goal", "section_size", "pace")


def main(copy):
    if not db.postgres_url():
        raise SystemExit("DATABASE_URL is not set, so there is nothing to copy into.")
    if not db.db_path().is_file():
        raise SystemExit("There is no local database to copy.")
    source = sqlite3.connect(f"file:{db.db_path().as_posix()}?mode=ro", uri=True)
    source.row_factory = sqlite3.Row
    present = {r[0] for r in source.execute("SELECT name FROM sqlite_master WHERE type = 'table'")}
    books = source.execute("SELECT id, title, file FROM book ORDER BY library_order").fetchall()
    for book in books:
        path = files.local_pdf(book["file"])
        print(f"- {book['title']}: " + (f"{path.stat().st_size / 1e6:.0f} MB" if path.is_file() else "PDF MISSING"))
    if not copy:
        print("Nothing has been changed. Run again with --copy to copy these books.")
        return
    db.init()
    if db.one("SELECT 1 FROM book"):
        raise SystemExit("The PostgreSQL library already has books. Nothing was copied.")
    with db.connect() as c:
        for table in TABLES:
            if table not in present:
                continue
            rows = source.execute(f"SELECT * FROM {table}").fetchall()
            if not rows:
                continue
            columns = rows[0].keys()
            c.executemany(f"INSERT INTO {table} ({', '.join(columns)}) VALUES ({','.join('?' * len(columns))})",
                          [tuple(r) for r in rows])
            print(f"  {table}: {len(rows)}")
        # New rows must get numbers after the copied ones.
        for table in ("book", "chapter", "section", "figure", "message", "struggle", "pace"):
            c.execute(f"SELECT setval(pg_get_serial_sequence('reading.{table}', 'id'), "
                      f"COALESCE((SELECT MAX(id) FROM {table}), 0) + 1, false)")
    for book in books:
        path = files.local_pdf(book["file"])
        if path.is_file():
            files.keep(book["id"], path)
            print(f"  stored the PDF of {book['title']}")
    print("Done.")


if __name__ == "__main__":
    main("--copy" in sys.argv)
