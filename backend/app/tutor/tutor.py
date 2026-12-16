"""Build each AI request. A whole chapter is never sent: only the current section,
short summaries of earlier work and a few recent messages."""
import json
import re
import threading
import time

from .. import db
from ..books.files import figure_path
from ..books.importer import prepare_section
from ..books.sentences import split_sentences
from ..books.spoken import clean_prose
from . import groq_client, prompts

MATERIAL_CHARS = 10_000   # about 2,500 tokens per request
_locks: dict = {}
_guard = threading.Lock()


def _lock(key):
    with _guard:
        return _locks.setdefault(key, threading.Lock())


def _clip(text, limit):
    return text if len(text) <= limit else text[:limit].rsplit(" ", 1)[0] + " ..."


def to_speech(text):
    """Remove any formatting the AI added anyway."""
    text = re.sub(r"```\w*", "", text)
    text = re.sub(r"^\s{0,3}(#{1,6}|[-*•]|\d+\.(?=\s\*\*))\s*", "", text, flags=re.M)
    return re.sub(r"\*\*|__|`|\*", "", text).strip()


def _split_marker(text, marker):
    """Separate a final 'MARKER: ...' line from the words to be spoken."""
    match = re.search(rf"^\W*{marker}:\s*(.+)\Z", text, flags=re.M | re.S)
    if not match:
        return text.strip(), ""
    return text[:match.start()].strip(), to_speech(match.group(1))


def speakable_sentences(text):
    return [s for paragraph in text.split("\n") for s in split_sentences(paragraph)]


def section_info(section_id):
    row = db.one("SELECT s.id, s.title, s.position, s.chapter_id, c.title AS chapter, c.position AS chapter_position, "
                 "c.book_id, b.title AS book FROM section s JOIN chapter c ON c.id = s.chapter_id "
                 "JOIN book b ON b.id = c.book_id WHERE s.id = ?", section_id)
    if row is None:
        raise KeyError(f"No section {section_id}")
    return row


def earlier_context(info, limit=1800):
    """Short summaries of what came before, plus the other books in the library."""
    parts = []
    for row in db.all_("SELECT c.title, s.text FROM chapter_summary s JOIN chapter c ON c.id = s.chapter_id "
                       "WHERE c.book_id = ? AND c.position < ? ORDER BY c.position DESC LIMIT 3",
                       info["book_id"], info["chapter_position"]):
        parts.append(f"Earlier chapter {row['title']}: {_clip(row['text'], 300)}")
    for row in db.all_("SELECT title, summary FROM section WHERE chapter_id = ? AND position < ? "
                       "AND summary IS NOT NULL ORDER BY position DESC LIMIT 4", info["chapter_id"], info["position"]):
        parts.append(f"Earlier section {row['title']}: {_clip(row['summary'], 250)}")
    others = [r["title"] for r in db.all_("SELECT title FROM book WHERE id != ? ORDER BY library_order",
                                          info["book_id"])]
    if others:
        parts.append("Other books in the library: " + "; ".join(others[:8]))
    return _clip("\n".join(parts), limit)


def weak_points(book_id, chapter_id=None, section_id=None, limit=900):
    column, value = ("section_id", section_id) if section_id else \
        (("chapter_id", chapter_id) if chapter_id else ("book_id", book_id))
    rows = db.all_(f"SELECT kind, detail FROM struggle WHERE {column} = ? ORDER BY created DESC LIMIT 8", value)
    names = {"question": "Asked", "not_understood": "Did not understand", "wrong_answer": "Misunderstood"}
    return _clip("\n".join(f"- {names.get(r['kind'], r['kind'])}: {_clip(r['detail'], 180)}" for r in rows), limit)


