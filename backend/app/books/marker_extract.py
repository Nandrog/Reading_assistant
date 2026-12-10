"""Extraction with Marker: handles scanned pages (OCR), equations, tables, code and pictures.

Marker is slow on a computer without a graphics card, so pages are converted
only when you reach them, and the result is saved.
"""
import base64
import html
import importlib.util
import re
import threading
from pathlib import Path

_models = None
_lock = threading.Lock()  # Marker uses a lot of memory: one conversion at a time

SKIPPED = {"PageHeader", "PageFooter", "Footnote", "TableOfContents", "Reference"}


def available():
    return importlib.util.find_spec("marker") is not None


def _convert(pdf_path, first_page, last_page):
    global _models
    if not available():
        raise RuntimeError("This book needs Marker. Install it with: "
                           "backend\\.venv\\Scripts\\python -m pip install -r backend\\requirements-marker.txt")
    from marker.config.parser import ConfigParser
    from marker.converters.pdf import PdfConverter
    from marker.models import create_model_dict

    with _lock:
        if _models is None:
            _models = create_model_dict()
        parser = ConfigParser({"output_format": "json", "page_range": f"{first_page - 1}-{last_page - 1}"})
        converter = PdfConverter(config=parser.generate_config_dict(), artifact_dict=_models,
                                 processor_list=parser.get_processors(), renderer=parser.get_renderer())
        return converter(str(pdf_path))


def _plain(fragment, keep_lines=False):
    """HTML to text. Maths stays as $latex$ so it can be turned into speech later."""
    fragment = re.sub(r"<math[^>]*>(.*?)</math>", r" $\1$ ", fragment, flags=re.S)
    if not keep_lines:
        fragment = fragment.replace("\n", " ")
    fragment = re.sub(r"<(br|/p|/li|/tr|/h\d)[^>]*>", "\n", fragment)
    text = html.unescape(re.sub(r"<[^>]+>", "", fragment))
    if keep_lines:
        return text.strip("\n")
    return re.sub(r"\s+", " ", text).strip()


def _table(fragment):
    rows = [[_plain(c) for c in re.findall(r"<t[dh][^>]*>(.*?)</t[dh]>", row, re.S)]
            for row in re.findall(r"<tr[^>]*>(.*?)</tr>", fragment, re.S)]
    return "\n".join(" | ".join(r) for r in rows), (rows[0] if rows else [])


def _walk(node, page_no, image_dir, out):
    kind = node.block_type
    if kind in SKIPPED:
        return
    base = {"page": page_no}
    if kind in ("Figure", "Picture"):
        images = node.images or {}
        for key, data in images.items():
            image_dir.mkdir(parents=True, exist_ok=True)
            path = image_dir / (re.sub(r"\W+", "_", key).strip("_") + ".png")
            path.write_bytes(base64.b64decode(data))
            out.append({**base, "kind": "figure", "text": "", "image": str(path)})
        return
    if kind == "Table":
        text, columns = _table(node.html)
        out.append({**base, "kind": "table", "text": text, "columns": columns})
        return
    if node.children:
        for child in node.children:
            _walk(child, page_no, image_dir, out)
        return
    if kind == "Code":
        out.append({**base, "kind": "code", "text": _plain(node.html, keep_lines=True)})
    elif kind == "Equation":
        latex = " ".join(re.findall(r"<math[^>]*>(.*?)</math>", node.html, re.S)) or _plain(node.html)
        out.append({**base, "kind": "equation", "text": html.unescape(latex).strip()})
    else:
        text = _plain(node.html)
        if not text:
            return
        if kind == "SectionHeader":
            level = re.search(r"<h(\d)", node.html)
            out.append({**base, "kind": "heading", "text": text, "level": int(level.group(1)) if level else 2})
        else:
            out.append({**base, "kind": "paragraph", "text": text})


def extract(pdf_path, start_page, end_page, image_dir: Path):
    rendered = _convert(pdf_path, start_page, end_page)
    blocks = []
    for n, page in enumerate(rendered.children):
        match = re.search(r"/page/(\d+)", str(page.id))
        page_no = int(match.group(1)) + 1 if match else start_page + n
        for node in page.children or []:
            _walk(node, page_no, image_dir, blocks)
    return blocks
