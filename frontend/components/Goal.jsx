"use client";
// The reading goal: choose one, and see what it means in days, dates and hours.
import { GOALS, goalPlan, inCalendar, inWords, newGoal } from "@/lib/estimate";

const chapters = (n) => `${n} chapter${n === 1 ? "" : "s"}`;

// One line for the player.
export function goalLine(plan) {
  if (plan.finished) return "Goal complete: you have finished every chapter.";
  if (plan.todayDone) return "Today’s goal is done.";
  if (plan.todo) return `Today: ${chapters(plan.todo)} to finish (${inWords(plan.todaySeconds)}).`;
  return `This chapter is due ${inCalendar(plan.due)} (${inWords(plan.todaySeconds)} a day).`;
}

export default function Goal({ book, done, left, onChange }) {
  const total = book.chapters.length;
  if (total < 2) return null; // no chapters to count
  const { goal } = book;
  const chosen = goal ? GOALS.findIndex((g) => Math.abs(g.chapters - goal.chapters) < 0.001) : -1;
  const plan = goal && left && goalPlan(goal, { total, done, left });
  return (
    <div className="goal">
      <label className="row">Reading goal
        <select value={chosen} onChange={(e) => {
          const picked = GOALS[e.target.value];
          onChange(picked ? newGoal(picked.chapters, done) : null);
        }}>
          <option value={-1}>No goal</option>
          {GOALS.map((g, i) => <option key={g.name} value={i}>{g.name}</option>)}
        </select>
      </label>
      {plan && !plan.finished && <>
        <p>You will finish the book in <strong>{plan.days} day{plan.days === 1 ? "" : "s"}</strong>,
          on <strong>{inCalendar(plan.finish)}</strong>.</p>
        <p>{goalLine(plan)}</p>
        <p className="muted">{chapters(total - done)} left · {inWords(plan.secondsADay)} a day on average</p>
        {plan.behind > 0 && <p className="error">You are {chapters(plan.behind)} behind.{" "}
          <button onClick={() => onChange(newGoal(goal.chapters, done))}>Start the goal again from today</button></p>}
      </>}
      {plan?.finished && <p>{goalLine(plan)}</p>}
      {goal && !left && done >= total && <p>Goal complete: you have finished every chapter.</p>}
    </div>
  );
}