def _describe(figure, background):
    """Ask the AI what a picture shows, once. The answer is kept in the database."""
    with _lock(("figure", figure["id"])):  # the explanation writer may want the same picture
        saved = db.one("SELECT description FROM figure WHERE id = ?", figure["id"])
        if saved and saved["description"]:
            return saved["description"]
        picture = figure_path(figure)
        if not picture:
            return None
        try:
            text = groq_client.describe_image(picture.read_bytes(),
                                              f"{prompts.DESCRIBE_FIGURE}\nCaption: {figure['caption']}", background)
        except groq_client.RateLimited:
            raise
        except groq_client.GroqError as error:  # carry on even if one picture fails
            print(f"Could not describe {figure['label']}: {error}")
            return None
        db.run("UPDATE figure SET description = ? WHERE id = ?", text, figure["id"])
        return text


def _figure_descriptions(section_id, background):
    figures = db.all_("SELECT * FROM figure WHERE section_id = ? ORDER BY id", section_id)
    for figure in figures:
        figure["description"] = figure["description"] or _describe(figure, background)
    return figures


def picture_sentences(section_id, paragraph):
    """What a picture shows, as sentences to read aloud."""
    prepare_section(section_id)
    blocks = json.loads(db.one("SELECT blocks FROM section WHERE id = ?", section_id)["blocks"])
    if not (0 <= paragraph < len(blocks) and blocks[paragraph]["kind"] == "figure"):
        raise KeyError("There is no picture there.")
    figure = db.one("SELECT * FROM figure WHERE section_id = ? AND image_path = ?",
                    section_id, blocks[paragraph].get("image"))
    description = figure and _describe(figure, False)
    if not description:
        raise RuntimeError("The picture could not be described.")
    spoken = speakable_sentences(clean_prose(to_speech(description)))
    return ["In this picture:", *spoken, "That is the end of the picture."]


def section_material(blocks, figures):
    """The section as the AI sees it, with skipped code, tables and pictures included."""
    described = {f["image_path"]: f for f in figures}
    out = []
    for b in blocks:
        if b["kind"] == "code":
            out.append(f"[{b.get('label') or 'Code listing'}]\n{b['text']}")
        elif b["kind"] == "table":
            out.append(f"[{b.get('label') or 'Table'}] {b.get('caption', '')}\n{b['text']}")
        elif b["kind"] == "figure":
            figure = described.get(b.get("image")) or {}
            about = figure.get("description") or "(the picture could not be described)"
            out.append(f"[{b.get('label') or 'Figure'}] {b.get('caption', '')}\nThe picture shows: {about}")
        else:
            out.append(b["text"])
    return out


def chunks(pieces, limit=MATERIAL_CHARS):
    out, current = [], ""
    for piece in pieces:
        while len(piece) > limit:
            out, current = out + ([current] if current else []), ""
            out.append(piece[:limit])
            piece = piece[limit:]
        if current and len(current) + len(piece) + 2 > limit:
            out.append(current)
            current = piece
        else:
            current = f"{current}\n\n{piece}" if current else piece
    return out + ([current] if current else [])


def cached_explanation(section_id, depth):
    row = db.one("SELECT text, sentences FROM explanation WHERE section_id = ? AND depth = ?", section_id, depth)
    return {"text": row["text"], "sentences": json.loads(row["sentences"])} if row else None


