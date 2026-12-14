import time

import pytest
from conftest import make_pdf
from fastapi.testclient import TestClient

from app import config, db
from app.api import app
from app.study import buffer, progress


@pytest.fixture
def client(data_dir, fake_ai, tmp_path):
    with TestClient(app) as client:
        pdf = make_pdf(tmp_path / "bits.pdf")
        response = client.post("/api/books", files={"file": ("bits.pdf", pdf.read_bytes(), "application/pdf")})
        assert response.status_code == 200, response.text
        yield client


def first_ids(client):
    book = client.get("/api/library").json()["books"][0]
    chapter = book["chapters"][0]
    return book["id"], chapter["id"], chapter["sections"][0]["id"]


def test_newer_progress_wins(client):
    book, chapter, section = first_ids(client)
    now = time.time()
    progress.save(book, chapter, section, 4, "READING", now - 10)
    progress.save(book, chapter, section, 1, "READING", now - 100)  # an old device reconnecting
    assert progress.get(book)["sentence"] == 4
    progress.save(book, chapter, section, 2, "EXPLAINING", now)
    assert (progress.get(book)["sentence"], progress.get(book)["phase"]) == (2, "EXPLAINING")


def test_progress_rejects_nonsense(client):
    book, chapter, section = first_ids(client)
    with pytest.raises(ValueError):
        progress.save(book, chapter, section, 0, "DANCING", time.time())
    with pytest.raises(ValueError):
        progress.save(book, chapter, 9999, 0, "READING", time.time())


def test_full_study_flow(client):
    book, chapter, section = first_ids(client)

    data = client.get(f"/api/sections/{section}").json()
    assert data["sentences"][0]["text"].startswith("Chapter 1") or data["sentences"]
    clip = client.get(data["sentences"][0]["audio"])
    assert clip.status_code == 200 and clip.headers["content-type"] == "audio/mpeg"

    explanation = client.post(f"/api/sections/{section}/explanation", json={"depth": "deep"}).json()
    assert "**" not in explanation["sentences"][0]["text"]
    assert not any("SUMMARY" in s["text"] for s in explanation["sentences"])
    assert db.one("SELECT summary FROM section WHERE id = ?", section)["summary"] == "Bits plus context."

    assert client.post("/api/ask", json={"section_id": section, "sentence": 1, "question": "Why?"}).status_code == 200
    assert client.post("/api/struggle", json={"section_id": section, "sentence": 1}).status_code == 200

    talk = {"kind": "section", "book_id": book, "chapter_id": chapter, "section_id": section}
    client.post("/api/conversation", json=talk)
    reply = client.post("/api/conversation", json={**talk, "message": "Ten bits?"}).json()
    assert "STRUGGLE" not in reply["text"]
    kinds = {r["kind"] for r in db.all_("SELECT kind FROM struggle")}
    assert kinds == {"question", "not_understood", "wrong_answer"}

    summary = client.post(f"/api/chapters/{chapter}/summary").json()
    assert summary["sentences"]
    assert client.post("/api/conversation", json={"kind": "book", "book_id": book}).status_code == 200

    saved = client.put(f"/api/progress/{book}", json={"chapter_id": chapter, "section_id": section, "sentence": 3,
                                                      "phase": "READING", "updated": time.time()})
    assert saved.json()["progress"]["sentence"] == 3
    assert client.put("/api/settings", json={"reading_speed": 9}).json()["reading_speed"] == 2.0
    settings = client.put("/api/settings", json={"voice_gender": "male"}).json()
    assert settings["voice_gender"] == "male"
    assert client.put("/api/settings", json={"voice_gender": "other"}).status_code == 422
    assert client.post("/api/transcribe", files={"file": ("q.webm", b"abc")}).json()["text"] == "what is a byte"


def test_weak_points_reach_the_explanation(client, fake_ai):
    _, _, section = first_ids(client)
    client.post("/api/ask", json={"section_id": section, "sentence": 1, "question": "What is a nibble?"})
    client.post(f"/api/sections/{section}/explanation", json={"depth": "quick"})
    assert "What is a nibble?" in fake_ai[-1][1]["content"]


def test_deleting_a_book_removes_its_data(client):
    book, _, section = first_ids(client)
    client.get(f"/api/sections/{section}")
    assert client.delete(f"/api/books/{book}").status_code == 200
    assert db.one("SELECT COUNT(*) AS n FROM sentence")["n"] == 0
    assert not list((config.DATA_DIR / "books").glob("*.pdf"))


def test_default_mode_is_saved_per_book(client):
    book, _, _ = first_ids(client)
    assert client.get("/api/library").json()["books"][0]["mode"] == "full"
    assert client.put(f"/api/books/{book}/mode", json={"mode": "read"}).status_code == 200
    assert client.get("/api/library").json()["books"][0]["mode"] == "read"
    assert client.put(f"/api/books/{book}/mode", json={"mode": "sing"}).status_code == 422


def test_just_read_never_calls_the_ai(client, fake_ai):
    _, _, section = first_ids(client)
    client.get(f"/api/sections/{section}")
    buffer.prepare(section, "deep", False, 1, 2)
    client.post("/api/struggle", json={"section_id": section, "sentence": 1, "mode": "read"})
    assert fake_ai == []


def test_needs_explaining_list(client, fake_ai):
    book, _, section = first_ids(client)
    client.get(f"/api/sections/{section}")
    flag = {"section_id": section, "sentence": 1, "mode": "read"}
    client.post("/api/struggle", json=flag)
    client.post("/api/struggle", json=flag)  # pressed twice: listed once
    client.post("/api/struggle", json={**flag, "sentence": 0, "mode": "full"})  # not listed
    items = client.get(f"/api/books/{book}/needs").json()["items"]
    assert len(items) == 1 and items[0]["detail"]
    assert client.post(f"/api/needs/{items[0]['id']}/explain").json()["sentences"]
    assert items[0]["detail"] in fake_ai[-1][1]["content"]
    assert client.get(f"/api/books/{book}/needs").json()["items"] == []
