"use client";
import { useEffect, useState } from "react";
import Goal from "@/components/Goal";
import { downloadSection, loadEstimate, loadLibrary, request, saveBookMode, saveGoal } from "@/lib/api";
import { inWords, overview } from "@/lib/estimate";
import { MODES } from "@/lib/flow";
import * as store from "@/lib/store";
import { useSpeaker } from "@/lib/useSpeaker";

export default function Book() {
  const [library, setLibrary] = useState(null);
  const [bookId, setBookId] = useState(0);
  const [downloaded, setDownloaded] = useState(new Set());
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [downloading, setDownloading] = useState(false);
  const speaker = useSpeaker();
  const [sizes, setSizes] = useState(null); // for the "time left" estimate

  useEffect(() => {
    const id = Number(new URLSearchParams(window.location.search).get("id"));
    setBookId(id);
    loadLibrary().then(setLibrary).catch((e) => setError(e.message));
    loadEstimate(id).then(setSizes).catch(() => {});
    store.keys("sections").then((k) => setDownloaded(new Set(k)));
  }, []);

  const book = library?.books.find((b) => b.id === bookId);
  if (!book) return <main><p className={error ? "error" : ""}>{error || "Loading…"}</p><a className="button" href="/">Library</a></main>;
  const all = book.chapters.flatMap((c) => c.sections);
  const here = Math.max(0, all.findIndex((s) => s.id === book.progress?.section_id));

  const { done, left } = overview(book, sizes, library.settings);
  const chapterLeft = (id) => book.chapters.length > 1 && left && left.chapters.find((c) => c.id === id);

  async function download(sections) {
    setDownloading(true);
    setError("");
    try {
      await navigator.storage?.persist?.(); // ask the browser not to delete downloads
      for (let i = 0; i < sections.length; i++) {
        const label = `Downloading ${i + 1} of ${sections.length}: ${sections[i].title}`;
        setStatus(label);
        await downloadSection(sections[i].id, library.settings.depth, (book.mode || "full") === "full",
          (step) => setStatus(`${label} (${step})`));
        setDownloaded(new Set(await store.keys("sections")));
      }
      setStatus("Downloaded. You can listen without internet.");
    } catch (e) {
      setStatus("");
      setError(e.message);
    } finally {
      setDownloading(false);
    }
  }

  async function changeMode(mode) {
    setLibrary({ ...library, books: library.books.map((b) => (b.id === bookId ? { ...b, mode } : b)) });
    sessionStorage.removeItem(`mode-${bookId}`); // the new default applies straight away
    await saveBookMode(bookId, mode).catch((e) => setError(e.message));
  }

  async function changeGoal(goal) {
    setLibrary({ ...library, books: library.books.map((b) => (b.id === bookId ? { ...b, goal } : b)) });
    await saveGoal(bookId, goal).catch((e) => setError(e.message));
  }

  async function removeDownloads() {
    await store.clear("sections");
    await store.clear("audio");
    setDownloaded(new Set());
    setStatus("Downloads removed.");
  }

  async function playSummary(chapterId) {
    setError("");
    setStatus("Preparing the summary…");
    try {
      const summary = await request(`/chapters/${chapterId}/summary`, { method: "POST" });
      setStatus("Playing the chapter summary.");
      speaker.setRate(library.settings.explaining_speed);
      speaker.play(summary.sentences, 0, { onDone: () => setStatus("") });
    } catch (e) {
      setStatus("");
      setError(e.message);
    }
  }

  return (
    <main>
      <a className="button" href="/">Back to the library</a>
      <h1>{book.title}</h1>
      {left && <p className="timeleft">Time left in this book: <strong>{inWords(left.book)}</strong></p>}
      <Goal book={book} done={done} left={left} onChange={changeGoal} />
      <label className="row">Default mode
        <select value={book.mode || "full"} onChange={(e) => changeMode(e.target.value)}>
          {Object.entries(MODES).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
        </select>
      </label>
      <p className="muted">{(book.mode || "full") === "full"
        ? "Downloads include explanations."
        : "Downloads contain the reading only, so they use no AI."}</p>
      <div className="row">
        <a className="button primary" href={`/study?book=${book.id}`}>{book.progress ? "Continue" : "Study"}</a>
        <button disabled={downloading} onClick={() => download(all.slice(here, here + 3))}>
          Download next 3 sections
        </button>
        <button disabled={downloading || !downloaded.size} onClick={removeDownloads}>Remove downloads</button>
        {speaker.playing && <button onClick={speaker.stop}>Stop audio</button>}
      </div>
      {status && <p className="status" role="status">{status}</p>}
      {error && <p className="error" role="alert">{error}</p>}

      {book.chapters.map((chapter) => (
        <details key={chapter.id} open={chapter.sections.some((s) => s.id === all[here]?.id)}>
          <summary>{chapter.title}
            {chapterLeft(chapter.id) && <span className="muted"> · {inWords(chapterLeft(chapter.id).seconds)} left</span>}
          </summary>
          <div className="row">
            <button disabled={downloading} onClick={() => download(chapter.sections)}>Download chapter</button>
            {Boolean(chapter.has_summary) &&
              <button onClick={() => playSummary(chapter.id)}>Listen to summary</button>}
          </div>
          <ul>
            {chapter.sections.map((s) => (
              <li key={s.id} className={s.id === book.progress?.section_id ? "current" : ""}>
                <a href={`/study?book=${book.id}&section=${s.id}`}>{s.title}</a>
                {downloaded.has(s.id) && <span className="muted"> · downloaded</span>}
              </li>
            ))}
          </ul>
        </details>
      ))}
    </main>
  );
}
