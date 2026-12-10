// The study state machine, as plain functions so it works offline and is easy to test.
//
// READING -> EXPLAINING -> SECTION_CONVERSATION -> next section
// last section of a chapter -> CHAPTER_CONVERSATION -> next chapter
// last chapter -> BOOK_REVIEW -> next book in the library
// READING or EXPLAINING can be interrupted, and resume at the same sentence.
//
// Modes: "full" is the flow above. "read" (Just read) and "ask" (Read and ask) go
// from one section's reading straight to the next. All modes share one position.

export const MODES = { read: "Just read", ask: "Read and ask", full: "Full tutor" };
const TALKS = ["SECTION_CONVERSATION", "CHAPTER_CONVERSATION", "BOOK_REVIEW"];

const at = (book, chapter, section, phase = "READING") => ({
  bookId: book.id, chapterId: chapter.id, sectionId: section.id, phase, sentence: 0,
});

export function startOf(book) {
  const chapter = book.chapters[0];
  return at(book, chapter, chapter.sections[0]);
}

// A saved position that no longer fits the book (e.g. it was re-imported) starts over.
export function validPosition(book, saved) {
  if (!saved) return startOf(book);
  const chapter = book.chapters.find((c) => c.id === (saved.chapterId ?? saved.chapter_id));
  const section = chapter?.sections.find((s) => s.id === (saved.sectionId ?? saved.section_id));
  if (!section) return startOf(book);
  return { ...at(book, chapter, section, saved.phase), sentence: saved.sentence || 0 };
}

export function advance(books, position, mode = "full") {
  const book = books.find((b) => b.id === position.bookId);
  const c = book.chapters.findIndex((x) => x.id === position.chapterId);
  const chapter = book.chapters[c];
  const s = chapter.sections.findIndex((x) => x.id === position.sectionId);
  const same = (phase) => ({ ...position, phase, sentence: 0 });
  const nextBook = () => {
    const next = books[books.findIndex((b) => b.id === book.id) + 1];
    if (!next) return null; // the library is finished
    const saved = next.progress && next.progress.phase !== "BOOK_REVIEW" ? next.progress : null;
    return validPosition(next, saved);
  };

  if (mode !== "full") {
    // Whatever you were doing in this section (including "Explain this section"), go on to the next one.
    if (s + 1 < chapter.sections.length) return at(book, chapter, chapter.sections[s + 1]);
    if (c + 1 < book.chapters.length) return at(book, book.chapters[c + 1], book.chapters[c + 1].sections[0]);
    return nextBook();
  }

  switch (position.phase) {
    case "READING":
      return same("EXPLAINING");
    case "EXPLAINING":
      return same("SECTION_CONVERSATION");
    case "SECTION_CONVERSATION":
      return s + 1 < chapter.sections.length
        ? at(book, chapter, chapter.sections[s + 1])
        : same("CHAPTER_CONVERSATION");
    case "CHAPTER_CONVERSATION":
      return c + 1 < book.chapters.length
        ? at(book, book.chapters[c + 1], book.chapters[c + 1].sections[0])
        : same("BOOK_REVIEW");
    case "BOOK_REVIEW":
      return nextBook();
    default:
      throw new Error(`Unknown phase ${position.phase}`);
  }
}

// A conversation saved by Full tutor mode is passed over in the reading modes.
export function fitToMode(books, position, mode) {
  while (position && mode !== "full" && TALKS.includes(position.phase)) position = advance(books, position, mode);
  return position;
}

export function interrupt(position) {
  if (position.phase !== "READING" && position.phase !== "EXPLAINING") return position;
  return { ...position, phase: "INTERRUPTION", returnTo: position.phase };
}

export function resume(position) {
  if (position.phase !== "INTERRUPTION") return position;
  const { returnTo, ...rest } = position;
  return { ...rest, phase: returnTo };
}

// Spoken commands. Anything else is treated as a question.
export function parseCommand(text) {
  const said = text.toLowerCase().replace(/[^a-z ]/g, " ").replace(/\b(please|a bit|a little)\b/g, " ")
    .replace(/\s+/g, " ").trim();
  if (/^(go )?slower( down)?$|^slow down$/.test(said)) return "slower";
  if (/^(go )?faster$|^speed up$/.test(said)) return "faster";
  if (/^skip( to( the)? explanation)?$|^explain( it)?$/.test(said)) return "skip";
  if (/^(continue|carry on|resume|go on|next)$/.test(said)) return "continue";
  return null;
}

export function changeSpeed(speed, step) {
  return Math.round(Math.min(2, Math.max(0.5, speed + step)) * 100) / 100;
}