def explain(section_id, depth="deep", background=False):
    depth = depth if depth in prompts.DEPTH else "deep"
    cached = cached_explanation(section_id, depth)
    if cached:
        return cached
    with _lock((section_id, depth)):  # if it is already being written, wait for that one
        cached = cached_explanation(section_id, depth)
        if cached:
            return cached
        prepare_section(section_id)
        info = section_info(section_id)
        blocks = json.loads(db.one("SELECT blocks FROM section WHERE id = ?", section_id)["blocks"])
        figures = _figure_descriptions(section_id, background)
        parts = chunks(section_material(blocks, figures))
        weak = weak_points(info["book_id"], section_id=section_id)

        texts, summaries = [], []
        for n, part in enumerate(parts, 1):
            note = prompts.DEPTH[depth]
            if len(parts) > 1:
                note += (f" This is part {n} of {len(parts)} of the section: give the big picture only in part 1 "
                         "and the recap only in the last part.")
            user = (f"Book: {info['book']}\nChapter: {info['chapter']}\nSection: {info['title']}\n\n"
                    f"{earlier_context(info)}\n\nStudent's weak points:\n{weak or 'none recorded'}\n\n"
                    f"{note}\n\nSECTION TEXT:\n{part}")
            answer = groq_client.chat([{"role": "system", "content": prompts.EXPLAIN},
                                       {"role": "user", "content": user}],
                                      prompts.DEPTH_TOKENS[depth], background)
            body, summary = _split_marker(answer, "SUMMARY")
            texts.append(to_speech(body))
            summaries.append(summary)

        text = "\n".join(texts)
        sentences = speakable_sentences(text)
        db.run("INSERT INTO explanation (section_id, depth, text, sentences, created) VALUES (?,?,?,?,?) "
               "ON CONFLICT (section_id, depth) DO UPDATE SET text = excluded.text, sentences = excluded.sentences, "
               "created = excluded.created",
               section_id, depth, text, json.dumps(sentences), time.time())
        db.run("UPDATE section SET summary = ? WHERE id = ?", _clip(" ".join(summaries), 500), section_id)
        return {"text": text, "sentences": sentences}


def history(type_, book_id, chapter_id, section_id, limit=6):
    rows = db.all_("SELECT role, text FROM message WHERE type = ? AND book_id = ? AND chapter_id IS NOT DISTINCT FROM ? "
                   "AND section_id IS NOT DISTINCT FROM ? ORDER BY id DESC LIMIT ?", type_, book_id, chapter_id, section_id, limit)
    return [{"role": r["role"], "content": _clip(r["text"], 1200)} for r in reversed(rows)]


def answer_interruption(section_id, sentence, question, phase="reading", depth="deep", mode="full"):
    prepare_section(section_id)
    info = section_info(section_id)
    if phase == "explaining":
        explanation = cached_explanation(section_id, depth) or {"sentences": []}
        heard = explanation["sentences"][:sentence + 1]
    else:
        heard = [r["text"] for r in db.all_("SELECT text FROM sentence WHERE section_id = ? AND idx <= ? ORDER BY idx",
                                            section_id, sentence)]
    stopped_at = heard[-1] if heard else ""
    context = (f"Section: {info['title']}\n{earlier_context(info, 900)}\n\n"
               f"What the student has heard so far:\n{' '.join(heard)[-4000:]}\n\n"
               f"They stopped at this sentence: {stopped_at}\n\nTheir question: {question}")
    system = prompts.INTERRUPTION if mode == "full" else prompts.INTERRUPTION + prompts.NO_EXPLANATION_FOLLOWS
    answer = to_speech(groq_client.chat([{"role": "system", "content": system},
                                         {"role": "user", "content": context}], 900, effort="low"))
    key = (info["book_id"], info["chapter_id"], section_id)
    db.add_message("interruption", *key, "user", question)
    db.add_message("interruption", *key, "assistant", answer)
    db.add_struggle(*key, "question", f"{question} (at: {_clip(stopped_at, 200)})")
    return answer


def explain_passage(item_id):
    """Explain one paragraph from the "Needs explaining" list, then take it off the list."""
    item = db.one("SELECT * FROM struggle WHERE id = ?", item_id)
    if item is None:
        raise KeyError("That item is no longer on the list.")
    info = section_info(item["section_id"])
    context = (f"Book: {info['book']}\nSection: {info['title']}\n{earlier_context(info, 900)}\n\n"
               f"The passage the student did not understand:\n{item['detail']}")
    answer = to_speech(groq_client.chat([{"role": "system", "content": prompts.PASSAGE},
                                         {"role": "user", "content": context}], 1600))
    db.run("UPDATE struggle SET pending = 0 WHERE id = ?", item_id)
    return answer


