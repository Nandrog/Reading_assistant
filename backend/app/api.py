"""The web server (FastAPI). All the logic lives here; the Next.js app only shows it."""
import json
import shutil
import tempfile
from contextlib import asynccontextmanager
from datetime import date
from pathlib import Path
from typing import Literal
import httpx

from fastapi import FastAPI, File, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse, JSONResponse
from pydantic import BaseModel, Field

from . import config, db
from .books import files, importer, layout
from .books.spoken import clean_prose
from .speech import audio
from .study import buffer, estimate, progress
from .tutor import groq_client, tutor


@asynccontextmanager
async def lifespan(_app):
    db.init()
    yield


app = FastAPI(title="Textbook Reading Assistant", lifespan=lifespan)


@app.middleware("http")
async def supabase_user_context(request: Request, call_next):
    token = request.headers.get("authorization", "")
    context_token = None
    if token.startswith("Bearer ") and config.SUPABASE_URL and config.SUPABASE_ANON_KEY:
        try:
            response = httpx.get(
                f"{config.SUPABASE_URL.rstrip('/')}/auth/v1/user",
                headers={
                    "Authorization": token,
                    "apikey": config.SUPABASE_ANON_KEY,
                },
                timeout=10,
            )
            if response.status_code == 200:
                user_id = response.json().get("id")
                context_token = db.set_user_id(user_id)
        except httpx.HTTPError:
            pass
    try:
        return await call_next(request)
    finally:
        if context_token is not None:
            db.reset_user_id(context_token)


@app.get("/api/health")
def health():
    return {"ok": True}


@app.exception_handler(groq_client.RateLimited)
def _rate_limited(_request: Request, error: groq_client.RateLimited):
    return JSONResponse({"detail": str(error)}, 429, {"retry-after": str(int(error.seconds))})


@app.exception_handler(RuntimeError)
def _runtime_error(_request: Request, error: RuntimeError):
    return JSONResponse({"detail": str(error)}, 503)


@app.exception_handler(KeyError)
def _missing(_request: Request, error: KeyError):
    return JSONResponse({"detail": str(error).strip("'")}, 404)


@app.exception_handler(ValueError)
def _bad(_request: Request, error: ValueError):
    return JSONResponse({"detail": str(error)}, 400)


def clips(sentences):
    """Sentences with the address of each one's audio."""
    return [{"text": t, "audio": f"/api/audio/{i}"} for t, i in zip(sentences, audio.register(sentences))]


# ---------- library ----------

@app.get("/api/library")
def library():
    books = db.all_("SELECT id, title, engine, library_order, mode FROM book ORDER BY library_order")
    for book in books:
        book["chapters"] = db.all_("SELECT c.id, c.title, EXISTS(SELECT 1 FROM chapter_summary s WHERE "
                                   "s.chapter_id = c.id) AS has_summary FROM chapter c WHERE c.book_id = ? "
                                   "ORDER BY c.position", book["id"])
        sections = db.all_("SELECT s.id, s.title, s.chapter_id FROM section s JOIN chapter c ON c.id = s.chapter_id "
                           "WHERE c.book_id = ? ORDER BY c.position, s.position", book["id"])
        for chapter in book["chapters"]:
            chapter["sections"] = [s for s in sections if s["chapter_id"] == chapter["id"]]
        book["progress"] = progress.get(book["id"])
        book["goal"] = db.one("SELECT chapters, started, first_chapter FROM goal WHERE book_id = ?", book["id"])
    return {"books": books, "settings": db.get_settings()}


@app.post("/api/books")
def upload_book(file: UploadFile = File(...)):
    name = Path(file.filename or "book.pdf").name
    if not name.lower().endswith(".pdf"):
        raise ValueError("Please choose a PDF file.")
    with tempfile.TemporaryDirectory() as folder:
        path = Path(folder) / "upload.pdf"
        with path.open("wb") as out:
            shutil.copyfileobj(file.file, out)
        return {"id": importer.add_book(path, source_name=name)}


class PathBody(BaseModel):
    path: str


