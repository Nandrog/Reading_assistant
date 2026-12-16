"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import AskBar from "@/components/AskBar";
import BookView, { StoredImage } from "@/components/BookView";
import { goalLine } from "@/components/Goal";
import { Offline, flushQueue, loadEstimate, loadExplanation, loadLayout, loadLibrary, loadPicture, loadProgress,
  loadSection, picturesWanted, request,
  saveProgress, saveBookMode, savePace, saveSettings, transcribe } from "@/lib/api";
import { ENOUGH, addPace, chaptersDone, goalPlan, inWords, timeLeft } from "@/lib/estimate";
import { MODES, advance, changeSpeed, fitToMode, parseCommand, validPosition } from "@/lib/flow";
import * as store from "@/lib/store";
import { useSpeaker } from "@/lib/useSpeaker";
import { useStudyClock } from "@/lib/useStudyClock";

const PHASE_NAMES = {
  READING: "Reading", EXPLAINING: "Explanation", SECTION_CONVERSATION: "Section conversation",
  CHAPTER_CONVERSATION: "Chapter conversation", BOOK_REVIEW: "Book review",
};
const TALK_KINDS = { SECTION_CONVERSATION: "section", CHAPTER_CONVERSATION: "chapter", BOOK_REVIEW: "book" };

export default function Study() {
  const speaker = useSpeaker();
  const [library, setLibrary] = useState(null);
  const [settings, setSettings] = useState(null);
  const [position, setPosition] = useState(null);
  const [section, setSection] = useState(null);
  const [sentences, setSentences] = useState([]);
  const [messages, setMessages] = useState([]);
  const [answer, setAnswer] = useState(null);   // the latest interruption answer
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [started, setStarted] = useState(false);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState("full");
  const [needs, setNeeds] = useState([]);      // the "Needs explaining" list
  const [layout, setLayout] = useState(null);  // pages of this section and where each sentence is
  const [view, setView] = useState("book");    // "book" or "text"
  const [sizes, setSizes] = useState(null);    // for the "time left" estimate
  const [readPictures, setReadPictures] = useState(true);
  const described = useRef(new Map()); // picture descriptions asked for during this visit

  const entry = useRef(0);          // changes each time we move, so late replies are ignored
  const positionRef = useRef(null);
  const settingsRef = useRef(null);
  const libraryRef = useRef(null);
  const saved = useRef(null);       // playback to return to after an interruption
  const currentLine = useRef(null);
  const answering = useRef(false);  // true while an interruption answer is playing
  const modeRef = useRef("full");
  const modeBook = useRef(null);    // which book the current mode belongs to

  const move = useCallback((next, { persist = true } = {}) => {
    positionRef.current = next;
    setPosition(next);
    if (persist) saveProgress(next);
  }, []);

  // The book's default mode, unless you switched during this visit.
  const applyBookMode = useCallback((book) => {
    modeBook.current = book.id;
    modeRef.current = sessionStorage.getItem(`mode-${book.id}`) || book.mode || "full";
    setMode(modeRef.current);
  }, []);

  const loadNeeds = useCallback(async (bookId) => {
    try {
      await flushQueue(); // flags pressed while offline arrive first
      setNeeds((await request(`/books/${bookId}/needs`)).items);
    } catch {
      setNeeds([]); // offline: the list is offered next time
    }
  }, []);

  // ---------- loading ----------
  useEffect(() => {
    (async () => {
      try {
        const data = await loadLibrary();
        const params = new URLSearchParams(window.location.search);
        const bookId = Number(params.get("book")) || data.settings.current_book || data.books[0]?.id;
        const book = data.books.find((b) => b.id === bookId);
        if (!book) throw new Error("That book is not in your library.");
        applyBookMode(book);
        let start = validPosition(book, await loadProgress(book.id));
        const wanted = Number(params.get("section"));
        const chapter = book.chapters.find((c) => c.sections.some((s) => s.id === wanted));
        if (chapter) {
          start = { bookId: book.id, chapterId: chapter.id, sectionId: wanted, phase: "READING", sentence: 0 };
          window.history.replaceState(null, "", `/study?book=${book.id}`);
        }
        start = fitToMode(data.books, start, modeRef.current) || start;
        if (start.bookId !== book.id) applyBookMode(data.books.find((b) => b.id === start.bookId));
        if (modeRef.current === "full") loadNeeds(start.bookId);
        libraryRef.current = data;
        settingsRef.current = data.settings;
        setLibrary(data);
        setSettings(data.settings);
        move(start, { persist: Boolean(chapter) });
        setStatus("Preparing the text. Scanned or maths pages can take many minutes the first time.");
        setSection(await loadSection(start.sectionId));
        setStatus("");
      } catch (e) {
        setError(e.message);
      }
    })();
    const online = () => flushQueue().then((n) => n && setStatus(`${n} saved question(s) answered. See the library.`));
    window.addEventListener("online", online);
    online();
    return () => window.removeEventListener("online", online);
  }, [move, applyBookMode, loadNeeds]);

  useEffect(() => {
    setView(localStorage.getItem("view") || "book");
    setReadPictures(picturesWanted());
    speaker.setPictures(picturesWanted());
  }, [speaker]);
  useEffect(() => {
    if (!section?.id) return undefined;
    let gone = false;
    loadLayout(section.id).then((l) => !gone && setLayout({ ...l, sectionId: section.id })).catch(() => {});
    return () => { gone = true; };
  }, [section?.id]);

  // Fetched again for each section and phase: opened sections and new explanations give better lengths.
  useEffect(() => {
    if (!position?.bookId) return undefined;
    let gone = false;
    loadEstimate(position.bookId).then((d) => !gone && setSizes({ ...d, bookId: position.bookId })).catch(() => {});
    return () => { gone = true; };
  }, [position?.bookId, position?.phase, section?.id]);

  const speed = position && (position.phase === "READING" ? settings?.reading_speed : settings?.explaining_speed);
  useEffect(() => { if (speed) speaker.setRate(speed); }, [speed, speaker]);

  const line = sentences[position?.sentence];
  useStudyClock({
    started, mode, sectionId: position?.sectionId, phase: position?.phase, sentence: position?.sentence,
    talk: TALK_KINDS[position?.phase], opened: messages.length > 0, playing: speaker.playing,
    waiting: Boolean(speaker.preparing) || speaker.picture === "looking", busy,
    audioSeconds: line && sizes && speed ? line.text.length / sizes.letters_per_second / speed : 0,
  }, (record) => {
    setSizes((d) => d && addPace(d, record));
    savePace(record);
  });
  useEffect(() => { currentLine.current?.scrollIntoView({ block: "center", behavior: "smooth" }); },
    [position?.sentence, position?.phase]);

  // The section's sentences, with each picture ready to be fetched when the reading gets there.
  const withPictures = useCallback((data) => data.sentences.map((s) => {
    if (s.picture === undefined) return s;
    const key = `${data.id}:${s.picture}`;
    const picture = () => {
      if (!described.current.has(key)) {
        described.current.set(key, loadPicture(data.id, s.picture).catch((e) => {
          described.current.delete(key); // try again next time
          throw e;
        }));
      }
      return described.current.get(key);
    };
    return { ...s, picture };
  }), []);

  // Describe a section's pictures ahead of the voice, one at a time.
  const describeAhead = useCallback(async (list, stale) => {
    for (const s of list) {
      if (stale() || !picturesWanted()) return;
      if (s.picture) await s.picture().catch(() => {});
    }
  }, []);

  // ---------- moving through the phases ----------
  const enter = useCallback(async (wanted) => {
    const switchBook = (position) => {
      if (!position || position.bookId === modeBook.current) return;
      applyBookMode(libraryRef.current.books.find((b) => b.id === position.bookId));
      setNeeds([]);
      if (modeRef.current === "full") loadNeeds(position.bookId);
    };
    switchBook(wanted); // a new book starts in its own default mode
    const target = fitToMode(libraryRef.current.books, wanted, modeRef.current);
    switchBook(target);
    const mine = ++entry.current;
    const stale = () => mine !== entry.current;
    speaker.stop();
    saved.current = null;
    answering.current = false;
    setError("");
    setAnswer(null);
    setStatus("");
    setBusy(false);
    if (!target) {
      setDone(true);
      return;
    }
    move(target);
    const next = () => {
      if (!stale()) enter(advance(libraryRef.current.books, positionRef.current, modeRef.current));
    };
    try {
      const data = await loadSection(target.sectionId);
      if (stale()) return;
      setSection(data);
      const depth = settingsRef.current.depth;
      const onIndex = (i) => move({ ...positionRef.current, sentence: i });

      if (target.phase === "READING") {
        setMessages([]);
        const list = withPictures(data);
        setSentences(list);
        describeAhead(list, stale);
        const explain = modeRef.current === "full";
        request(`/sections/${target.sectionId}/buffer`, { method: "POST", json: { depth, explain } }).catch(() => {});
        speaker.setRate(settingsRef.current.reading_speed);
        speaker.play(list, target.sentence, { onIndex, onDone: next, gate: true });
      } else if (target.phase === "EXPLAINING") {
        setSentences([]);
        setStatus("Preparing the explanation…");
        const list = await loadExplanation(target.sectionId, depth);
        if (stale()) return;
        setStatus("");
        setSentences(list);
        speaker.setRate(settingsRef.current.explaining_speed);
        speaker.play(list, target.sentence, { onIndex, onDone: next, gate: true });
      } else {
        setSentences([]);
        setMessages([]);
        setStatus("Thinking of a question…");
        setBusy(true);
        const reply = await request("/conversation", {
          method: "POST",
          json: { kind: TALK_KINDS[target.phase], book_id: target.bookId, chapter_id: target.chapterId,
            section_id: target.sectionId },
        });
        if (stale()) return;
        setBusy(false);
        setStatus("");
        setMessages([{ role: "assistant", text: reply.text }]);
        speaker.setRate(settingsRef.current.explaining_speed);
        speaker.play(reply.sentences);
      }
    } catch (e) {
      if (stale()) return;
      setBusy(false);
      setStatus("");
      // Conversations need the internet: when offline, carry on to the next section.
      if (e instanceof Offline && TALK_KINDS[target.phase]) {
        setStatus("Offline: skipping the conversation.");
        next();
      } else setError(e.message);
    }
  }, [move, speaker, applyBookMode, loadNeeds, withPictures, describeAhead]);

  const continueOn = useCallback(() => {
    const now = positionRef.current;
    if (now.phase === "CHAPTER_CONVERSATION") {
      request(`/chapters/${now.chapterId}/summary?refresh=true`, { method: "POST" }).catch(() => {});
    }
    enter(advance(libraryRef.current.books, now, modeRef.current));
  }, [enter]);

  function start() {
    setStarted(true);
    enter(positionRef.current);
  }

  function switchMode(next) {
    const now = positionRef.current;
    if (answering.current) carryOn();
    modeRef.current = next;
    setMode(next);
    sessionStorage.setItem(`mode-${now.bookId}`, next);
    if (next === "full") loadNeeds(now.bookId);
    else setNeeds([]);
    if (!started) {
      const fitted = fitToMode(libraryRef.current.books, now, next);
      if (fitted && fitted !== now) {
        move(fitted);
        loadSection(fitted.sectionId).then(setSection).catch((e) => setError(e.message));
      }
    } else if (next !== "full" && TALK_KINDS[now.phase]) {
      enter(now); // leaves the conversation
    } else {
      // Start or stop writing explanations ahead.
      request(`/sections/${now.sectionId}/buffer`, {
        method: "POST", json: { depth: settingsRef.current.depth, explain: next === "full" },
      }).catch(() => {});
    }
  }

  async function makeDefault() {
    const { bookId } = positionRef.current;
    const books = libraryRef.current.books.map((b) => (b.id === bookId ? { ...b, mode } : b));
    libraryRef.current = { ...libraryRef.current, books };
    setLibrary(libraryRef.current);
    await saveBookMode(bookId, mode).catch((e) => setError(e.message));
  }

  async function explainNeed(item) {
    pauseForQuestion();
    const mine = entry.current;
    setBusy(true);
    setStatus("Writing an explanation…");
    try {
      const reply = await request(`/needs/${item.id}/explain`, { method: "POST" });
      if (mine !== entry.current) return;
      setStatus("");
      setNeeds((list) => list.filter((n) => n.id !== item.id));
      setAnswer({ question: item.detail, text: reply.text });
      answering.current = true;
      speaker.play(reply.sentences, 0, { onDone: carryOn });
    } catch (e) {
      if (mine !== entry.current) return;
      setStatus("");
      setError(e.message);
    } finally {
      if (mine === entry.current) setBusy(false);
    }
  }

  function dismissNeed(item) {
    setNeeds((list) => list.filter((n) => n.id !== item.id));
    request(`/needs/${item.id}`, { method: "DELETE" }).catch(() => {});
  }

  const skipToExplanation = () => enter({ ...positionRef.current, phase: "EXPLAINING", sentence: 0 });
  const talking = position && TALK_KINDS[position.phase];

  function updateSettings(changes) {
    const oldGender = settingsRef.current.voice_gender || "female";
    const next = { ...settingsRef.current, ...changes };
    settingsRef.current = next;
    setSettings(next);
    saveSettings(changes).then(async () => {
      if (changes.voice_gender && changes.voice_gender !== oldGender) {
        await Promise.all([store.clear("sections"), store.clear("audio")]);
        if (positionRef.current) enter(positionRef.current);
      }
    }).catch((e) => setError(e.message));
  }

  function adjustSpeed(step) {
    const key = positionRef.current.phase === "READING" ? "reading_speed" : "explaining_speed";
    updateSettings({ [key]: changeSpeed(settingsRef.current[key], step) });
  }

  // ---------- questions ----------
  function pauseForQuestion() {
    // Remember the reading position, but never replace it with the position inside an answer.
    if (!answering.current) saved.current = speaker.snapshot();
    speaker.pause();
  }

  function carryOn() {
    setAnswer(null);
    answering.current = false;
    const back = saved.current;
    saved.current = null;
    if (talking) return;
    if (back) speaker.play(back.items, back.index, back);
    else speaker.resume();
  }

  function runCommand(command) {
    if (command === "slower" || command === "faster") {
      adjustSpeed(command === "slower" ? -0.25 : 0.25);
      carryOn();
    } else if (command === "skip") {
      if (positionRef.current.phase === "READING") skipToExplanation();
      else continueOn();
    } else if (talking) continueOn();
    else carryOn();
  }

  async function queueQuestion(extra) {
    const now = positionRef.current;
    await store.put("queue", {
      type: "question", audio: extra.audio,
      body: { section_id: now.sectionId, sentence: now.sentence, phase: now.phase.toLowerCase(),
        depth: settingsRef.current.depth, mode: modeRef.current, question: extra.question || "" },
    });
    setStatus("Question saved. It will be answered when you are back online.");
    carryOn();
  }

  async function handleText(text) {
    pauseForQuestion();
    // Just read has no question box, so nothing typed or spoken can reach the AI there.
    if (modeRef.current === "read") return;
    const command = parseCommand(text);
    if (command) return runCommand(command);
    const mine = entry.current;
    const now = positionRef.current;
    setBusy(true);
    setError("");
    try {
      if (talking) {
        setMessages((m) => [...m, { role: "user", text }]);
        const reply = await request("/conversation", {
          method: "POST",
          json: { kind: TALK_KINDS[now.phase], book_id: now.bookId, chapter_id: now.chapterId,
            section_id: now.sectionId, message: text },
        });
        if (mine !== entry.current) return;
        setMessages((m) => [...m, { role: "assistant", text: reply.text }]);
        speaker.play(reply.sentences);
      } else {
        setStatus("Thinking…");
        const reply = await request("/ask", {
          method: "POST",
          json: { section_id: now.sectionId, sentence: now.sentence, phase: now.phase.toLowerCase(),
            depth: settingsRef.current.depth, mode: modeRef.current, question: text },
        });
        if (mine !== entry.current) return;
        setStatus("");
        setAnswer({ question: text, text: reply.text });
        answering.current = true;
        speaker.play(reply.sentences, 0, { onDone: carryOn });
      }
    } catch (e) {
      if (mine !== entry.current) return;
      setStatus("");
      if (e instanceof Offline && !talking) await queueQuestion({ question: text });
      else setError(e.message);
    } finally {
      if (mine === entry.current) setBusy(false);
    }
  }

  async function handleRecording(blob) {
    setBusy(true);
    setStatus("Listening to your question…");
    try {
      const text = await transcribe(blob);
      setStatus("");
      setBusy(false);
      if (text) await handleText(text);
      else carryOn();
    } catch (e) {
      setBusy(false);
      setStatus("");
      if (e instanceof Offline && !talking) await queueQuestion({ audio: blob });
      else setError(e.message);
    }
  }

  async function didNotGetThat() {
    const now = positionRef.current;
    const body = { section_id: now.sectionId, sentence: now.sentence, phase: now.phase.toLowerCase(),
      depth: settingsRef.current.depth, mode: modeRef.current };
    setStatus(modeRef.current === "full" ? "Noted. The tutor will spend more time on this."
      : "Added to “Needs explaining”. It is offered in Full tutor mode.");
    try {
      await request("/struggle", { method: "POST", json: body });
    } catch {
      await store.put("queue", { type: "struggle", body });
    }
  }

  // ---------- screen ----------
  if (!position || !settings) {
    return <main>{error ? <p className="error">{error}</p> : <p>Loading…</p>}<a className="button" href="/">Library</a></main>;
  }
  const book = library.books.find((b) => b.id === position.bookId);
  const chapter = book.chapters.find((c) => c.id === position.chapterId);
  const speedKey = position.phase === "READING" ? "reading_speed" : "explaining_speed";
  const playingAnswer = Boolean(answer);
  const hasPages = Boolean(layout?.pages.length && layout.page_count) && !talking;
  const samePages = layout?.sectionId === position.sectionId; // false for a moment between sections
  const showBook = hasPages && view === "book";
  // In the explanation the book stays open at the end of the section: the voice is no longer in it.
  const bookSentence = !samePages ? null
    : position.phase === "READING" ? position.sentence : layout.sentences.length;

  // How much of this reading or explanation is already heard, by length.
  const lines = sentences.length ? sentences : position.phase === "READING" ? section?.sentences || [] : [];
  const letters = (list) => list.reduce((sum, s) => sum + s.text.length, 0);
  const left = sizes?.bookId === book.id && timeLeft(book, sizes, position, {
    mode, depth: settings.depth, readingSpeed: settings.reading_speed, explainingSpeed: settings.explaining_speed,
    done: !talking && section?.id === position.sectionId && lines.length
      ? letters(lines.slice(0, position.sentence)) / letters(lines) : 0,
  });
  const chapterLeft = left && book.chapters.length > 1 && left.chapters[0];
  const plan = left && book.goal && book.chapters.length > 1 &&
    goalPlan(book.goal, { total: book.chapters.length, done: chaptersDone(book, position), left });

  function choosePictures(wanted) {
    localStorage.setItem("pictures", wanted ? "read" : "skip");
    setReadPictures(wanted);
    speaker.setPictures(wanted);
    if (wanted) describeAhead(sentences, () => false);
  }

  function chooseView(next) {
    setView(next);
    localStorage.setItem("view", next);
  }

  if (done) {
    return <main><h1>You have finished your library.</h1><a className="button" href="/">Back to the library</a></main>;
  }

  return (
    <main className="player">
      <div className="head">
      <header>
        <a className="back" href={`/book?id=${book.id}`}>Back to contents</a>
        <h1>{section?.title}</h1>
        <p className="muted small">{chapter.title} · <strong>{PHASE_NAMES[position.phase]}</strong></p>
        {left && (
          <p className="timeleft" title={sizes.totals[mode]?.covered >= ENOUGH
            ? "Based on your speed and your own pace so far."
            : "Based on your speed and a starting guess. It adjusts as you study."}>
            {chapterLeft && <>Chapter: <strong>{inWords(chapterLeft.seconds)}</strong> left<br /></>}
            Book: <strong>{inWords(left.book)}</strong> left
            {plan && <><br />{goalLine(plan)}</>}
          </p>
        )}
      </header>
      </div>

      <div className="stage">
      {showBook && (
        <BookView key={position.bookId} layout={layout} current={bookSentence} playing={speaker.playing}
          onToggle={started && !playingAnswer ? (speaker.playing ? speaker.pause : speaker.resume) : undefined}
          onSkipPicture={speaker.picture ? speaker.skipPicture : undefined}
          onJump={(i) => started && position.phase === "READING" && !answering.current && speaker.jump(i)} />
      )}
      {!showBook && <div className="text">
        {(position.phase === "EXPLAINING" || (mode !== "full" && position.phase === "READING")) && section?.figures.map((f) => (
          <figure key={f.url}><StoredImage url={f.url} alt={f.label} /><figcaption>{f.caption || f.label}</figcaption></figure>
        ))}
        {!talking && (started ? sentences : section?.sentences || []).map((s, i) => (
          <span key={i} ref={i === position.sentence ? currentLine : null}
            className={i === position.sentence && started ? "sentence current" : "sentence"}
            onClick={() => started && !answering.current && speaker.jump(i)}>{s.text} </span>
        ))}
        {talking && messages.map((m, i) => <p key={i} className={`message ${m.role}`}>{m.text}</p>)}
      </div>}
      </div>

      <div className="controls">
        {mode === "full" && started && needs.length > 0 && !answer && (
          <details className="needs">
            <summary>Needs explaining ({needs.length})</summary>
            <ul>
              {needs.map((item) => (
                <li key={item.id}>
                  <p className="muted">{item.section}</p>
                  <p>{item.detail}</p>
                  <div className="row">
                    <button disabled={busy} onClick={() => explainNeed(item)}>Explain it</button>
                    <button onClick={() => dismissNeed(item)}>Remove</button>
                  </div>
                </li>
              ))}
            </ul>
          </details>
        )}
        {answer && (
          <div className="answer">
            <p className="muted">{answer.question}</p>
            <p>{answer.text}</p>
            <button onClick={carryOn}>Back to the {position.phase === "READING" ? "reading" : "explanation"}</button>
          </div>
        )}
        {status && <p className="status" role="status">{status}</p>}
        {speaker.preparing && (
          <p className="status" role="status">
            Preparing audio so it plays without stopping: {speaker.preparing.ready} of {speaker.preparing.total}{" "}
            sentences ready, about {speaker.preparing.wait < 90 ? `${Math.ceil(speaker.preparing.wait)} seconds`
              : `${Math.ceil(speaker.preparing.wait / 60)} minutes`} to go.{" "}
            <button onClick={speaker.startNow}>Start now (may pause)</button>
          </p>
        )}
        {(error || speaker.problem) && <p className="error" role="alert">{error || speaker.problem}{" "}
          <button onClick={() => (error ? enter(positionRef.current) : speaker.resume())}>Try again</button></p>}

        {!started && <button className="primary big" onClick={start}>
          {position.sentence > 0 || position.phase !== "READING" ? "Resume" : "Start"}
        </button>}

        {started && <>
          {!talking && !playingAnswer && (
            <div className="transport">
              <button aria-label="Previous sentence" title="Previous sentence"
                onClick={() => speaker.jump(position.sentence - 1)}>Previous</button>
              <button className="primary" onClick={speaker.playing ? speaker.pause : speaker.resume}>
                {speaker.playing ? "Pause" : "Play"}
              </button>
              <button aria-label="Next sentence" title="Next sentence"
                onClick={() => speaker.jump(position.sentence + 1)}>Next</button>
            </div>
          )}
          {speaker.picture && !talking && !playingAnswer && (
            <div className="picture-note">
              <span role="status">
                {speaker.picture === "looking" ? "Looking at the picture…" : "Describing the picture"}
              </span>
              <button className="primary" onClick={speaker.skipPicture}>Skip picture</button>
            </div>
          )}
          {speaker.missed && <p className="status">A picture could not be described, so it was skipped.</p>}
          <div className="pair">
            {!talking && !playingAnswer && <button onClick={didNotGetThat}>I didn&apos;t get that</button>}
            {position.phase === "READING" && <button onClick={skipToExplanation}>
              {mode === "full" ? "Skip to explanation" : "Explain this section"}
            </button>}
            {position.phase !== "READING" &&
              <button className={talking ? "primary" : ""} onClick={continueOn}>
                {position.phase === "BOOK_REVIEW" ? "Skip to next book" : "Continue"}
              </button>}
          </div>
          {mode !== "read" && <AskBar busy={busy} onStart={pauseForQuestion} onRecording={handleRecording}
            onText={handleText} onCancel={carryOn}
            placeholder={talking ? "Type your answer or question" : "Type a question"} />}
        </>}

        <label className="speed">
          <span>Speed ({position.phase === "READING" ? "reading" : "explaining"})</span>
          <strong>{settings[speedKey].toFixed(2)}×</strong>
          <input type="range" min="0.5" max="2" step="0.05" value={settings[speedKey]}
            onChange={(e) => updateSettings({ [speedKey]: Number(e.target.value) })} />
        </label>

        <div className="voice-toggle" role="group" aria-label="Voice gender">
          <span>Voice</span>
          <div className="modes">
            <button type="button"
              className={(settings.voice_gender || "female") === "female" ? "primary" : ""}
              aria-pressed={(settings.voice_gender || "female") === "female"}
              onClick={() => updateSettings({ voice_gender: "female" })}>Female</button>
            <button type="button"
              className={settings.voice_gender === "male" ? "primary" : ""}
              aria-pressed={settings.voice_gender === "male"}
              onClick={() => updateSettings({ voice_gender: "male" })}>Male</button>
          </div>
        </div>

        <details className="options">
          <summary>Options <span className="muted">· {MODES[mode]}</span></summary>
          <p className="muted small">Study mode</p>
          <div className="modes" role="group" aria-label="Study mode">
            {Object.entries(MODES).map(([key, name]) => (
              <button key={key} className={key === mode ? "primary" : ""} aria-pressed={key === mode}
                onClick={() => key !== mode && switchMode(key)}>{name}</button>
            ))}
          </div>
          {mode !== (book.mode || "full") &&
            <button className="link" onClick={makeDefault}>Make “{MODES[mode]}” the default for this book</button>}
          {hasPages && <>
            <p className="muted small">View</p>
            <div className="modes" role="group" aria-label="View">
              <button className={view === "book" ? "primary" : ""} onClick={() => chooseView("book")}>Book pages</button>
              <button className={view === "text" ? "primary" : ""} onClick={() => chooseView("text")}>
                {position.phase === "EXPLAINING" ? "Explanation text" : "Plain text"}
              </button>
            </div>
          </>}
          <p className="muted small">Pictures</p>
          <div className="modes" role="group" aria-label="Pictures">
            <button className={readPictures ? "primary" : ""} aria-pressed={readPictures}
              onClick={() => choosePictures(true)}>Read aloud</button>
            <button className={readPictures ? "" : "primary"} aria-pressed={!readPictures}
              onClick={() => choosePictures(false)}>Skip</button>
          </div>
          <label className="row small">Explanation depth
            <select value={settings.depth} onChange={(e) => updateSettings({ depth: e.target.value })}>
              <option value="quick">quick</option><option value="normal">normal</option><option value="deep">deep</option>
            </select>
          </label>
        </details>
      </div>
    </main>
  );
}
