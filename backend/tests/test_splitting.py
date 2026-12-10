from app.books import outline
from app.books.sentences import MAX_CHARS, split_sentences


def titles(chapters):
    return [(c.title, [u.title for u in c.units]) for c in chapters]


def test_chapters_inside_parts_are_found_and_front_matter_is_ignored():
    entries = [(1, "Preface", 1, 0), (1, "Part I Basics", 2, 100),
               (2, "Chapter 1 Bits", 3, 200), (3, "1.1 Bytes", 3, 220), (3, "1.2 Words", 5, 1220),
               (2, "Chapter 2 Memory", 8, 2400), (3, "2.1 Addresses", 8, 2420), (1, "Index", 20, 5000)]
    chapters = outline.build(entries, 21, 5200, 1500)
    assert [c.title for c in chapters] == ["Chapter 1 Bits", "Chapter 2 Memory"]
    assert {u.title for u in chapters[1].units} == {"2.1 Addresses"}
    assert chapters[1].units[0].start_heading == "Chapter 2 Memory"  # the short introduction is not lost


def test_long_section_is_split_by_subsections():
    entries = [(1, "Chapter 1", 1, 0), (2, "1.1 Big", 1, 0), (3, "1.1.1 A", 2, 100),
               (3, "1.1.2 B", 5, 1300), (2, "1.2 Next", 9, 2500)]
    units = outline.build(entries, 12, 3500, 1500)[0].units
    assert all(u.parts == 1 for u in units)
    assert "1.1.2 B" in [u.title for u in units]
    assert units[-1].title == "1.2 Next"


def test_long_section_without_subsections_is_split_into_parts():
    units = outline.build([(1, "Chapter 1", 1, 0), (2, "1.1 Huge", 1, 0)], 30, 4000, 1500)[0].units
    assert [(u.part, u.parts) for u in units] == [(1, 3), (2, 3), (3, 3)]


def test_homework_items_are_not_sections():
    entries = [(1, "Chapter 2", 1, 0), (2, "2.1 Storage", 1, 0), (2, "Homework Problems", 9, 1400),
               (2, "2.55 ♦", 10, 1500), (2, "2.56 ♦♦", 11, 1600)]
    units = outline.build(entries, 12, 1800, 1500)[0].units
    assert not any(u.title.startswith("2.5") for u in units)


def test_tiny_sections_are_merged():
    entries = [(1, "Chapter 1", 1, 0), (2, "1.1 Long", 1, 0), (2, "1.2 Tiny", 5, 1000), (2, "1.3 Tiny", 5, 1040)]
    units = outline.build(entries, 8, 2000, 1500)[0].units
    assert len(units) == 2


def test_sentences_keep_abbreviations_and_decimals_together():
    text = "Use a cache, e.g. a small one. Version 3.5 is fine! Is it? See Fig. 2 for details."
    assert split_sentences(text) == ["Use a cache, e.g. a small one.", "Version 3.5 is fine!", "Is it?",
                                     "See Fig. 2 for details."]


def test_very_long_sentences_are_shortened_without_losing_words():
    text = ("this clause repeats itself, " * 40).strip() + "."
    pieces = split_sentences(text)
    assert all(len(p) <= MAX_CHARS for p in pieces)
    assert " ".join(pieces).split() == text.split()
