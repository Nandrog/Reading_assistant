"""Remove page furniture and tidy text. Pure functions, so they are easy to test."""
import re
from collections import Counter

PAGE_NUMBER = re.compile(r"^\W*(page\s+)?(\d{1,4}|[ivxlcdm]{1,7})\W*$", re.I)
MARGIN = 0.09  # top and bottom 9% of a page is where headers and footers live


def _shape(text):
    """'Chapter 2   57' and 'Chapter 2   58' have the same shape."""
    return re.sub(r"\d+", "#", " ".join(text.split())).lower()


def _in_margin(block):
    y0, y1 = block.get("y0"), block.get("y1")
    height = block.get("page_height")
    if y0 is None or not height:
        return False
    return y1 <= height * MARGIN or y0 >= height * (1 - MARGIN)


def remove_page_furniture(blocks):
    """Drop page numbers and headers/footers that repeat across pages."""
    seen_on = {}
    for b in blocks:
        if b["kind"] == "paragraph" and _in_margin(b):
            seen_on.setdefault(_shape(b["text"]), set()).add(b["page"])
    repeated = {shape for shape, pages in seen_on.items() if len(pages) >= 3}

    kept = []
    for b in blocks:
        if b["kind"] == "paragraph":
            if PAGE_NUMBER.match(b["text"].strip()):
                continue
            if _in_margin(b) and _shape(b["text"]) in repeated:
                continue
        kept.append(b)
    return kept


def join_lines(lines):
    """Join the printed lines of a paragraph, repairing words split by a hyphen."""
    out = ""
    for line in (l.strip() for l in lines):
        if not line:
            continue
        if out.endswith("-") and len(out) > 1 and out[-2].isalpha() and line[0].islower():
            out = out[:-1] + line
        else:
            out = f"{out} {line}" if out else line
    return re.sub(r"[ \t]+", " ", out).strip()


ENDS_SENTENCE = re.compile(r"[.!?:]['\")\]\u201d\u2019]?$")
LINK_START = re.compile(r"^(Figure|Table|Chapter|Section|Problem|Practice|Web Aside|Aside|\d)")


def _continues(previous, text):
    """Does `text` finish the sentence that `previous` started?"""
    if ENDS_SENTENCE.search(previous):
        return False
    if text[:1].islower() or previous.endswith((",", ";")):
        return True
    # E-books often break a line right before a link such as "Figure 1.2".
    if re.search(r"\b(As|In|See)$", previous) and LINK_START.match(text):
        return True
    return len(previous) > 40 and bool(re.search(r"\b[a-z]+$", previous)) and bool(LINK_START.match(text)) \
        and not re.match(r"^(Figure|Table)\s+\d+(\.\d+)*\s+[A-Z]", text)


def merge_broken_paragraphs(blocks):
    """Rejoin paragraphs, headings and code that the page layout cut apart."""
    out = []
    for b in blocks:
        if (out and b["kind"] == "paragraph" and out[-1]["kind"] == "paragraph"
                and _continues(out[-1]["text"], b["text"])):
            out[-1] = {**out[-1], "text": join_lines([out[-1]["text"], b["text"]])}
        elif out and b["kind"] == "code" and out[-1]["kind"] == "code":
            out[-1] = {**out[-1], "text": out[-1]["text"] + "\n" + b["text"]}
        elif (out and b["kind"] == "heading" and out[-1]["kind"] == "heading"
              and b.get("size") and b.get("size") == out[-1].get("size") and not re.match(r"^\d", b["text"])):
            out[-1] = {**out[-1], "text": join_lines([out[-1]["text"], b["text"]])}
        else:
            out.append(b)
    return out


def _heading_key(text):
    return re.sub(r"[^a-z0-9]", "", text.lower())


def find_heading(blocks, heading, page, start=0):
    """Index of the block that is the heading `heading` on `page`, or None."""
    key = _heading_key(heading)
    if not key:
        return None
    for i in range(start, len(blocks)):
        b = blocks[i]
        if b["page"] != page:
            continue
        text = _heading_key(b["text"])
        if text and (text == key or text.startswith(key[:60]) or (len(text) > 8 and key.startswith(text))):
            return i
    return None


def cut_between(blocks, start_page, start_heading, end_page, end_heading):
    """Keep only the blocks from this section's heading up to the next one."""
    first = find_heading(blocks, start_heading, start_page)
    if first is None:
        first = next((i for i, b in enumerate(blocks) if b["page"] >= start_page), len(blocks))
    last = find_heading(blocks, end_heading, end_page, first + 1) if end_heading else None
    if last is None:
        # Heading not found: stop before the end page, unless the section lives on that one page.
        if end_heading and end_page > start_page:
            last = next((i for i in range(first, len(blocks)) if blocks[i]["page"] >= end_page), len(blocks))
        else:
            last = next((i for i in range(first, len(blocks)) if blocks[i]["page"] > end_page), len(blocks))
    return blocks[first:last]


def take_part(blocks, part, parts):
    """Split a very long section into `parts` pieces of similar length, at block edges."""
    if parts <= 1:
        return blocks
    sizes = [len(b["text"].split()) for b in blocks]
    total = sum(sizes) or 1
    chosen, before = [], 0
    for b, size in zip(blocks, sizes):
        middle = before + size / 2
        if min(int(middle * parts / total), parts - 1) == part - 1:
            chosen.append(b)
        before += size
    return chosen


def body_font_size(blocks):
    sizes = Counter()
    for b in blocks:
        if b["kind"] == "paragraph" and b.get("size"):
            sizes[round(b["size"], 1)] += len(b["text"])
    return sizes.most_common(1)[0][0] if sizes else 0


def drop_footnotes(blocks):
    """Remove footnotes: small print that starts with a marker, and its continuation lines."""
    body = body_font_size(blocks)
    kept, footnote = [], None
    for b in blocks:
        small = b["kind"] == "paragraph" and b.get("size") and body and b["size"] < body - 0.7
        if small and re.match(r"^(\d{1,2}[.)]?|[*†‡])\s|^\(Source", b["text"]):
            footnote = (b["page"], b["size"])
            continue
        if small and footnote == (b["page"], b["size"]):
            continue
        footnote = None
        kept.append(b)
    return kept


def mark_headings(blocks):
    """Short lines printed much larger than the body text are headings."""
    body = body_font_size(blocks)
    return [{**b, "kind": "heading"} if b["kind"] == "paragraph" and body and b.get("size", 0) > body * 1.25
            and len(b["text"]) < 150 else b for b in blocks]


def remove_clutter(blocks):
    """Drop source-file rulers and the little table of contents that opens a chapter."""
    blocks = [b for b in blocks if not (b["kind"] == "paragraph" and re.match(r"^-{8,}", b["text"]))]

    def toc_like(b):
        return (b["kind"] in ("paragraph", "heading") and len(b["text"]) < 90
                and bool(re.match(r"^\d+\.\d+\s", b["text"]) or re.search(r"[A-Za-z)]\s+\d{1,4}$", b["text"])))

    out, run = [], []
    for b in blocks + [None]:
        if b is not None and toc_like(b):
            run.append(b)
            continue
        if len(run) < 4:
            out += run
        run = []
        if b is not None:
            out.append(b)
    return out
