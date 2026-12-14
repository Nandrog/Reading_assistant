"use client";

import { useEffect, useState } from "react";
import AppShell from "@/components/AppShell";
import { readJson } from "@/lib/readJson";
import { loadLibrary } from "@/lib/api";

export default function SummariesPage() {
  const [summaries, setSummaries] = useState([]);
  const [title, setTitle] = useState("");
  const [bookTitle, setBookTitle] = useState("");
  const [chapter, setChapter] = useState("");
  const [section, setSection] = useState("");
  const [text, setText] = useState("");
  const [content, setContent] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [libraryBooks, setLibraryBooks] = useState([]);

  async function api(path, options) {
    const response = await fetch(path, {
      ...options,
      headers: options?.body ? { "Content-Type": "application/json" } : undefined,
    });
    const data = await readJson(response);
    if (!response.ok) throw new Error(data.detail || "Request failed.");
    return data;
  }

  async function load() {
    try {
      const data = await api("/api/summaries");
      setSummaries(data.summaries);
    } catch (caught) {
      if (caught.message === "Sign in required.") window.location.href = "/auth";
      else setError(caught.message);
    }
  }

  useEffect(() => { load(); }, []);
  useEffect(() => {
    loadLibrary()
      .then((library) => setLibraryBooks(library.books || []))
      .catch(() => setLibraryBooks([]));
  }, []);

  async function generate(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const data = await api("/api/summaries/generate", {
        method: "POST",
        body: JSON.stringify({ text }),
      });
      setContent(data.content);
    } catch (caught) {
      setError(caught.message);
    } finally {
      setBusy(false);
    }
  }

  async function save(source = "manual") {
    if (!title.trim() || !content.trim()) {
      setError("Give the summary a title and add summary content.");
      return;
    }
    try {
      await api("/api/summaries", {
        method: "POST",
        body: JSON.stringify({ title, bookTitle, chapter, section, content, source }),
      });
      setTitle("");
      setBookTitle("");
      setChapter("");
      setSection("");
      setText("");
      setContent("");
      await load();
    } catch (caught) {
      setError(caught.message);
    }
  }

  function download(summary) {
    const body = [
      summary.title,
      `Book: ${summary.bookTitle}`,
      summary.chapter ? `Chapter: ${summary.chapter}` : "",
      summary.section ? `Section: ${summary.section}` : "",
      "",
      summary.content,
    ].filter((line) => line !== "").join("\n");
    const url = URL.createObjectURL(new Blob([body], { type: "text/plain;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `${summary.title.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").toLowerCase() || "summary"}.txt`;
    link.click();
    URL.revokeObjectURL(url);
  }

  return (
    <AppShell active="summaries">
      <main className="content-page summaries-page">
        <div className="page-heading">
          <div>
            <p className="eyebrow">Notebook</p>
            <h1>My Summaries</h1>
          </div>
        </div>
        {error && <p className="auth-alert error" role="alert">{error}</p>}
        <section className="summary-composer">
          <div className="summary-fields">
            <label><span>Summary title</span><input value={title} onChange={(event) => setTitle(event.target.value)}
              placeholder="What did you learn?" /></label>
            <label><span>Book</span>
              <select value={bookTitle} onChange={(event) => setBookTitle(event.target.value)} required>
                <option value="">Choose a book</option>
                {libraryBooks.map((book) => (
                  <option key={book.id} value={book.title}>{book.title}</option>
                ))}
                <option value="Other">Other / not in my library</option>
              </select>
            </label>
            <div className="summary-location">
              <label><span>Chapter</span><input value={chapter} onChange={(event) => setChapter(event.target.value)}
                placeholder="Chapter" /></label>
              <label><span>Section</span><input value={section} onChange={(event) => setSection(event.target.value)}
                placeholder="Section" /></label>
            </div>
          </div>
          <form onSubmit={generate} className="ai-summary">
            <label><span>Chapter or section text</span>
              <textarea value={text} onChange={(event) => setText(event.target.value)}
                placeholder="Paste text to let Read It create a study summary…" maxLength={20000} />
            </label>
            <button type="submit" className="secondary-button" disabled={busy || !text.trim()}>
              {busy ? "Creating summary…" : "Create with AI"}
            </button>
          </form>
          <label className="saved-summary-input"><span>Summary</span>
            <textarea value={content} onChange={(event) => setContent(event.target.value)}
              placeholder="Write your own summary or edit the AI result…" />
          </label>
          <button className="primary" type="button" onClick={() => save(content ? "ai" : "manual")}>
            Save summary
          </button>
        </section>

        <section className="summary-library">
          <h2>Saved summaries</h2>
          {summaries.length === 0 && <p className="muted">Your saved summaries will appear here.</p>}
          <div className="summary-grid">
            {summaries.map((summary) => (
              <article className="summary-card" key={summary.id}>
                <div>
                  <span className="source-badge">{summary.source === "ai" ? "AI" : "Personal"}</span>
                  <h3>{summary.title}</h3>
                  <p className="muted">{summary.bookTitle}{summary.chapter ? ` · ${summary.chapter}` : ""}</p>
                </div>
                <p className="summary-preview">{summary.content}</p>
                <button type="button" onClick={() => download(summary)}>Download .txt</button>
              </article>
            ))}
          </div>
        </section>
      </main>
    </AppShell>
  );
}
