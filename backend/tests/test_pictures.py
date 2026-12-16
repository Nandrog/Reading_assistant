"""Pictures are announced by their caption and described when asked."""
import pymupdf
from fastapi.testclient import TestClient

from app import api
from app.books import importer


def book_with_picture(path):
    doc = pymupdf.open()
    page = doc.new_page()
    page.insert_text((72, 100), "Chapter 1 Pictures", fontsize=20)
    page.insert_text((72, 150), "1.1 A diagram", fontsize=16)
    page.insert_text((72, 190), "Look at the diagram below.", fontsize=11)
    image = pymupdf.Pixmap(pymupdf.csRGB, pymupdf.IRect(0, 0, 200, 100), False)
    image.clear_with(90)
    page.insert_image(pymupdf.Rect(72, 220, 372, 370), pixmap=image)
    page.insert_text((72, 400), "Figure 1.1 A computer.", fontsize=11)
    doc.set_toc([[1, "Chapter 1 Pictures", 1], [2, "1.1 A diagram", 1]])
    doc.save(path)
    doc.close()
    return path


def test_picture_has_caption_and_a_description_made_once(data_dir, tmp_path, fake_ai, monkeypatch):
    described = []
    monkeypatch.setattr(api.tutor.groq_client, "describe_image",
                        lambda *a, **k: described.append(1) or "A box labelled **CPU**. It points to memory.")
    book = importer.add_book(book_with_picture(tmp_path / "p.pdf"), progress=lambda _: None)
    with TestClient(api.app) as client:
        section = client.get("/api/library").json()["books"][0]["chapters"][0]["sections"][0]["id"]
        sentences = client.get(f"/api/sections/{section}").json()["sentences"]
        figure = next(s for s in sentences if "picture" in s)
        assert figure["text"] == "Figure 1.1 A computer."
        assert not described  # nothing is sent to the AI until the picture is wanted

        address = f"/api/sections/{section}/pictures/{figure['picture']}"
        for _ in range(2):
            spoken = [s["text"] for s in client.post(address).json()["sentences"]]
            assert "A box labelled CPU." in spoken and spoken[0] == "In this picture:"
        assert len(described) == 1
        assert client.post(f"/api/sections/{section}/pictures/999").status_code == 404
    assert book
