"""Add a PDF to the library, and prepare a section's text the first time it is needed."""
import json
import re
import shutil
import threading
import time
from pathlib import Path

import pymupdf

from .. import config, db
from . import cleaning, fast_extract, files, marker_extract, outline
from .spoken import sentences_for

MATH_FONTS = re.compile(r"cmmi|cmsy|cmex|msam|msbm|math|stix|euclid|symbol", re.I)
_section_locks: dict = {}
_locks_guard = threading.Lock()


def _sample_pages(doc, count=24):
    step = max(1, doc.page_count // count)
    return range(0, doc.page_count, step)


def choose_engine(doc):
    """Marker for scanned or maths-heavy books, the fast reader otherwise."""
    pages = list(_sample_pages(doc))
    empty = sum(len(doc[i].get_text().strip()) < 50 for i in pages)
    if empty > len(pages) * 0.4:
        return "marker"
    math = sum(any(MATH_FONTS.search(f[3]) and "symbolmt" not in f[3].lower() for f in doc[i].get_fonts())
               for i in pages)
    return "marker" if math > len(pages) * 0.25 and marker_extract.available() else "fast"


def _word_offsets(doc):
    """words[i] = words in the book before page i+1; plus the text of each page."""
    offsets, texts, total = [], [], 0
    for page in doc:
        text = page.get_text()
        offsets.append(total)
        texts.append(text)
        total += len(text.split()) or 350  # a scanned page: assume an average page
    return offsets, texts, total


def _key(text):
    return re.sub(r"[^a-z0-9]", "", text.lower())


def _entries(toc, offsets, texts, total):
    entries = []
    for level, title, page in toc:
        title = " ".join(title.split())
        page = min(max(page, 1), len(texts))
        words = texts[page - 1].split()
        # Where on the page does this heading appear?
        joined, positions = "", {}
        for n, word in enumerate(words):
            positions[len(joined)] = n
            joined += _key(word)
        at = joined.find(_key(title)) if _key(title) else -1
        within = positions.get(at, 0) if at >= 0 else 0
        offset = offsets[page - 1] + within
        if entries:
            offset = max(offset, entries[-1][3])
        entries.append((level, title, page, min(offset, total)))
    return entries


def add_book(path, title=None, engine=None, progress=print, source_name=None):
    path = Path(path)
    if not path.is_file():
        raise FileNotFoundError(f"No such file: {path}")
    db.init()
    engine = engine or config.PDF_ENGINE
    with pymupdf.open(path) as doc:
        if doc.needs_pass:
            raise ValueError("This PDF is password protected.")
        if engine == "auto":
            engine = choose_engine(doc)
        title = title or (doc.metadata or {}).get("title") or Path(source_name or path.name).stem.split(" -- ")[0].replace("_", ":")
        progress(f"Reading the outline of {doc.page_count} pages...")
        offsets, texts, total = _word_offsets(doc)
        total_pages = doc.page_count
        toc = [(l, t, p) for l, t, p, *_ in doc.get_toc()]

    if not toc:
        progress("No bookmarks: looking for headings instead...")
        if engine == "marker":
            blocks = marker_extract.extract(path, 1, total_pages, config.DATA_DIR / "images" / "scan")
            toc = [(b.get("level", 2), b["text"], b["page"]) for b in blocks if b["kind"] == "heading"]
            top = min((l for l, _, _ in toc), default=1)
            toc = [(l - top + 1, t, p) for l, t, p in toc]
        else:
            toc = fast_extract.detect_headings(path)
    if not toc:
        step = 6
        toc = [(1, "Whole book", 1)] + [(2, f"Pages {p} to {min(p + step - 1, total_pages)}", p)
                                        for p in range(1, total_pages + 1, step)]

    chapters = outline.build(_entries(toc, offsets, texts, total), total_pages, total, config.MAX_UNIT_WORDS)
    if not chapters:
        raise ValueError("Could not find any chapters in this PDF.")

    books_dir = config.DATA_DIR / "books"
    books_dir.mkdir(parents=True, exist_ok=True)
    stored = books_dir / f"{int(time.time())}.pdf"
    shutil.copyfile(path, stored)

    with db.connect() as c:
        order = c.execute("SELECT COALESCE(MAX(library_order), 0) + 1 FROM book").fetchone()[0]
        book_id = c.execute("INSERT INTO book (title, file, source, library_order, engine, created) "
                            "VALUES (?,?,?,?,?,?) RETURNING id",
                            (title, str(stored), source_name or path.name, order, engine, time.time())).fetchone()[0]
        sections = []
        for position, chapter in enumerate(chapters):
            chapter_id = c.execute("INSERT INTO chapter (book_id, position, title) VALUES (?,?,?) RETURNING id",
                                   (book_id, position, chapter.title)).fetchone()[0]
            for n, u in enumerate(chapter.units):
                name = f"{u.title} (part {u.part} of {u.parts})" if u.parts > 1 else u.title
                sections.append((chapter_id, n, name, u.start_page, u.start_heading, u.end_page, u.end_heading,
                                 u.part, u.parts))
        # All at once: one at a time is slow with an online database.
        c.executemany("INSERT INTO section (chapter_id, position, title, start_page, start_heading, "
                      "end_page, end_heading, part, parts) VALUES (?,?,?,?,?,?,?,?,?)", sections)
    try:
        files.keep(book_id, stored)
    except Exception:
        db.run("DELETE FROM book WHERE id = ?", book_id)  # half a book is no use
        raise
    return book_id


def _lock_for(section_id):
    with _locks_guard:
        return _section_locks.setdefault(section_id, threading.Lock())


def prepare_section(section_id):
    """Extract, clean and split a section into sentences (once; then it is read from the database)."""
    with _lock_for(section_id):
        row = db.one("SELECT s.*, c.book_id, b.file, b.engine FROM section s JOIN chapter c ON c.id = s.chapter_id "
                     "JOIN book b ON b.id = c.book_id WHERE s.id = ?", section_id)
        if row is None:
            raise KeyError(f"No section {section_id}")
        if row["blocks"] is not None:
            return

        image_dir = config.DATA_DIR / "images" / str(row["book_id"]) / str(section_id)
        engine = marker_extract if row["engine"] == "marker" else fast_extract
        blocks = engine.extract(files.pdf_path(row["book_id"]), row["start_page"], row["end_page"], image_dir)
        blocks = cleaning.cut_between(blocks, row["start_page"], row["start_heading"],
                                      row["end_page"], row["end_heading"])
        blocks = cleaning.remove_page_furniture(blocks)
        blocks = cleaning.remove_clutter(cleaning.mark_headings(blocks))
        blocks = fast_extract.attach_captions(cleaning.merge_broken_paragraphs(blocks))
        blocks = cleaning.take_part(blocks, row["part"], row["parts"])

        sentences = sentences_for(blocks)
        if not sentences:
            sentences = [(0, "This section has no readable text.")]
        figures = [b for b in blocks if b["kind"] == "figure"]
        slim = [{k: v for k, v in b.items() if k not in ("page_height", "size")}
                for b in blocks]

        with db.connect() as c:
            c.executemany("INSERT INTO sentence (section_id, idx, paragraph, text) VALUES (?,?,?,?) "
                          "ON CONFLICT (section_id, idx) DO UPDATE SET paragraph = excluded.paragraph, text = excluded.text",
                          [(section_id, i, paragraph, text) for i, (paragraph, text) in enumerate(sentences)])
            for f in figures:
                c.execute("INSERT INTO figure (section_id, label, image_path, caption) VALUES (?,?,?,?)",
                          (section_id, f.get("label") or "A figure", f["image"], f.get("caption", "")))
            c.execute("UPDATE section SET blocks = ? WHERE id = ?", (json.dumps(slim), section_id))
