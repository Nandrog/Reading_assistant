"""The facts behind the "time left" estimate."""
import threading
import time

from fastapi.testclient import TestClient

from app import api
from app.books import importer
from app.study import estimate
from tests.conftest import make_pdf


def test_sizes_for_unopened_and_opened_sections_and_pace(data_dir, tmp_path):
    book = importer.add_book(make_pdf(tmp_path / "book.pdf"), progress=lambda _: None)
    with TestClient(api.app) as client:
        before = client.get(f"/api/books/{book}/estimate").json()
        assert len(before["sections"]) >= 2
        assert all(s["read"] > 0 and s["sentences"] == 0 for s in before["sections"].values())

        first = next(iter(before["sections"]))
        client.get(f"/api/sections/{first}")  # opening it gives the exact length
        after = client.get(f"/api/books/{book}/estimate").json()["sections"][first]
        assert after["sentences"] > 0 and after["read"] > 0
        assert after["explain"]["quick"] < after["explain"]["deep"]

        client.post("/api/pace", json={"kind": "full", "seconds": 40, "covered": 30})
        client.post("/api/pace", json={"kind": "full", "seconds": 99999, "covered": -5})
        totals = client.get(f"/api/books/{book}/estimate").json()["totals"]
        assert totals["full"] == {"seconds": 3640, "covered": 30, "count": 2}
        assert client.post("/api/pace", json={"kind": "other", "seconds": 1}).status_code == 400
        assert client.get("/api/books/999/estimate").status_code == 404


def test_reading_goal_is_saved_per_book_and_can_be_removed(data_dir, tmp_path):
    book = importer.add_book(make_pdf(tmp_path / "book.pdf"), progress=lambda _: None)
    with TestClient(api.app) as client:
        goal = {"chapters": 1, "started": "2026-12-10", "first_chapter": 0}
        assert client.put(f"/api/books/{book}/goal", json=goal).status_code == 200
        assert client.get("/api/library").json()["books"][0]["goal"] == goal
        assert client.put(f"/api/books/{book}/goal", json={"chapters": 0}).status_code == 422
        assert client.put(f"/api/books/{book}/goal", json={"chapters": 1}).status_code == 400
        client.put(f"/api/books/{book}/goal", json={"chapters": None})
        assert client.get("/api/library").json()["books"][0]["goal"] is None


def test_a_book_can_be_removed_while_its_words_are_being_counted(data_dir, tmp_path, monkeypatch):
    book = importer.add_book(make_pdf(tmp_path / "book.pdf"), progress=lambda _: None)
    counting, real, failures = threading.Event(), importer._word_offsets, []

    def slow(doc):
        counting.set()
        time.sleep(0.5)
        return real(doc)

    def count():
        try:
            estimate.count_words(book)
        except Exception as error:
            failures.append(error)

    monkeypatch.setattr(importer, "_word_offsets", slow)
    with TestClient(api.app) as client:
        worker = threading.Thread(target=count)
        worker.start()
        assert counting.wait(5)
        assert client.delete(f"/api/books/{book}").status_code == 200
        worker.join()
    assert failures == []
