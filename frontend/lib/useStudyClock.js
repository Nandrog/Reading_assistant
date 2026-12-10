"use client";
// Times how long you really study, for the "time left" estimate.
// Counted: listening, and pauses or questions while you are still there.
// Not counted: waiting for audio to be made, or more than two minutes without touching anything.
import { useEffect, useRef } from "react";

const TICK = 5000;
const AWAY = 120_000;

// state: { talk: "section" | "chapter" | "book" | undefined, mode, sectionId, phase, sentence,
//          started, playing, waiting, busy, opened, audioSeconds }
export function useStudyClock(state, report) {
  const now = useRef(state);
  const send = useRef(report);
  const touched = useRef(Date.now());
  const study = useRef({ seconds: 0, covered: 0 });
  const talk = useRef({ seconds: 0, opened: false });
  const heard = useRef({ key: "", furthest: -1 });
  now.current = state;
  send.current = report;

  const flush = useRef((mode) => {
    const { seconds, covered } = study.current;
    study.current = { seconds: 0, covered: 0 };
    if (seconds || covered) send.current({ kind: mode, seconds, covered });
  }).current;

  useEffect(() => {
    const touch = () => { touched.current = Date.now(); };
    window.addEventListener("pointerdown", touch);
    window.addEventListener("keydown", touch);
    let last = Date.now();
    const timer = setInterval(() => {
      const seconds = Math.min(Date.now() - last, 3 * TICK) / 1000; // a sleeping laptop adds nothing
      last = Date.now();
      const s = now.current;
      if (!s.started || s.waiting) return;
      if (!s.playing && !s.busy && Date.now() - touched.current > AWAY) return;
      if (s.talk) talk.current.seconds += seconds;
      else {
        study.current.seconds += seconds;
        if (study.current.seconds >= 30) flush(s.mode);
      }
    }, TICK);
    return () => {
      clearInterval(timer);
      window.removeEventListener("pointerdown", touch);
      window.removeEventListener("keydown", touch);
      flush(now.current.mode);
    };
  }, [flush]);

  // Each sentence counts once, however often you replay it. Skipped sentences do not count.
  const { started, sectionId, phase, sentence, audioSeconds, talk: kind, mode, opened } = state;
  useEffect(() => {
    const key = `${sectionId} ${phase}`;
    if (heard.current.key !== key) heard.current = { key, furthest: -1 };
    if (!started || kind || !audioSeconds || sentence <= heard.current.furthest) return;
    heard.current.furthest = sentence;
    study.current.covered += audioSeconds;
  }, [started, sectionId, phase, sentence, audioSeconds, kind]);

  // One record for each conversation, when you leave it.
  useEffect(() => {
    if (!kind) return undefined;
    talk.current = { seconds: 0, opened: false };
    return () => {
      // still the same one means the page is closing, not that the conversation ended
      if (talk.current.opened && now.current.talk !== kind) {
        send.current({ kind, seconds: talk.current.seconds, covered: 0 });
      }
    };
  }, [kind, sectionId]);
  useEffect(() => { if (opened) talk.current.opened = true; }, [opened]);

  // Time already measured belongs to the mode it was measured in.
  const previous = useRef(mode);
  useEffect(() => {
    if (previous.current !== mode) flush(previous.current);
    previous.current = mode;
  }, [mode, flush]);
}