@app.post("/api/books/from-path")
def book_from_path(body: PathBody):
    path = Path(body.path.strip().strip('"'))
    if path.suffix.lower() != ".pdf" or not path.is_file():
        raise ValueError("That is not a PDF file on the server computer.")
    return {"id": importer.add_book(path)}


@app.delete("/api/books/{book_id}")
def delete_book(book_id: int):
    row = db.one("SELECT file FROM book WHERE id = ?", book_id)
    if not row:
        raise KeyError("No such book")
    with estimate.LOCK:  # a count for "time left" may have the file open
        db.run("DELETE FROM book WHERE id = ?", book_id)
        files.local_pdf(row["file"]).unlink(missing_ok=True)  # our own copy, never your original
    shutil.rmtree(config.DATA_DIR / "images" / str(book_id), ignore_errors=True)
    return {"ok": True}


class OrderBody(BaseModel):
    ids: list[int]


@app.put("/api/library/order")
def reorder(body: OrderBody):
    with db.connect() as c:
        c.executemany("UPDATE book SET library_order = ? WHERE id = ?", [(n, i) for n, i in enumerate(body.ids)])
    return {"ok": True}


class ModeBody(BaseModel):
    mode: Literal["read", "ask", "full"]


@app.put("/api/books/{book_id}/mode")
def set_mode(book_id: int, body: ModeBody):
    if not db.one("SELECT 1 FROM book WHERE id = ?", book_id):
        raise KeyError("No such book")
    db.run("UPDATE book SET mode = ? WHERE id = ?", body.mode, book_id)
    return {"ok": True}


class GoalBody(BaseModel):
    chapters: float | None = Field(None, gt=0, le=20)  # chapters a day; empty = no goal
    started: date | None = None  # the day it begins, by the device's calendar
    first_chapter: int = Field(0, ge=0)


@app.put("/api/books/{book_id}/goal")
def set_goal(book_id: int, body: GoalBody):
    if not db.one("SELECT 1 FROM book WHERE id = ?", book_id):
        raise KeyError("No such book")
    if body.chapters is None:
        db.run("DELETE FROM goal WHERE book_id = ?", book_id)
    elif body.started is None:
        raise ValueError("A goal needs a start date.")
    else:
        db.run("INSERT INTO goal (book_id, chapters, started, first_chapter) VALUES (?,?,?,?) "
               "ON CONFLICT (book_id) DO UPDATE SET chapters = excluded.chapters, started = excluded.started, "
               "first_chapter = excluded.first_chapter",
               book_id, body.chapters, body.started.isoformat(), body.first_chapter)
    return {"ok": True}


# ---------- the "Needs explaining" list ----------

@app.get("/api/books/{book_id}/needs")
def needs(book_id: int):
    return {"items": db.all_(
        "SELECT t.id, t.detail, t.section_id, s.title AS section FROM struggle t JOIN section s ON s.id = t.section_id "
        "WHERE t.book_id = ? AND t.pending = 1 ORDER BY t.id", book_id)}


@app.post("/api/needs/{item_id}/explain")
def explain_need(item_id: int):
    answer = tutor.explain_passage(item_id)
    return {"text": answer, "sentences": clips(tutor.speakable_sentences(answer))}


@app.delete("/api/needs/{item_id}")
def dismiss_need(item_id: int):
    db.run("UPDATE struggle SET pending = 0 WHERE id = ?", item_id)  # still counts as a weak point
    return {"ok": True}


# ---------- sections and audio ----------

