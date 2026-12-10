import pytest
from conftest import make_pdf

from app import db
from app.books import cleaning, importer
from app.books.mathspeech import latex_to_speech
from app.books.spoken import clean_prose, spoken_for


def para(text, page=1, y0=300, size=11):
    return {"kind": "paragraph", "text": text, "page": page, "y0": y0, "y1": y0 + 12, "page_height": 800, "size": size}


def test_page_numbers_and_repeated_headers_are_removed():
    blocks = []
    for page in range(1, 5):
        blocks += [para(f"Chapter 2   {page + 40}", page, y0=20), para(str(page), page, y0=780),
                   para(f"Real text on page {page}.", page)]
    assert [b["text"] for b in cleaning.remove_page_furniture(blocks)] == [f"Real text on page {p}." for p in range(1, 5)]


def test_hyphenated_words_are_rejoined():
    assert cleaning.join_lines(["the repre-", "sentation of a well-", "Known thing"]) == \
        "the representation of a well- Known thing"


def test_paragraph_broken_before_a_link_is_rejoined():
    merged = cleaning.merge_broken_paragraphs([para("The program is shown in the listing given in"),
                                               para("Figure 1.1. It is short.")])
    assert len(merged) == 1


def test_footnote_and_its_continuation_are_dropped():
    blocks = [para("A long line of ordinary body text. " * 4), para("1. A footnote.", size=8),
              para("Its second line.", size=8), para("Back to the body.")]
    assert [b["text"] for b in cleaning.drop_footnotes(blocks)][1:] == ["Back to the body."]


def test_section_is_cut_between_headings():
    blocks = [para("old text"), para("1.2 Words"), para("words are here"), para("1.3 Caches"), para("next")]
    cut = cleaning.cut_between(blocks, 1, "1.2 Words", 1, "1.3 Caches")
    assert [b["text"] for b in cut] == ["1.2 Words", "words are here"]


@pytest.mark.parametrize("latex, spoken", [
    (r"x^2 + 3x", "x squared plus 3 x"),
    (r"\int_0^1 x^3 \, dx", "the integral from 0 to 1 of x cubed d x"),
    (r"\frac{a}{b}", "a over b"),
    (r"\sqrt{x+1}", "the square root of x plus 1"),
    (r"\sum_{i=0}^{w-1} x_i 2^i", "the sum from i equals 0 to w minus 1 of x sub i 2 to the power of i"),
    (r"f(x) \leq \alpha", "f of x is less than or equal to alpha"),
])
def test_equations_become_speech(latex, spoken):
    assert latex_to_speech(latex) == spoken


def test_inline_maths_and_citations_in_prose():
    assert clean_prose("Here $x^2$ grows [61].") == "Here x squared grows."


def test_code_figures_and_tables_are_announced_not_read():
    assert spoken_for({"kind": "code", "text": "a\nb\nc"}) == \
        ["A 3-line code example appears here; I'll explain it after."]
    assert spoken_for({"kind": "figure", "text": "", "label": "Figure 3.2"}) == \
        ["Figure 3.2 appears here; I'll explain it after."]
    table = spoken_for({"kind": "table", "text": "Name | Size\nint | 4", "columns": ["Name", "Size"]})
    assert "int" not in " ".join(table) and "comparing Name, Size" in " ".join(table)


def test_importing_a_pdf_end_to_end(data_dir, tmp_path):
    book = importer.add_book(make_pdf(tmp_path / "bits.pdf"), engine="fast", progress=lambda _: None)
    chapters = db.all_("SELECT * FROM chapter WHERE book_id = ? ORDER BY position", book)
    assert [c["title"] for c in chapters] == ["Chapter 1 Bits", "Chapter 2 Memory"]

    sections = db.all_("SELECT * FROM section WHERE chapter_id = ? ORDER BY position", chapters[0]["id"])
    heard = ""
    for s in sections:
        importer.prepare_section(s["id"])
        heard += " ".join(r["text"] for r in db.all_("SELECT text FROM sentence WHERE section_id = ?", s["id"]))
    assert "A byte is a group of eight bits." in heard and "natural unit of data" in heard
    assert "code example appears here" in heard and "return 0" not in heard
    assert "Systems for Programmers" not in heard and "Every byte of memory" not in heard


def test_a_pdf_without_bookmarks_uses_headings(data_dir, tmp_path):
    book = importer.add_book(make_pdf(tmp_path / "plain.pdf", bookmarks=False), engine="fast",
                             progress=lambda _: None)
    titles = [c["title"] for c in db.all_("SELECT title FROM chapter WHERE book_id = ?", book)]
    assert "Chapter 2 Memory" in titles
