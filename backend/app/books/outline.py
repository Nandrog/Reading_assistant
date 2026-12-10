"""Turn a PDF outline (bookmarks) into chapters and study sections.

An "entry" is (level, title, page, offset): level 1 is the top of the outline,
page counts from 1, and offset is the number of words in the book before that
heading. Offsets let us measure how long each section is.
"""
import re
from dataclasses import dataclass

FRONT_AND_BACK_MATTER = re.compile(
    r"^(cover|title page|copyright|dedication|contents|table of contents|brief contents|preface|foreword|"
    r"acknowledg|about the|index|bibliography|references$|credits|error index)", re.I)
CHAPTER_WORD = re.compile(r"^(chapter|appendix)\s+[\dA-Z]+\b", re.I)
PART_WORD = re.compile(r"^part\s+[\dIVXL]+\b", re.I)
HOMEWORK_ITEM = re.compile(r"^\d+\.\d+(?!\.\d)\s*([^\w\s.]|$)")  # "2.55 ♦" is an exercise, not a section
EXERCISE = re.compile(r"^(practice problem|exercise|problem)\s+\d", re.I)


@dataclass
class Unit:
    title: str
    start_page: int
    start_heading: str
    end_page: int
    end_heading: str  # heading where the next unit begins ("" = run to the end of end_page)
    part: int = 1
    parts: int = 1


@dataclass
class Chapter:
    title: str
    units: list


def _chapter_indexes(entries):
    named = [i for i, e in enumerate(entries) if CHAPTER_WORD.match(e[1])]
    if named:
        return named
    chosen = []
    inside_part = False
    for i, (level, title, *_) in enumerate(entries):
        if level == 1:
            inside_part = bool(PART_WORD.match(title))
            if not inside_part and not FRONT_AND_BACK_MATTER.match(title):
                chosen.append(i)
        elif level == 2 and inside_part:
            chosen.append(i)
    return chosen


def _span_end(entries, i):
    """Index of the first entry after i that is not inside entry i."""
    level = entries[i][0]
    j = i + 1
    while j < len(entries) and entries[j][0] > level:
        j += 1
    return j


def _children(entries, i, end):
    """Direct sub-headings of entry i that count as sections of their own."""
    deeper = [j for j in range(i + 1, end) if entries[j][0] > entries[i][0]]
    if not deeper:
        return []
    top = min(entries[j][0] for j in deeper)
    return [j for j in deeper if entries[j][0] == top
            and not HOMEWORK_ITEM.match(entries[j][1]) and not EXERCISE.match(entries[j][1])]


def _boundary(entries, j, total_pages, total_words):
    if j < len(entries):
        _, title, page, offset = entries[j]
        return page, title, offset
    return total_pages, "", total_words


def _split_range(entries, i, end, total_pages, total_words, max_words):
    """Units covering entry i and everything before entry `end`."""
    _, title, page, offset = entries[i]
    end_page, end_heading, end_offset = _boundary(entries, end, total_pages, total_words)
    words = max(end_offset - offset, 0)
    kids = _children(entries, i, end)
    if words <= max_words or not kids:
        parts = max(1, -(-words // max_words))
        return [(Unit(title, page, title, end_page, end_heading, n, parts), words / parts)
                for n in range(1, parts + 1)]

    pieces = []
    first = kids[0]
    intro_words = entries[first][3] - offset
    short_intro = intro_words < 100  # too short to study alone: join it to the first sub-section
    if not short_intro:
        pieces.append((Unit(title, page, title, entries[first][2], entries[first][1]), intro_words))
    for n, kid in enumerate(kids):
        kid_end = kids[n + 1] if n + 1 < len(kids) else end
        found = _split_range(entries, kid, kid_end, total_pages, total_words, max_words)
        if n == 0 and short_intro:
            start = (found[0][0].start_page, found[0][0].start_heading)
            for unit, _ in found:
                if (unit.start_page, unit.start_heading) == start:
                    unit.start_page, unit.start_heading = page, title
        pieces += found
    return pieces


def _merge_small(pieces, max_words):
    """Join neighbouring tiny sections so each study step is worth explaining."""
    merged = []
    for unit, words in pieces:
        if merged:
            previous, previous_words = merged[-1]
            small = min(words, previous_words) < max_words * 0.25
            if small and words + previous_words <= max_words and previous.parts == 1 and unit.parts == 1:
                previous.end_page, previous.end_heading = unit.end_page, unit.end_heading
                if len(previous.title) + len(unit.title) < 90:
                    previous.title = f"{previous.title}; {unit.title}"
                merged[-1] = (previous, previous_words + words)
                continue
        merged.append((unit, words))
    return [unit for unit, _ in merged]


def build(entries, total_pages, total_words, max_words):
    chapters = []
    indexes = _chapter_indexes(entries)
    if not indexes:
        indexes = [i for i, e in enumerate(entries) if e[0] == 1]
    for n, i in enumerate(indexes):
        end = _span_end(entries, i)
        if n + 1 < len(indexes):
            end = min(end, indexes[n + 1])
        pieces = _split_range(entries, i, end, total_pages, total_words, max_words)
        units = _merge_small(pieces, max_words)
        if units:
            chapters.append(Chapter(entries[i][1], units))
    return chapters