@app.get("/api/sections/{section_id}")
def section(section_id: int):
    importer.prepare_section(section_id)
    info = tutor.section_info(section_id)
    rows = db.all_("SELECT paragraph, text FROM sentence WHERE section_id = ? ORDER BY idx", section_id)
    # A picture is announced by its caption; what it shows is fetched separately, when wanted.
    blocks = json.loads(db.one("SELECT blocks FROM section WHERE id = ?", section_id)["blocks"])
    pictures = {n: clean_prose(b.get("caption") or "A figure appears here.")
                for n, b in enumerate(blocks) if b["kind"] == "figure"}
    texts = [pictures.get(r["paragraph"], r["text"]) for r in rows]
    sentences = [{**clip, "paragraph": r["paragraph"],
                  **({"picture": r["paragraph"]} if r["paragraph"] in pictures else {})}
                 for clip, r in zip(clips(texts), rows)]
    figures = [{"label": f["label"], "caption": f["caption"], "url": f"/api/figures/{f['id']}"}
               for f in db.all_("SELECT * FROM figure WHERE section_id = ? ORDER BY id", section_id)]
    return {**info, "sentences": sentences, "figures": figures}


@app.post("/api/sections/{section_id}/pictures/{paragraph}")
def picture(section_id: int, paragraph: int):
    sentences = tutor.picture_sentences(section_id, paragraph)
    audio.prefetch(sentences, audio.CURRENT)
    return {"sentences": clips(sentences)}


@app.get("/api/sections/{section_id}/layout")
def section_layout(section_id: int):
    """The pages of a section and where each sentence is on them."""
    importer.prepare_section(section_id)
    row = db.one("SELECT s.blocks, c.book_id FROM section s JOIN chapter c ON c.id = s.chapter_id "
                 "WHERE s.id = ?", section_id)
    sentences = [(r["paragraph"], r["text"]) for r in
                 db.all_("SELECT paragraph, text FROM sentence WHERE section_id = ? ORDER BY idx", section_id)]
    result = layout.section_layout(files.pdf_path(row["book_id"]), sentences, json.loads(row["blocks"]))
    for page in result["pages"]:
        page["url"] = f"/api/books/{row['book_id']}/pages/{page['number']}"
    return result


@app.get("/api/books/{book_id}/pages/{number}")
def book_page(book_id: int, number: int):
    return FileResponse(layout.page_image(book_id, files.pdf_path(book_id), number), media_type="image/png",
                        headers={"Cache-Control": "public, max-age=31536000, immutable"})


@app.get("/api/figures/{figure_id}")
def figure_image(figure_id: int):
    row = db.one("SELECT * FROM figure WHERE id = ?", figure_id)
    path = row and files.figure_path(row)
    if not path:
        raise KeyError("No such figure")
    return FileResponse(path)


class DepthBody(BaseModel):
    depth: str = "deep"


@app.post("/api/sections/{section_id}/explanation")
def explanation(section_id: int, body: DepthBody):
    result = tutor.explain(section_id, body.depth)
    audio.prefetch(result["sentences"], audio.SOON)
    return {"sentences": clips(result["sentences"])}


class BufferBody(BaseModel):
    depth: str = "deep"
    explain: bool = True  # False in the reading modes: prepare audio only, never call the AI


@app.post("/api/sections/{section_id}/buffer")
def start_buffer(section_id: int, body: BufferBody):
    tutor.section_info(section_id)
    buffer.start(section_id, body.depth, body.explain)
    return {"ok": True}


class PrepareBody(BaseModel):
    ids: list[str]
    speed: float = 1.0


@app.post("/api/audio/prepare")
def prepare_audio(body: PrepareBody):
    return audio.prepare_for_playback(body.ids[:3000], min(2.0, max(0.5, body.speed)))


@app.get("/api/audio/{clip_id}")
def audio_file(clip_id: str):
    return FileResponse(audio.get(clip_id), media_type="audio/mpeg",
                        headers={"Cache-Control": "public, max-age=31536000, immutable"})


# ---------- questions and conversations ----------

class AskBody(BaseModel):
    section_id: int
    sentence: int = 0
    phase: str = "reading"
    depth: str = "deep"
    mode: str = "full"
    question: str


@app.post("/api/ask")
def ask(body: AskBody):
    question = body.question.strip()[:1500]
    if not question:
        raise ValueError("The question is empty.")
    answer = tutor.answer_interruption(body.section_id, body.sentence, question, body.phase, body.depth, body.mode)
    return {"text": answer, "sentences": clips(tutor.speakable_sentences(answer))}


