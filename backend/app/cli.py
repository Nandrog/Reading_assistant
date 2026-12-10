"""Command-line study session.

    python -m app.cli "C:\\path\\to\\book.pdf"     add the book (first time) and study
    python -m app.cli                            study a book already in the library
    python -m app.cli --prepare                  convert a whole chapter ahead of time (e.g. overnight)
Add --silent to see the text without playing audio.
"""
import argparse
import sys
import threading
import time
from pathlib import Path

from . import db
from .books import importer
from .speech import audio
from .study import buffer
from .tutor import groq_client, tutor


def choose(title, items, label):
    print(f"\n{title}")
    for n, item in enumerate(items, 1):
        print(f"  {n:3}. {label(item)}")
    while True:
        answer = input("Number (or q to quit): ").strip().lower()
        if answer == "q":
            sys.exit(0)
        if answer.isdigit() and 1 <= int(answer) <= len(items):
            return items[int(answer) - 1]


def speak(sentences, silent):
    if silent:
        for s in sentences:
            print(s)
        return
    import sounddevice
    import soundfile
    ids = audio.register(sentences)
    while (status := audio.prepare_for_playback(ids, 1.0))["wait"] > 1:
        print(f"Preparing audio so it plays without pauses: about {status['wait']:.0f} s left "
              f"({status['ready']}/{status['total']})")
        time.sleep(min(10, status["wait"]))
    futures = [audio.request(i, s, audio.PLAYING) for i, s in zip(ids, sentences)]
    for text, future in zip(sentences, futures):
        path = future.result()
        print(text)
        samples, rate = soundfile.read(path, dtype="float32")
        sounddevice.play(samples, rate)
        sounddevice.wait()


def prepare_chapter(chapter_id):
    """Make the text and reading audio for every section of a chapter. Safe to stop and rerun."""
    sections = db.all_("SELECT * FROM section WHERE chapter_id = ? ORDER BY position", chapter_id)
    for n, section in enumerate(sections, 1):
        print(f"[{n}/{len(sections)}] {section['title']}: text...", flush=True)
        importer.prepare_section(section["id"])
        sentences = buffer.sentences_of(section["id"])
        print(f"        audio for {len(sentences)} sentences...", flush=True)
        for clip_id, text in zip(audio.register(sentences), sentences):
            audio.request(clip_id, text, audio.CURRENT).result()
    print("Done. Explanations are written while you listen.")


def main():
    parser = argparse.ArgumentParser(description="Textbook reading assistant")
    parser.add_argument("pdf", nargs="?")
    parser.add_argument("--prepare", action="store_true", help="prepare a whole chapter ahead of time")
    parser.add_argument("--silent", action="store_true", help="print instead of playing audio")
    args = parser.parse_args()
    for stream in (sys.stdout, sys.stderr):
        stream.reconfigure(encoding="utf-8", errors="replace")
    db.init()

    if args.pdf:
        name = Path(args.pdf).name
        found = db.one("SELECT id, title FROM book WHERE source = ?", name)
        book_id = found["id"] if found else importer.add_book(args.pdf)
        book = db.one("SELECT * FROM book WHERE id = ?", book_id)
    else:
        books = db.all_("SELECT * FROM book ORDER BY library_order")
        if not books:
            sys.exit('The library is empty. Run: python -m app.cli "path\\to\\book.pdf"')
        book = choose("Your library", books, lambda b: b["title"])

    chapter = choose(book["title"], db.all_("SELECT * FROM chapter WHERE book_id = ? ORDER BY position", book["id"]),
                     lambda c: c["title"])
    if args.prepare:
        return prepare_chapter(chapter["id"])
    section = choose(chapter["title"], db.all_("SELECT * FROM section WHERE chapter_id = ? ORDER BY position",
                                               chapter["id"]), lambda s: s["title"])

    print("\nPreparing the section...")
    importer.prepare_section(section["id"])
    depth = db.get_settings()["depth"]
    result: dict = {}

    def write_explanation():  # happens while you listen to the reading
        try:
            result["explanation"] = tutor.explain(section["id"], depth, background=True)
            audio.prefetch(result["explanation"]["sentences"], audio.LATER)
        except Exception as error:
            result["error"] = error

    writer = threading.Thread(target=write_explanation, daemon=True)
    explaining = book["mode"] == "full"  # the other modes never use the AI on their own
    if explaining:
        writer.start()
    try:
        print("\n=== READING (Ctrl+C skips to the explanation) ===")
        try:
            speak(buffer.sentences_of(section["id"]), args.silent)
        except KeyboardInterrupt:
            if not args.silent:
                import sounddevice
                sounddevice.stop()
        if not explaining:
            return
        print("\n=== EXPLANATION ===")
        if writer.is_alive():
            print("Still writing it...")
        writer.join()
        if "error" in result:
            raise result["error"]
        speak(result["explanation"]["sentences"], args.silent)
    except KeyboardInterrupt:
        print("\nStopped.")
    except (groq_client.GroqError, RuntimeError) as error:
        sys.exit(f"\n{error}")


if __name__ == "__main__":
    main()
