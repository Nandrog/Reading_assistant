"""Decide what is said out loud for each block of a section."""
import re

from .mathspeech import latex_to_speech, symbols_to_speech
from .sentences import split_sentences

INLINE_MATH = re.compile(r"\$\$(.+?)\$\$|\$(?!\s)(.+?)(?<!\s)\$|<math[^>]*>(.*?)</math>", re.S)
SOURCE_NOTE = re.compile(r"\(Source:[^)]*\)")
CITATION = re.compile(r"\s\[\d{1,3}(?:\s*[,–-]\s*\d{1,3})*\]")
LABEL = re.compile(r"^(figure|fig\.|table|listing|code)\s+([A-Z]?\d+(?:[.\-]\d+)*)", re.I)


def label_of(caption, fallback):
    match = LABEL.match(caption or "")
    if not match:
        return fallback
    word = match.group(1).rstrip(".").capitalize()
    return f"{'Figure' if word == 'Fig' else word} {match.group(2)}"


def clean_prose(text):
    text = INLINE_MATH.sub(lambda m: f" {latex_to_speech(next(g for g in m.groups() if g is not None))} ", text)
    text = CITATION.sub("", SOURCE_NOTE.sub("", text))
    text = symbols_to_speech(text)
    return re.sub(r" ([,.;:!?])", r"\1", text)


def spoken_for(block):
    """The list of sentences read aloud for one block."""
    kind, text = block["kind"], block["text"]
    if kind in ("paragraph", "caption"):
        return split_sentences(clean_prose(text))
    if kind == "heading":
        return [clean_prose(text).rstrip(".") + "."]
    if kind == "code":
        lines = len([l for l in text.splitlines() if l.strip()])
        if lines <= 1:
            return ["A one-line code example appears here; I'll explain it after."]
        article = "An" if str(lines).startswith("8") or lines in (11, 18) else "A"
        return [f"{article} {lines}-line code example appears here; I'll explain it after."]
    if kind == "figure":
        return [f"{block.get('label') or 'A figure'} appears here; I'll explain it after."]
    if kind == "table":
        name = block.get("label") or "A table"
        columns = [c for c in block.get("columns", []) if re.search(r"[A-Za-z]{3}", c or "") and len(c) < 40][:5]
        about = f", comparing {', '.join(columns)}" if columns else ""
        return [f"{name} appears here{about}. I'll summarise it in the explanation."]
    if kind == "equation":
        spoken = latex_to_speech(text) if "\\" in text or "^" in text or "_" in text else symbols_to_speech(text)
        return split_sentences(spoken + ".") if spoken else []
    return []


def sentences_for(blocks):
    """[(paragraph number, sentence text)] for a whole section."""
    return [(n, sentence) for n, block in enumerate(blocks) for sentence in spoken_for(block)]
