// How long is left in the chapter and the book. Plain functions, so they are easy to test.
//
// time = audio still to hear, divided by your speed, times your pace
//        + (Full tutor only) the conversations still to come
//
// "Pace" is real time divided by audio time: 1.3 means pauses, questions and replays add 30%.
// It starts as a guess and moves towards your own figure as you study.

import { fitToMode, validPosition } from "./flow.js";

const GUESS_PACE = { read: 1.05, ask: 1.15, full: 1.15 };
const GUESS_TALK = { section: 120, chapter: 300, book: 600 }; // seconds
export const ENOUGH = 900; // after this much audio, your own pace counts as much as the guess

export function paceFor(totals, mode) {
  const mine = totals?.[mode] || { seconds: 0, covered: 0 };
  const pace = (GUESS_PACE[mode] * ENOUGH + mine.seconds) / (ENOUGH + mine.covered);
  return Math.min(3, Math.max(0.8, pace));
}

export function talkFor(totals, kind) {
  const mine = totals?.[kind] || { seconds: 0, count: 0 };
  return (GUESS_TALK[kind] * 2 + mine.seconds) / (2 + mine.count);
}

// done = how much of the current reading or explanation you have already heard (0 to 1).
// Returns seconds: for the book, and for each chapter from the one you are in.
export function timeLeft(book, data, position, { mode, depth, readingSpeed, explainingSpeed, done = 0 }) {
  const full = mode === "full";
  const pace = paceFor(data.totals, mode);
  const first = book.chapters.findIndex((c) => c.id === position.chapterId);
  const chapters = [];
  const reviewing = position.phase === "BOOK_REVIEW";

  for (let c = Math.max(0, first); c < book.chapters.length && !reviewing; c++) {
    const chapter = book.chapters[c];
    const here = c === first;
    const from = here ? Math.max(0, chapter.sections.findIndex((s) => s.id === position.sectionId)) : 0;
    const sections = here && position.phase === "CHAPTER_CONVERSATION" ? [] : chapter.sections.slice(from);
    let seconds = full ? talkFor(data.totals, "chapter") : 0;
    sections.forEach((section, i) => {
      const size = data.sections[section.id];
      if (!size) return;
      const phase = here && i === 0 ? position.phase : "READING";
      const reading = (size.read / readingSpeed) * pace;
      const explaining = ((size.explain[depth] || 0) / explainingSpeed) * pace;
      const talk = full ? talkFor(data.totals, "section") : 0;
      if (phase === "READING") seconds += reading * (1 - done * (here && i === 0)) + (full ? explaining : 0) + talk;
      else if (phase === "EXPLAINING") seconds += explaining * (1 - done) + talk;
      else seconds += talk;
    });
    chapters.push({ id: chapter.id, seconds });
  }

  const total = chapters.reduce((sum, c) => sum + c.seconds, 0) + (full ? talkFor(data.totals, "book") : 0);
  return { book: total, chapters };
}

export function inWords(seconds) {
  if (seconds < 60) return "less than a minute";
  const plural = (n, unit) => `${n} ${unit}${n === 1 ? "" : "s"}`;
  let minutes = Math.round(seconds / 60);
  if (minutes < 60) return `about ${plural(minutes, "minute")}`;
  if (minutes >= 20 * 60) return `about ${plural(Math.round(minutes / 60), "hour")}`;
  minutes = Math.round(minutes / 5) * 5;
  const rest = minutes % 60;
  return `about ${plural(Math.floor(minutes / 60), "hour")}${rest ? ` ${plural(rest, "minute")}` : ""}`;
}

// Add a new measurement to the totals, so the estimate moves straight away (also offline).
export function addPace(data, { kind, seconds, covered }) {
  const old = data.totals[kind] || { seconds: 0, covered: 0, count: 0 };
  return {
    ...data,
    totals: { ...data.totals,
      [kind]: { seconds: old.seconds + seconds, covered: old.covered + covered, count: old.count + 1 } },
  };
}

// Where you are in a book, and the time left from there. For pages outside the player.
export function overview(book, data, settings, mode = book.mode || "full") {
  const position = fitToMode([book], validPosition(book, book.progress), mode); // null = finished
  const done = chaptersDone(book, position);
  if (!position || !data) return { position, done, left: null };
  const count = data.sections[position.sectionId]?.sentences;
  const left = timeLeft(book, data, position, {
    mode, depth: settings.depth, readingSpeed: settings.reading_speed, explainingSpeed: settings.explaining_speed,
    done: position.phase === "READING" && count ? Math.min(1, position.sentence / count) : 0,
  });
  return { position, done, left };
}

export function chaptersDone(book, position) {
  if (!position || position.phase === "BOOK_REVIEW") return book.chapters.length;
  return Math.max(0, book.chapters.findIndex((c) => c.id === position.chapterId));
}

// ---------- reading goal ----------

export const GOALS = [
  { chapters: 1, name: "1 chapter a day" },
  { chapters: 2, name: "2 chapters a day" },
  { chapters: 3, name: "3 chapters a day" },
  { chapters: 1 / 2, name: "1 chapter every 2 days" },
  { chapters: 1 / 3, name: "1 chapter every 3 days" },
  { chapters: 1 / 7, name: "1 chapter a week" },
];

const dayNumber = (date) => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000;
const addDays = (date, days) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
export const dateText = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-` +
  String(date.getDate()).padStart(2, "0"); // this device's calendar day, not the world clock's
export const inCalendar = (date) => date.toLocaleDateString("en-GB",
  { weekday: "short", day: "numeric", month: "long", year: "numeric" });

export function newGoal(chapters, done, today = new Date()) {
  return { chapters, started: dateText(today), first_chapter: done };
}

// total = chapters in the book, done = chapters behind you, left = result of timeLeft.
export function goalPlan(goal, { total, done, left, today = new Date() }) {
  const remaining = total - done;
  if (remaining <= 0) return { finished: true };
  const [year, month, day] = goal.started.split("-").map(Number);
  const elapsed = Math.max(0, dayNumber(today) - dayNumber(new Date(year, month - 1, day)));
  const dueBy = (days) => Math.min(total, goal.first_chapter + Math.floor(days * goal.chapters + 1e-9));
  const todo = Math.max(0, dueBy(elapsed + 1) - done);      // chapters to finish today
  const behind = Math.max(0, dueBy(elapsed) - done);        // of those, how many are overdue
  const todayDone = goal.chapters >= 1 && todo === 0;
  const days = Math.ceil(remaining / goal.chapters - 1e-9);
  // For goals slower than a chapter a day: the day the current chapter is due, counted from the start.
  const dueDay = Math.ceil((done - goal.first_chapter + 1) / goal.chapters - 1e-9) - 1;
  const daysForChapter = Math.max(1, dueDay - elapsed + 1);
  const seconds = (count) => (left?.chapters || []).slice(0, count).reduce((sum, c) => sum + c.seconds, 0);
  return {
    finished: false, todo, behind, todayDone, days,
    finish: addDays(today, days - 1 + (todayDone ? 1 : 0)),
    due: addDays(today, daysForChapter - 1),
    todaySeconds: todo ? seconds(todo) : todayDone ? 0 : seconds(1) / daysForChapter,
    secondsADay: (left?.book || 0) / days,
  };
}
