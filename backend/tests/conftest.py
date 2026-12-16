"""Shared test setup: a temporary data folder, a fake voice and a fake AI,
so the tests need no internet, no API key and no model files."""
import sys
from pathlib import Path

import numpy
import pymupdf
import pytest
import os

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app import config, db  # noqa: E402
from app.speech import audio  # noqa: E402
from app.speech.voice import Voice  # noqa: E402
from app.tutor import groq_client  # noqa: E402


class FakeVoice(Voice):
    name = "fake"

    def synthesize(self, text):
        return numpy.zeros(2400, dtype="float32"), 24000


@pytest.fixture
def data_dir(tmp_path, monkeypatch):
    monkeypatch.delenv("DATABASE_URL", raising=False)
    test_postgres = os.getenv("TEST_DATABASE_URL")  # a throwaway database: its "reading" schema is erased
    if test_postgres:
        import psycopg
        with psycopg.connect(test_postgres) as connection:
            connection.execute("DROP SCHEMA IF EXISTS reading CASCADE")
        monkeypatch.setenv("DATABASE_URL", test_postgres)
    monkeypatch.setattr(config, "DATA_DIR", tmp_path / "data")
    monkeypatch.setattr(audio, "_voice", FakeVoice())
    db.init()
    return config.DATA_DIR


@pytest.fixture
def fake_ai(monkeypatch):
    calls = []

    def chat(messages, max_tokens, background=False, effort=None):
        calls.append(messages)
        system = messages[0]["content"]
        if "patient tutor" in system:
            return "**The big picture.** Bits mean something only in context.\nSUMMARY: Bits plus context."
        if "checking the student's understanding" in system and messages[-1]["content"] != "Please start the conversation.":
            return "Not quite. A byte has eight bits.\nSTRUGGLE: thinks a byte has ten bits"
        return "Here is my answer."

    monkeypatch.setattr(groq_client, "chat", chat)
    monkeypatch.setattr(groq_client, "describe_image", lambda *a, **k: "A diagram of a computer.")
    monkeypatch.setattr(groq_client, "transcribe", lambda *a, **k: "what is a byte")
    return calls


def make_pdf(path, bookmarks=True):
    """A small two-chapter book with page headers, page numbers and a code listing."""
    doc = pymupdf.open()
    toc = []
    pages = [("Chapter 1 Bits", "1.1 Bytes", "A byte is a group of eight bits. Computers store text as bytes."),
             (None, "1.2 Words", "A word is the natural unit of data for a processor. It has several bytes."),
             ("Chapter 2 Memory", "2.1 Addresses", "Every byte of memory has an address. Addresses are numbers."),
             (None, "2.2 Caches", "A cache keeps recently used data close to the processor.")]
    for n, (chapter, heading, body) in enumerate(pages, 1):
        page = doc.new_page()
        page.insert_text((72, 30), "Systems for Programmers", fontsize=9)
        page.insert_text((300, 820), str(n), fontsize=9)
        y = 100
        if chapter:
            page.insert_text((72, y), chapter, fontsize=20)
            toc.append([1, chapter, n])
            y += 50
        page.insert_text((72, y), heading, fontsize=16)
        toc.append([2, heading, n])
        page.insert_text((72, y + 40), body, fontsize=11)
        if heading == "1.1 Bytes":
            page.insert_text((72, y + 90), "int main(void)\n{\n    return 0;\n}", fontsize=11, fontname="cour")
    if bookmarks:
        doc.set_toc(toc)
    doc.save(path)
    doc.close()
    return path
