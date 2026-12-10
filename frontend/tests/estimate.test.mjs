import assert from "node:assert/strict";
import { test } from "node:test";
import { addPace, dateText, goalPlan, inWords, newGoal, paceFor, talkFor, timeLeft } from "../lib/estimate.js";

const book = { id: 1, chapters: [
  { id: 10, sections: [{ id: 100 }, { id: 101 }] },
  { id: 11, sections: [{ id: 110 }] },
] };
const size = { read: 600, explain: { quick: 100, deep: 400 } };
const data = { totals: {}, sections: { 100: size, 101: size, 110: size } };
const at = (sectionId, phase = "READING", chapterId = 10) => ({ bookId: 1, chapterId, sectionId, phase });
const options = { mode: "read", depth: "deep", readingSpeed: 1, explainingSpeed: 1 };
const near = (a, b) => assert.ok(Math.abs(a - b) < 0.01, `${a} is not ${b}`);

test("just read: only the reading, with the starting pace", () => {
  const left = timeLeft(book, data, at(100), options);
  near(left.chapters[0].seconds, 1200 * 1.05);
  near(left.book, 1800 * 1.05);
});

test("a faster speed and what you have heard both shorten it", () => {
  near(timeLeft(book, data, at(100), { ...options, readingSpeed: 2 }).book, 900 * 1.05);
  near(timeLeft(book, data, at(100), { ...options, done: 0.5 }).book, 1500 * 1.05);
});

test("full tutor adds explanations and conversations", () => {
  const left = timeLeft(book, data, at(101), { ...options, mode: "full" });
  const section = 1000 * 1.15 + 120;
  near(left.chapters[0].seconds, section + 300);
  near(left.book, 2 * (section + 300) + 600);
});

test("part way through the phases", () => {
  const full = { ...options, mode: "full" };
  near(timeLeft(book, data, at(101, "EXPLAINING"), full).chapters[0].seconds, 400 * 1.15 + 120 + 300);
  near(timeLeft(book, data, at(101, "CHAPTER_CONVERSATION"), full).chapters[0].seconds, 300);
  near(timeLeft(book, data, at(110, "BOOK_REVIEW", 11), full).book, 600);
});

test("your own pace and conversations take over from the guesses", () => {
  let mine = data;
  for (let i = 0; i < 100; i++) mine = addPace(mine, { kind: "read", seconds: 200, covered: 100 });
  assert.ok(paceFor(mine.totals, "read") > 1.9);
  for (let i = 0; i < 18; i++) mine = addPace(mine, { kind: "section", seconds: 20, covered: 0 });
  near(talkFor(mine.totals, "section"), 30);
});

test("times in words", () => {
  assert.equal(inWords(20), "less than a minute");
  assert.equal(inWords(60), "about 1 minute");
  assert.equal(inWords(3600), "about 1 hour");
  assert.equal(inWords(3 * 3600 + 11 * 60), "about 3 hours 10 minutes");
  assert.equal(inWords(40.6 * 3600), "about 41 hours");
});

const left = { book: 36000, chapters: Array.from({ length: 10 }, () => ({ seconds: 3600 })) };
const day = (n) => new Date(2026, 11, n);

test("one chapter a day: days, finish date and today's share", () => {
  const goal = newGoal(1, 0, day(10));
  assert.equal(goal.started, "2026-12-10");
  const plan = goalPlan(goal, { total: 10, done: 0, left, today: day(10) });
  assert.deepEqual([plan.days, plan.todo, plan.behind, dateText(plan.finish)], [10, 1, 0, "2026-12-19"]);
  near(plan.todaySeconds, 3600);
  near(plan.secondsADay, 3600);
});

test("finishing today's chapter, and falling behind", () => {
  const goal = newGoal(1, 0, day(10));
  const done = goalPlan(goal, { total: 10, done: 1, left, today: day(10) });
  assert.deepEqual([done.todayDone, done.todo, dateText(done.finish)], [true, 0, "2026-12-19"]);
  const late = goalPlan(goal, { total: 10, done: 1, left, today: day(13) });
  assert.deepEqual([late.behind, late.todo, late.days], [2, 3, 9]);
});

test("a slower goal spreads a chapter over several days", () => {
  const goal = newGoal(1 / 7, 0, day(10));
  const plan = goalPlan(goal, { total: 10, done: 0, left, today: day(10) });
  assert.deepEqual([plan.days, plan.todo, dateText(plan.due)], [70, 0, "2026-12-16"]);
  near(plan.todaySeconds, 3600 / 7);
  assert.equal(goalPlan(goal, { total: 10, done: 0, left, today: day(16) }).todo, 1);
  assert.equal(goalPlan(goal, { total: 10, done: 10, left }).finished, true);
});