def _talk_context(kind, book_id, chapter_id, section_id):
    if kind == "section":
        prepare_section(section_id)
        info = section_info(section_id)
        row = db.one("SELECT blocks, summary FROM section WHERE id = ?", section_id)
        text = "\n".join(section_material(json.loads(row["blocks"]), []))
        return (f"Section: {info['title']}\nSummary: {row['summary'] or ''}\n\nSection text:\n{_clip(text, 5000)}"
                f"\n\nWeak points:\n{weak_points(book_id, section_id=section_id) or 'none recorded'}")
    if kind == "chapter":
        chapter = db.one("SELECT * FROM chapter WHERE id = ?", chapter_id)
        sections = db.all_("SELECT title, summary FROM section WHERE chapter_id = ? ORDER BY position", chapter_id)
        each = max(80, 5000 // max(1, len(sections)))
        lines = "\n".join(f"- {s['title']}: {_clip(s['summary'] or '', each)}" for s in sections)
        first = db.one("SELECT id FROM section WHERE chapter_id = ? ORDER BY position DESC LIMIT 1", chapter_id)
        return (f"Chapter: {chapter['title']}\nSections:\n{_clip(lines, 6000)}\n\n"
                f"{earlier_context(section_info(first['id']), 1200)}\n\n"
                f"Weak points:\n{weak_points(book_id, chapter_id=chapter_id) or 'none recorded'}")
    book = db.one("SELECT title FROM book WHERE id = ?", book_id)
    chapters = db.all_("SELECT c.title, s.text FROM chapter c LEFT JOIN chapter_summary s ON s.chapter_id = c.id "
                       "WHERE c.book_id = ? ORDER BY c.position", book_id)
    each = max(60, 5500 // max(1, len(chapters)))
    lines = "\n".join(f"- {c['title']}: {_clip(c['text'] or '', each)}" for c in chapters)
    return (f"Book: {book['title']}\nChapters:\n{_clip(lines, 6500)}\n\n"
            f"Weak points:\n{weak_points(book_id) or 'none recorded'}")


def converse(kind, book_id, chapter_id=None, section_id=None, message=None):
    """One turn of a section, chapter or book conversation. message=None opens it."""
    system = {"section": prompts.SECTION_TALK, "chapter": prompts.CHAPTER_TALK, "book": prompts.BOOK_TALK}[kind]
    context = _talk_context(kind, book_id, chapter_id, section_id)
    past = history(kind, book_id, chapter_id, section_id) if message else []
    messages = [{"role": "system", "content": f"{system}\n\n{context}"}, *past,
                {"role": "user", "content": message or "Please start the conversation."}]
    answer = groq_client.chat(messages, 1400)
    body, struggle = _split_marker(answer, "STRUGGLE")
    body = to_speech(body)
    if message:
        db.add_message(kind, book_id, chapter_id, section_id, "user", message)
        if struggle:
            db.add_struggle(book_id, chapter_id, section_id, "wrong_answer", struggle)
    db.add_message(kind, book_id, chapter_id, section_id, "assistant", body)
    return body


def chapter_summary(chapter_id, refresh=False):
    row = db.one("SELECT text, sentences FROM chapter_summary WHERE chapter_id = ?", chapter_id)
    if row and not refresh:
        return {"text": row["text"], "sentences": json.loads(row["sentences"])}
    chapter = db.one("SELECT book_id FROM chapter WHERE id = ?", chapter_id)
    if chapter is None:
        raise KeyError(f"No chapter {chapter_id}")
    context = _talk_context("chapter", chapter["book_id"], chapter_id, None)
    talk = history("chapter", chapter["book_id"], chapter_id, None)
    said = "\n".join(f"{m['role']}: {_clip(m['content'], 400)}" for m in talk)
    text = to_speech(groq_client.chat([{"role": "system", "content": prompts.CHAPTER_SUMMARY},
                                       {"role": "user", "content": f"{context}\n\nConversation:\n{said}"}], 1600))
    sentences = speakable_sentences(text)
    db.run("INSERT INTO chapter_summary (chapter_id, text, sentences, created) VALUES (?,?,?,?) "
           "ON CONFLICT (chapter_id) DO UPDATE SET text = excluded.text, sentences = excluded.sentences, "
           "created = excluded.created",
           chapter_id, text, json.dumps(sentences), time.time())
    return {"text": text, "sentences": sentences}
