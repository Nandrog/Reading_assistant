"use client";
import { useCallback, useEffect, useState } from "react";
import { flushQueue, loadLibrary, request } from "@/lib/api";
import * as store from "@/lib/store";
import { useSpeaker } from "@/lib/useSpeaker";

export default function Library() {
  const [library, setLibrary] = useState(null);
  const [answers, setAnswers] = useState([]);
  const [path, setPath] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const speaker = useSpeaker();

  const refresh = useCallback(async () => {
    try {
      setLibrary(await loadLibrary());
      setAnswers(await store.values("answers"));
    } catch (e) {
      setError(e.message);
    }
  }, []);

  useEffect(() => {
    const sync = () => flushQueue().then(refresh);
    refresh().then(sync);
    window.addEventListener("online", sync);
    return () => window.removeEventListener("online", sync);
  }, [refresh]);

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
    <main>
      <h1>My library</h1>
      {library?.offline && <p className="status">Offline: showing the saved library.</p>}
      {error && <p className="error" role="alert">{error}</p>}
      {busy && <p className="status" role="status">{busy}</p>}

      <ol className="books">
        {books.map((book, i) => (
          <li key={book.id}>
            <a className="title" href={`/book?id=${book.id}`}>{book.title}</a>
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
  );
}
