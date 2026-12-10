from conftest import make_pdf

from app import db
from app.books import importer, layout


def test_each_sentence_is_found_on_its_page(data_dir, tmp_path):
    book = importer.add_book(make_pdf(tmp_path / "bits.pdf"), engine="fast", progress=lambda _: None)
    row = db.one("SELECT s.id FROM section s JOIN chapter c ON c.id = s.chapter_id WHERE c.book_id = ? "
                 "ORDER BY c.position, s.position", book)
    importer.prepare_section(row["id"])
    sentences = [(r["paragraph"], r["text"]) for r in
                 db.all_("SELECT paragraph, text FROM sentence WHERE section_id = ? ORDER BY idx", row["id"])]
    blocks = __import__("json").loads(db.one("SELECT blocks FROM section WHERE id = ?", row["id"])["blocks"])
    pdf = db.one("SELECT file FROM book WHERE id = ?", book)["file"]

    found = layout.section_layout(pdf, sentences, blocks)
    assert found["pages"][0]["number"] == 1
    by_text = {text: found["sentences"][n] for n, (_, text) in enumerate(sentences)}
    first = by_text["A byte is a group of eight bits."]["boxes"][0]
    second = by_text["Computers store text as bytes."]["boxes"][0]
    assert 0 < first["x"] < second["x"] < 1 or first["y"] < second["y"]
    # the code listing is announced, and the listing itself is what gets highlighted
    code = next(v for k, v in by_text.items() if "code example" in k)
    assert code["boxes"] and code["boxes"][0]["y"] > first["y"]

    picture = layout.page_image(book, pdf, 1)
    assert picture.read_bytes()[:4] == b"\x89PNG"


def test_a_scanned_page_has_no_highlight_but_still_a_page():
    words = []
    assert layout.match_sentences([(0, "Hello there.")], [{"kind": "paragraph", "page": 1}], words) == [[]]