class StruggleBody(BaseModel):
    section_id: int
    sentence: int = 0
    phase: str = "reading"
    depth: str = "deep"
    mode: str = "full"


@app.post("/api/struggle")
def struggle(body: StruggleBody):
    """The "I didn't get that" button."""
    importer.prepare_section(body.section_id)
    info = tutor.section_info(body.section_id)
    if body.phase == "explaining":
        sentences = (tutor.cached_explanation(body.section_id, body.depth) or {"sentences": []})["sentences"]
        detail = " ".join(sentences[max(0, body.sentence - 1):body.sentence + 1])
    else:
        rows = db.all_("SELECT text FROM sentence WHERE section_id = ? AND paragraph = "
                       "(SELECT paragraph FROM sentence WHERE section_id = ? AND idx = ?) ORDER BY idx",
                       body.section_id, body.section_id, body.sentence)
        detail = " ".join(r["text"] for r in rows)
    db.add_struggle(info["book_id"], info["chapter_id"], body.section_id, "not_understood", detail,
                    pending=body.mode != "full")
    return {"ok": True}


class TalkBody(BaseModel):
    kind: str
    book_id: int
    chapter_id: int | None = None
    section_id: int | None = None
    message: str | None = None


@app.post("/api/conversation")
def conversation(body: TalkBody):
    if body.kind not in ("section", "chapter", "book"):
        raise ValueError("Unknown conversation type")
    if not db.one("SELECT 1 FROM book WHERE id = ?", body.book_id):
        raise KeyError("No such book")
    chapter_id = body.chapter_id if body.kind != "book" else None
    section_id = body.section_id if body.kind == "section" else None
    answer = tutor.converse(body.kind, body.book_id, chapter_id, section_id,
                            (body.message or "").strip()[:3000] or None)
    return {"text": answer, "sentences": clips(tutor.speakable_sentences(answer))}


@app.post("/api/chapters/{chapter_id}/summary")
def make_summary(chapter_id: int, refresh: bool = False):
    result = tutor.chapter_summary(chapter_id, refresh)
    return {"text": result["text"], "sentences": clips(result["sentences"])}


@app.post("/api/transcribe")
def transcribe(file: UploadFile = File(...)):
    data = file.file.read(20_000_000)
    if not data:
        raise ValueError("The recording is empty.")
    return {"text": groq_client.transcribe(data, Path(file.filename or "question.webm").name)}


# ---------- time left ----------

@app.get("/api/books/{book_id}/estimate")
def book_estimate(book_id: int):
    return estimate.for_book(book_id)


class PaceBody(BaseModel):
    kind: str
    seconds: float
    covered: float = 0.0


@app.post("/api/pace")
def pace(body: PaceBody):
    estimate.record(body.kind, body.seconds, body.covered)
    return {"ok": True}


# ---------- progress and settings ----------

class ProgressBody(BaseModel):
    chapter_id: int
    section_id: int
    sentence: int
    phase: str
    updated: float


@app.get("/api/progress/{book_id}")
def get_progress(book_id: int):
    return {"progress": progress.get(book_id)}


@app.put("/api/progress/{book_id}")
def put_progress(book_id: int, body: ProgressBody):
    stored = progress.save(book_id, body.chapter_id, body.section_id, body.sentence, body.phase, body.updated)
    db.set_settings({"current_book": book_id})
    return {"progress": stored}


class SettingsBody(BaseModel):
    reading_speed: float | None = None
    explaining_speed: float | None = None
    depth: str | None = None
    voice_gender: Literal["male", "female"] | None = None


@app.put("/api/settings")
def put_settings(body: SettingsBody):
    changes = body.model_dump(exclude_none=True)
    for key in ("reading_speed", "explaining_speed"):
        if key in changes:
            changes[key] = min(2.0, max(0.5, changes[key]))
    if changes.get("depth") not in (None, "quick", "normal", "deep"):
        raise HTTPException(400, "Depth must be quick, normal or deep.")
    db.set_settings(changes)
    if "voice_gender" in changes:
        audio.set_voice_gender(changes["voice_gender"])
    return db.get_settings()
