import assert from "node:assert/strict";
import test from "node:test";
import { advance, changeSpeed, fitToMode, interrupt, parseCommand, resume, startOf, validPosition } from "../lib/flow.js";

const book = (id, chapters) => ({
  id, chapters: chapters.map((sections, i) => ({ id: id * 10 + i, sections: sections.map((s) => ({ id: s })) })),
});
const books = [book(1, [[101, 102], [103]]), book(2, [[201]])];

test("a whole library is walked in the right order", () => {
  let position = startOf(books[0]);
  const seen = [];
  while (position) {
    seen.push(`${position.sectionId}:${position.phase}`);
    position = advance(books, position);
  }
  const section = (id) => [`${id}:READING`, `${id}:EXPLAINING`, `${id}:SECTION_CONVERSATION`];
  assert.deepEqual(seen, [
    ...section(101), ...section(102), "102:CHAPTER_CONVERSATION",
    ...section(103), "103:CHAPTER_CONVERSATION", "103:BOOK_REVIEW",
    ...section(201), "201:CHAPTER_CONVERSATION", "201:BOOK_REVIEW",
  ]);
});

test("an interruption returns to the same phase and sentence", () => {
  const position = { ...startOf(books[0]), phase: "EXPLAINING", sentence: 7 };
  const paused = interrupt(position);
  assert.equal(paused.phase, "INTERRUPTION");
  assert.deepEqual(resume(paused), position);
});

test("saved progress from the server is understood, and stale progress starts over", () => {
  const saved = { chapter_id: 11, section_id: 103, phase: "EXPLAINING", sentence: 4 };
  assert.deepEqual(validPosition(books[0], saved),
    { bookId: 1, chapterId: 11, sectionId: 103, phase: "EXPLAINING", sentence: 4 });
  assert.equal(validPosition(books[0], { chapter_id: 99, section_id: 1 }).sectionId, 101);
});

test("voice commands are recognised, questions are not", () => {
  assert.equal(parseCommand("Slower, please."), "slower");
  assert.equal(parseCommand("Faster!"), "faster");
  assert.equal(parseCommand("Skip to the explanation."), "skip");
  assert.equal(parseCommand("Continue."), "continue");
  assert.equal(parseCommand("Why is the cache faster?"), null);
});

test("speed stays between half and double", () => {
  assert.equal(changeSpeed(2, 0.25), 2);
  assert.equal(changeSpeed(0.6, -0.25), 0.5);
  assert.equal(changeSpeed(1, 0.25), 1.25);
});

for (const mode of ["read", "ask"]) {
  test(`${mode} mode reads straight through with no explanations or conversations`, () => {
    let position = startOf(books[0]);
    const seen = [];
    while (position) {
      seen.push(`${position.sectionId}:${position.phase}`);
      position = advance(books, position, mode);
    }
    assert.deepEqual(seen, ["101:READING", "102:READING", "103:READING", "201:READING"]);
  });
}

test("an explanation asked for in Just read mode leads to the next section", () => {
  const position = { ...startOf(books[0]), phase: "EXPLAINING", sentence: 3 };
  assert.deepEqual(advance(books, position, "read"),
    { bookId: 1, chapterId: 10, sectionId: 102, phase: "READING", sentence: 0 });
});

test("switching to a reading mode passes over a conversation but keeps a reading position", () => {
  const talking = { bookId: 1, chapterId: 10, sectionId: 102, phase: "CHAPTER_CONVERSATION", sentence: 0 };
  assert.equal(fitToMode(books, talking, "read").sectionId, 103);
  assert.deepEqual(fitToMode(books, talking, "full"), talking);
  const reading = { ...startOf(books[0]), sentence: 5 };
  assert.deepEqual(fitToMode(books, reading, "read"), reading);
});
