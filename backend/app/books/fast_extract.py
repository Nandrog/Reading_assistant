"""Quick extraction with PyMuPDF, for PDFs that already contain real text.

Produces "blocks": dictionaries with kind (paragraph, heading, code, figure,
table, caption), text, page (from 1) and position on the page.
"""
import re
from pathlib import Path

import pymupdf

from . import cleaning
from .spoken import LABEL, label_of

MONOSPACE = re.compile(r"courier|mono|consol|menlo|typewriter|cmtt|inconsolata|sourcecode", re.I)
CONTEXT_PAGES = 3  # extra pages read on each side so repeated headers can be recognised


def _text_block(block, page_no, height):
    lines, mono_chars, chars, sizes = [], 0, 0, []
    for line in block["lines"]:
        text = "".join(span["text"] for span in line["spans"])
        if not text.strip():
            continue
        lines.append((line["bbox"][0], line["bbox"][1], text))
        for span in line["spans"]:
            n = len(span["text"].strip())
            chars += n
            sizes += [span["size"]] * n
            if MONOSPACE.search(span["font"]) or span["flags"] & 8:
                mono_chars += n
    if not chars:
        return None
    x0, y0, x1, y1 = block["bbox"]
    base = {"page": page_no, "x0": x0, "y0": y0, "x1": x1, "y1": y1, "page_height": height,
            "size": sorted(sizes)[len(sizes) // 2]}
    if mono_chars / chars > 0.6:
        return {**base, "kind": "code", "text": "\n".join(t for _, _, t in lines)}
    return {**base, "kind": "paragraph", "text": cleaning.join_lines([t for _, _, t in lines])}


def _figure_regions(page, page_dict):
    """Rectangles holding pictures or drawn diagrams (tiny icons are ignored)."""
    regions = [pymupdf.Rect(b["bbox"]) for b in page_dict["blocks"] if b["type"] == 1]
    try:
        paths = page.get_drawings()
        if len(paths) >= 8:
            for rect in page.cluster_drawings(drawings=paths):
                inside = page.get_text("text", clip=rect)
                if sum(1 for p in paths if rect.intersects(p["rect"])) >= 8 and len(inside) < 500:
                    regions.append(rect)
    except Exception:  # unusual drawing commands must not stop the import
        pass
    return [r for r in regions if r.width >= 80 and r.height >= 40]


def _tables(page):
    try:
        if not page.get_drawings():
            return []
        found = []
        for table in page.find_tables().tables:
            rows = table.extract()
            if len(rows) >= 2 and len(rows[0]) >= 2:
                found.append((pymupdf.Rect(table.bbox), rows))
        return found
    except Exception:
        return []


def _mostly_monospace(page_dict, rect):
    """Assembly or program listings laid out in a grid look like tables; they are code."""
    mono = total = 0
    for raw in page_dict["blocks"]:
        for line in raw.get("lines", []):
            for span in line["spans"]:
                if pymupdf.Rect(span["bbox"]).intersects(rect):
                    n = len(span["text"].strip())
                    total += n
                    mono += n if MONOSPACE.search(span["font"]) or span["flags"] & 8 else 0
    return total > 0 and mono / total > 0.5


def _page_blocks(page, page_no, image_dir, wanted):
    page_dict = page.get_text("dict")
    height = page.rect.height
    blocks = []
    tables = _tables(page) if wanted else []
    table_rects = [rect for rect, _ in tables]
    figures = [r for r in _figure_regions(page, page_dict) if not any(r.intersects(t) for t in table_rects)] \
        if wanted else []

    for raw in page_dict["blocks"]:
        if raw["type"] != 0:
            continue
        centre = pymupdf.Rect(raw["bbox"])
        middle = (centre.tl + centre.br) * 0.5
        if any(middle in r for r in table_rects) or any(middle in r for r in figures):
            continue
        block = _text_block(raw, page_no, height)
        if block:
            blocks.append(block)

    def extra(kind, rect, text, **more):
        return {"kind": kind, "text": text, "page": page_no, "x0": rect.x0, "y0": rect.y0,
                "x1": rect.x1, "y1": rect.y1, "page_height": height, **more}

    for rect, rows in tables:
        if _mostly_monospace(page_dict, rect):
            blocks.append(extra("code", rect, page.get_text("text", clip=rect, sort=True).strip()))
            continue
        as_text = "\n".join(" | ".join((c or "").replace("\n", " ") for c in row) for row in rows)
        blocks.append(extra("table", rect, as_text, columns=[(c or "").replace("\n", " ") for c in rows[0]]))
    for n, rect in enumerate(figures):
        image_dir.mkdir(parents=True, exist_ok=True)
        path = image_dir / f"p{page_no}_{n}.png"
        page.get_pixmap(clip=rect, matrix=pymupdf.Matrix(2, 2)).save(path)
        blocks.append(extra("figure", rect, "", image=str(path)))

    # Keep reading order: insert tables and figures by their vertical position.
    for item in [b for b in blocks if b.get("x0") is not None and (b["kind"] in ("table", "figure") or "size" not in b)]:
        blocks.remove(item)
        position = next((i for i, b in enumerate(blocks) if b["y0"] > item["y0"]), len(blocks))
        blocks.insert(position, item)
    return blocks


def attach_captions(blocks):
    """Give figures, tables and code listings their "Figure 3.2" names."""
    used = set()
    for i, block in enumerate(blocks):
        if block["kind"] not in ("figure", "table", "code"):
            continue
        for j in (i + 1, i - 1, i + 2):
            if 0 <= j < len(blocks) and j not in used:
                other = blocks[j]
                if other["kind"] == "paragraph" and LABEL.match(other["text"]) and len(other["text"]) < 250:
                    block["label"] = label_of(other["text"], None)
                    block["caption"] = other["text"]
                    used.add(j)
                    break
    return [b for i, b in enumerate(blocks) if i not in used]


def extract(pdf_path, start_page, end_page, image_dir: Path):
    """Blocks for pages start_page..end_page (from 1, inclusive)."""
    with pymupdf.open(pdf_path) as doc:
        first = max(1, start_page - CONTEXT_PAGES)
        last = min(doc.page_count, end_page + CONTEXT_PAGES)
        blocks = []
        for page_no in range(first, last + 1):
            wanted = start_page <= page_no <= end_page
            blocks += _page_blocks(doc[page_no - 1], page_no, image_dir, wanted)
    blocks = cleaning.remove_page_furniture(blocks)
    blocks = [b for b in blocks if start_page <= b["page"] <= end_page]
    return cleaning.drop_footnotes(blocks)


def detect_headings(pdf_path):
    """For PDFs without bookmarks: treat larger-than-normal lines as headings."""
    candidates, sizes = [], {}
    with pymupdf.open(pdf_path) as doc:
        for page_no, page in enumerate(doc, 1):
            for raw in page.get_text("dict")["blocks"]:
                if raw["type"] != 0:
                    continue
                block = _text_block(raw, page_no, page.rect.height)
                if not block or block["kind"] != "paragraph":
                    continue
                key = round(block["size"], 1)
                sizes[key] = sizes.get(key, 0) + len(block["text"])
                if 3 <= len(block["text"]) <= 120 and not cleaning.PAGE_NUMBER.match(block["text"]):
                    candidates.append((key, block["text"], page_no))
    if not sizes:
        return []
    body = max(sizes, key=sizes.get)
    heading_sizes = sorted({s for s, _, _ in candidates if s > body * 1.15}, reverse=True)[:3]
    return [(heading_sizes.index(size) + 1, text, page) for size, text, page in candidates if size in heading_sizes]
