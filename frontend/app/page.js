"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { Offline, flushQueue, loadEstimate, loadLibrary, request } from "@/lib/api";
import { goalPlan, inCalendar, inWords, overview } from "@/lib/estimate";
import * as store from "@/lib/store";
import { useSpeaker } from "@/lib/useSpeaker";
import AppShell from "@/components/AppShell";

export default function Library() {
  const [library, setLibrary] = useState(null);
  const [answers, setAnswers] = useState([]);
  const [path, setPath] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const speaker = useSpeaker();
  const [sizes, setSizes] = useState({}); // by book id, for the "time left" lines

  const retry = useRef(null);
  useEffect(() => () => clearTimeout(retry.current), []);

  const refresh = useCallback(async () => {
    try {
      setLibrary(await loadLibrary());
      setError("");
      setAnswers(await store.values("answers"));
    } catch (e) {
      setError(e.message);
      if (e instanceof Offline) retry.current = setTimeout(refresh, 15000);
    }
  }, []);

  useEffect(() => {
    const sync = () => flushQueue().then(refresh);
    refresh().then(sync);
    window.addEventListener("online", sync);
    return () => window.removeEventListener("online", sync);
  }, [refresh]);

  // Showing the saved library: keep trying until the server answers.
  useEffect(() => {
    if (!library?.offline) return;
    const timer = setTimeout(refresh, 15000);
    return () => clearTimeout(timer);
  }, [library, refresh]);

  const ids = library?.books.map((b) => b.id).join();
  useEffect(() => {
    ids?.split(",").filter(Boolean).forEach((id) =>
      loadEstimate(Number(id)).then((data) => setSizes((all) => ({ ...all, [id]: data }))).catch(() => {}));
  }, [ids]);

  function timeLines(book) {
    const { done, left } = overview(book, sizes[book.id], library.settings);
    if (!left) return null;
    const plan = book.goal && book.chapters.length > 1 &&
      goalPlan(book.goal, { total: book.chapters.length, done, left });
    return (
      <p className="timeleft">
        {book.chapters.length > 1 && left.chapters[0] &&
          <>Chapter: <strong>{inWords(left.chapters[0].seconds)}</strong> left · </>}
        Book: <strong>{inWords(left.book)}</strong> left
        {plan && !plan.finished && <><br />Goal: finish by {inCalendar(plan.finish)}</>}
      </p>
    );
  }

  async function act(label, work) {
    setBusy(label);
    setError("");
    try {
      await work();
      await refresh();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy("");
    }
  }

  function upload(event) {
    const file = event.target.files[0];
    event.target.value = "";
    if (!file) return;
    const form = new FormData();
    form.append("file", file);
    act("Adding the book…", () => request("/books", { method: "POST", form }));
  }

  const addPath = (event) => {
    event.preventDefault();
    act("Adding the book…", async () => {
      await request("/books/from-path", { method: "POST", json: { path } });
      setPath("");
    });
  };

  function reorder(index, step) {
    const ids = library.books.map((b) => b.id);
    [ids[index], ids[index + step]] = [ids[index + step], ids[index]];
    act("Saving the order…", () => request("/library/order", { method: "PUT", json: { ids } }));
  }

  const books = library?.books || [];
  return (
    <AppShell active="library">
    <main className="library-page">
      <h1>My library</h1>
      <nav className="row">
        <a className="button" href="/collaboration">Shared books and discussions</a>
      </nav>
      {library?.offline && <p className="status">{navigator.onLine
        ? "The reading server is not answering, so this is the saved library. Trying again…"
        : "Offline: showing the saved library."}</p>}
      {!library && !error && <p className="status" role="status">
        Connecting to the reading server. This can take a minute if it has been asleep.</p>}
      {error && <p className="error" role="alert">{error}</p>}
      {busy && <p className="status" role="status">{busy}</p>}

      <ol className="books">
        {books.map((book, i) => (
          <li key={book.id}>
            <a className="title" href={`/book?id=${book.id}`}>{book.title}</a>
            {timeLines(book)}
            <div className="row">
              <a className="button primary" href={`/study?book=${book.id}`}>{book.progress ? "Continue" : "Study"}</a>
              <button disabled={i === 0 || Boolean(busy)} onClick={() => reorder(i, -1)} >Move up</button>
              <button disabled={i === books.length - 1 || Boolean(busy)} onClick={() => reorder(i, 1)}>Move down</button>
              <button disabled={Boolean(busy)} onClick={() =>
                window.confirm(`Remove "${book.title}" and its saved progress?`) &&
                act("Removing…", () => request(`/books/${book.id}`, { method: "DELETE" }))}>Remove</button>
            </div>
          </li>
        ))}
      </ol>
      {library && !books.length && <p>No books yet. Add your first PDF below.</p>}

      <section>
        <h2>Add a book</h2>
        <label className="button">Choose a PDF
          <input type="file" accept="application/pdf" onChange={upload} disabled={Boolean(busy)} hidden />
        </label>
        <form onSubmit={addPath} className="row">
          <input value={path} onChange={(e) => setPath(e.target.value)}
            placeholder="…or paste the file path on the server computer" aria-label="File path" />
          <button disabled={!path.trim() || Boolean(busy)}>Add</button>
        </form>
      </section>

      {answers.length > 0 && (
        <section>
          <h2>Answers to your offline questions</h2>
          {answers.map((a, i) => (
            <div key={i} className="answer">
              <p className="muted">{a.question}</p>
              <p>{a.answer}</p>
              <button onClick={() => speaker.play(a.sentences)}>Listen</button>
            </div>
          ))}
          <button onClick={() => { speaker.stop(); store.clear("answers").then(refresh); }}>Clear answers</button>
        </section>
      )}
    </main>
    </AppShell>
  );
}
