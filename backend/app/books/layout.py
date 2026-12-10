"""Find where each spoken sentence sits on the PDF's pages, so it can be highlighted.

The spoken text is a cleaned copy of the page (no citations, equations in words),
so we match the two word by word and accept that a few words will not match.
"""
import re
from difflib import SequenceMatcher

import pymupdf

from .. import config

ZOOM = 2  # page pictures are drawn at twice the PDF's size, to stay sharp on phones


def _normal(word):
    return re.sub(r"[^a-z0-9]", "", word.lower())


def _tokens(text):
    return [t for t in (_normal(w) for w in text.split()) if t]


def _line_boxes(words):
    """Join the boxes of neighbouring words into one box per printed line."""
    lines = {}
    for page, line, x0, y0, x1, y1 in words:
        box = lines.get((page, line))
        lines[(page, line)] = [min(box[0], x0), min(box[1], y0), max(box[2], x1), max(box[3], y1)] if box \
            else [x0, y0, x1, y1]
    return [(page, box) for (page, _), box in sorted(lines.items())]


def match_sentences(sentences, blocks, page_words):
    """sentences: [(block number, text)]. page_words: [(page, line id, x0, y0, x1, y1, word)] in reading order.

    Returns for each sentence the list of (page, [x0, y0, x1, y1]) boxes that it covers."""
    wanted, owner = [], []
    used_blocks = set()
    for n, (block_number, text) in enumerate(sentences):
        block = blocks[block_number] if block_number < len(blocks) else {"kind": "paragraph"}
        if block["kind"] in ("code", "table"):  # we announce these, so highlight the thing itself
            text = block["text"] if block_number not in used_blocks else ""
            used_blocks.add(block_number)
        elif block["kind"] in ("figure", "equation"):
            text = ""
        for token in _tokens(text):
            wanted.append(token)
            owner.append(n)

    found = [[] for _ in sentences]
    on_page = [_normal(w[6]) for w in page_words]
    matcher = SequenceMatcher(None, wanted, on_page, autojunk=False)
    for a, b, size in matcher.get_matching_blocks():
        for k in range(size):
            found[owner[a + k]].append(b + k)

    results = []
    for n, indexes in enumerate(found):
        block_number = sentences[n][0]
        block = blocks[block_number] if block_number < len(blocks) else {}
        if indexes:
            # Drop strays that matched far away, then fill the small holes (hyphenated words, symbols).
            middle = indexes[len(indexes) // 2]
            reach = 2 * max(len(_tokens(sentences[n][1])), len(indexes)) + 10
            near = [i for i in indexes if abs(i - middle) <= reach]
            words = [page_words[i][:6] for i in range(near[0], near[-1] + 1)]
            results.append(_line_boxes(words))
        elif "x0" in block:  # pictures and equations: use the area they occupy
            results.append([(block["page"], [block["x0"], block["y0"], block["x1"], block["y1"]])])
        else:
            results.append([])
    return results


def section_layout(pdf_path, sentences, blocks):
    """Pages used by a section and, for each sentence, its page and highlight boxes
    (as fractions of the page, so they fit any screen size)."""
    block_pages = [blocks[n]["page"] if n < len(blocks) else None for n, _ in sentences]
    known = sorted({p for p in block_pages if p})
    if not known:
        return {"pages": [], "page_count": 0, "sentences": [{"page": None, "boxes": []} for _ in sentences]}

    with pymupdf.open(pdf_path) as doc:
        numbers = list(range(known[0], min(doc.page_count, known[-1] + 1) + 1))  # a paragraph may run over
        sizes, words, page_count = {}, [], doc.page_count
        for number in numbers:
            page = doc[number - 1]
            sizes[number] = (page.rect.width, page.rect.height)
            words += [(number, (w[5], w[6]), w[0], w[1], w[2], w[3], w[4]) for w in page.get_text("words")]

    result, previous = [], known[0]
    for boxes, block_page in zip(match_sentences(sentences, blocks, words), block_pages):
        page = boxes[0][0] if boxes else (block_page or previous)
        previous = page
        scaled = []
        for number, (x0, y0, x1, y1) in boxes:
            width, height = sizes.get(number, (0, 0))
            if width:
                scaled.append({"page": number, "x": round(x0 / width, 4), "y": round(y0 / height, 4),
                               "w": round((x1 - x0) / width, 4), "h": round((y1 - y0) / height, 4)})
        result.append({"page": page, "boxes": scaled})

    used = {s["page"] for s in result} | {b["page"] for s in result for b in s["boxes"]}
    # An open book shows an even page beside the odd page after it: include both halves.
    openings = {n for p in used for n in (p - p % 2, p - p % 2 + 1) if 1 <= n <= page_count}
    width, height = sizes[known[0]]
    pages = [{"number": n, "width": sizes.get(n, (width, height))[0], "height": sizes.get(n, (width, height))[1]}
             for n in sorted(openings)]
    return {"pages": pages, "page_count": page_count, "sentences": result}


def page_image(book_id, pdf_path, number):
    """A picture of one page, made once and saved."""
    path = config.DATA_DIR / "images" / str(book_id) / "pages" / f"{number}.png"
    if not path.is_file():
        with pymupdf.open(pdf_path) as doc:
            if not 1 <= number <= doc.page_count:
                raise KeyError("No such page")
            path.parent.mkdir(parents=True, exist_ok=True)
            temporary = path.with_name(f"{number}.tmp.png")
            doc[number - 1].get_pixmap(matrix=pymupdf.Matrix(ZOOM, ZOOM)).save(temporary)
            temporary.replace(path)
    return path
