"""Split text into sentences, the unit used for audio and for resuming."""
import re

ABBREVIATIONS = ("e.g.", "i.e.", "etc.", "vs.", "cf.", "fig.", "figs.", "eq.", "sec.", "ch.", "no.",
                 "dr.", "mr.", "mrs.", "ms.", "prof.", "approx.", "al.")
BOUNDARY = re.compile(r"(?<=[.!?])[\"')\]”’]*\s+(?=[\"'(\[“‘]?[A-Z0-9])")
MAX_CHARS = 350  # very long sentences are cut so the voice engine can handle them


def _shorten(sentence):
    pieces = []
    while len(sentence) > MAX_CHARS:
        window = sentence[:MAX_CHARS]
        cut = max(window.rfind("; "), window.rfind(": "), window.rfind(", "))
        if cut < 80:
            cut = window.rfind(" ")
        if cut < 1:
            cut = MAX_CHARS - 1
        pieces.append(sentence[:cut + 1].strip())
        sentence = sentence[cut + 1:].strip()
    if sentence:
        pieces.append(sentence)
    return pieces


def split_sentences(text):
    text = " ".join(text.split())
    if not text:
        return []
    joined = []
    start = 0
    for match in BOUNDARY.finditer(text):
        chunk = text[start:match.end()].strip()
        last_word = chunk.split()[-1].lower().lstrip("(")
        # Do not split after an abbreviation, an initial ("K.") or a bare list number ("1.").
        if last_word in ABBREVIATIONS or re.fullmatch(r"[a-z]\.", last_word) or re.fullmatch(r"\d{1,2}\.", chunk):
            continue
        joined.append(chunk)
        start = match.end()
    joined.append(text[start:].strip())
    return [piece for s in joined if s for piece in _shorten(s)]
