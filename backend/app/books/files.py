"""Where each PDF and picture is on this computer, rebuilding them if the disk was wiped.

A free web server loses its files whenever it restarts. With PostgreSQL the PDF is kept in
the database too, and everything else (page pictures, figures, audio) can be made from it.
"""
import json
import threading
from pathlib import Path

import pymupdf

from .. import config, db

PIECE = 4 * 1024 * 1024  # a PDF is stored in pieces of this many bytes
_lock = threading.Lock()


def _name(stored):
    return Path(stored.replace("\\", "/")).name  # saved on Windows, perhaps read on Linux


def local_pdf(stored):
    return config.DATA_DIR / "books" / _name(stored)


def keep(book_id, path):
    """Put a copy of the PDF in the database (only needed with PostgreSQL)."""
    if not db.postgres_url():
        return
    with open(path, "rb") as file, db.connect() as c:
        for part, data in enumerate(iter(lambda: file.read(PIECE), b"")):
            c.execute("INSERT INTO book_file (book_id, part, data) VALUES (?,?,?)", (book_id, part, data))


def pdf_path(book_id):
    """The book's PDF on this computer, fetched back from the database if it has gone."""
    row = db.one("SELECT file FROM book WHERE id = ?", book_id)
    if not row:
        raise KeyError("No such book")
    path = local_pdf(row["file"])
    with _lock:
        if path.is_file():
            return path
        parts = db.all_("SELECT part FROM book_file WHERE book_id = ? ORDER BY part", book_id)
        if not parts:
            raise RuntimeError("This book's PDF is no longer on the server. Remove the book and add it again.")
        path.parent.mkdir(parents=True, exist_ok=True)
        temporary = path.with_suffix(".tmp")
        with temporary.open("wb") as out:
            for p in parts:  # one at a time, to spare a small server's memory
                out.write(bytes(db.one("SELECT data FROM book_file WHERE book_id = ? AND part = ?",
                                       book_id, p["part"])["data"]))
        temporary.replace(path)
    return path


def figure_path(figure):
    """A figure's picture file, cut out of the PDF again if it has gone. None if it cannot be."""
    stored = Path(figure["image_path"])
    if stored.is_file():
        return stored
    again = config.DATA_DIR / "images" / "restored" / f"{figure['id']}.png"
    if again.is_file():
        return again
    row = db.one("SELECT s.blocks, c.book_id FROM section s JOIN chapter c ON c.id = s.chapter_id WHERE s.id = ?",
                 figure["section_id"])
    block = next((b for b in json.loads(row["blocks"]) if b.get("image") == figure["image_path"]), None)
    if not block or block.get("x0") is None:
        return None
    again.parent.mkdir(parents=True, exist_ok=True)
    with pymupdf.open(pdf_path(row["book_id"])) as doc:
        clip = pymupdf.Rect(block["x0"], block["y0"], block["x1"], block["y1"])
        doc[block["page"] - 1].get_pixmap(clip=clip, matrix=pymupdf.Matrix(2, 2)).save(again)
    return again
