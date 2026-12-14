"use client";

import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import AppShell from "@/components/AppShell";
import { readJson } from "@/lib/readJson";

export default function CollaborationPage() {
  const [books, setBooks] = useState([]);
  const [selectedId, setSelectedId] = useState("");
  const [book, setBook] = useState(null);
  const [title, setTitle] = useState("");
  const [shareEmail, setShareEmail] = useState("");
  const [shareRole, setShareRole] = useState("editor");
  const [taskTitle, setTaskTitle] = useState("");
  const [taskAssignee, setTaskAssignee] = useState("");
  const [comment, setComment] = useState("");
  const [message, setMessage] = useState("");
  const [profile, setProfile] = useState(null);
  const [summaryDrafts, setSummaryDrafts] = useState({});
  const [error, setError] = useState("");

  async function api(path, options) {
    const response = await fetch(path, {
      ...options,
      headers: options?.body ? { "Content-Type": "application/json" } : undefined,
    });
    const data = await readJson(response);
    if (!data) throw new Error("The server returned an unexpected response. Please try again.");
    if (!response.ok) throw new Error(data.detail || "Request failed.");
    return data;
  }

  async function loadBooks() {
    try {
      const data = await api("/api/collaboration/books");
      setBooks(data.books);
      if (!selectedId && data.books[0]) setSelectedId(data.books[0].id);
    } catch (caught) {
      if (caught.message === "Sign in required.") window.location.href = "/auth";
      else setError(caught.message);
    }
  }

  async function loadBook(bookId) {
    if (!bookId) return;
    try {
      const data = await api(`/api/collaboration/books/${bookId}`);
      setBook(data.book);
    } catch (caught) {
      setError(caught.message);
    }
  }

  useEffect(() => { loadBooks(); }, []);
  useEffect(() => {
    api("/api/profile").then((data) => setProfile(data.profile)).catch(() => {
      window.location.href = "/auth";
    });
  }, []);
  useEffect(() => { loadBook(selectedId); }, [selectedId]);

  useEffect(() => {
    if (!selectedId) return undefined;
    const supabase = createClient();
    const channel = supabase.channel(`collaboration-${selectedId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "Message", filter: `bookId=eq.${selectedId}` },
        () => loadBook(selectedId))
      .on("postgres_changes", { event: "*", schema: "public", table: "Comment", filter: `bookId=eq.${selectedId}` },
        () => loadBook(selectedId))
      .on("postgres_changes", { event: "*", schema: "public", table: "SummaryTask", filter: `bookId=eq.${selectedId}` },
        () => loadBook(selectedId))
      .subscribe();
    return () => supabase.removeChannel(channel);
  }, [selectedId]);

  async function createBook(event) {
    event.preventDefault();
    try {
      const data = await api("/api/collaboration/books", {
        method: "POST", body: JSON.stringify({ title }),
      });
      setTitle("");
      await loadBooks();
      setSelectedId(data.book.id);
    } catch (caught) {
      setError(caught.message);
    }
  }

  async function handleShare(event) {
    event.preventDefault();
    try {
      await api(`/api/collaboration/books/${selectedId}/share`, {
        method: "POST", body: JSON.stringify({ email: shareEmail, role: shareRole }),
      });
      setShareEmail("");
      await loadBook(selectedId);
    } catch (caught) {
      setError(caught.message);
    }
  }

  async function addTask(event) {
    event.preventDefault();
    try {
      await api(`/api/collaboration/books/${selectedId}/tasks`, {
        method: "POST", body: JSON.stringify({ title: taskTitle, assigneeId: taskAssignee || null }),
      });
      setTaskTitle("");
      setTaskAssignee("");
      await loadBook(selectedId);
    } catch (caught) {
      setError(caught.message);
    }
  }

  async function addComment(event) {
    event.preventDefault();
    try {
      await api(`/api/collaboration/books/${selectedId}/comments`, {
        method: "POST", body: JSON.stringify({ body: comment }),
      });
      setComment("");
    } catch (caught) {
      setError(caught.message);
    }
  }

  async function sendMessage(event) {
    event.preventDefault();
    try {
      await api(`/api/collaboration/books/${selectedId}/messages`, {
        method: "POST", body: JSON.stringify({ body: message }),
      });
      setMessage("");
    } catch (caught) {
      setError(caught.message);
    }
  }

  async function saveSummary(taskId) {
    try {
      await api(`/api/collaboration/books/${selectedId}/tasks/${taskId}/summary`, {
        method: "PUT",
        body: JSON.stringify({ content: summaryDrafts[taskId], status: "in_progress" }),
      });
      await loadBook(selectedId);
    } catch (caught) {
      setError(caught.message);
    }

    async function exportDiscussion() {
      try {
        await api(`/api/collaboration/books/${selectedId}/export-discussion`, {
          method: "POST",
          body: JSON.stringify({ title: `${book.title} discussion summary` }),
        });
        setError("");
        setComment("");
        window.alert("Discussion saved to the book summary.");
      } catch (caught) {
        setError(caught.message);
      }
    }
  }

  return (
    <AppShell active="discussions">
    <main className="content-page">
      <h1>Collaborate</h1>
      {error && <p className="error" role="alert">{error}</p>}
      <nav className="row">
        <a className="button" href="/">Library</a>
        <form action="/auth/signout" method="POST"><button>Sign out</button></form>
        {book && <button type="button" className="primary" onClick={exportDiscussion}>
          Store discussion as summary
        </button>}
      </nav>

      <form onSubmit={createBook} className="row">
        <input value={title} onChange={(event) => setTitle(event.target.value)}
          placeholder="New shared book title" required />
        <button>Create</button>
      </form>

      {books.length > 0 && (
        <label className="row small">Book
          <select value={selectedId} onChange={(event) => setSelectedId(event.target.value)}>
            {books.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}
          </select>
        </label>
      )}

      {book && (
        <>
          {book.role === "owner" && (
            <form onSubmit={handleShare} className="row">
              <input type="email" value={shareEmail} onChange={(event) => setShareEmail(event.target.value)}
                placeholder="Collaborator email" required />
              <select value={shareRole} onChange={(event) => setShareRole(event.target.value)}>
                <option value="editor">Editor</option>
                <option value="reader">Reader</option>
              </select>
              <button>Share</button>
            </form>
          )}

          <section>
            <h2>Summary tasks</h2>
            {book.role !== "reader" && (
              <form onSubmit={addTask} className="row">
                <input value={taskTitle} onChange={(event) => setTaskTitle(event.target.value)}
                  placeholder="Task, such as Chapter 2 summary" required />
                <select value={taskAssignee} onChange={(event) => setTaskAssignee(event.target.value)}>
                  <option value="">Unassigned</option>
                  {book.members.map((member) =>
                    <option key={member.userId} value={member.userId}>
                      {member.user.displayName || member.user.email}
                    </option>)}
                </select>
                <button>Assign task</button>
              </form>
            )}
            {book.tasks.map((task) => (
              <div key={task.id}>
                <p>{task.title} · {task.status} ·
                  {task.assignee?.displayName || task.assignee?.email || " Unassigned"}</p>
                {task.assigneeId === profile?.id && (
                  <div>
                    <textarea value={summaryDrafts[task.id] ??
                      task.summaries?.[0]?.content ?? ""}
                      onChange={(event) => setSummaryDrafts((drafts) =>
                        ({ ...drafts, [task.id]: event.target.value }))}
                      placeholder="Write this assigned summary" />
                    <button type="button" onClick={() => saveSummary(task.id)}>Save my summary</button>
                  </div>
                )}
              </div>
            ))}
          </section>

          <section>
            <h2>Discussion</h2>
            {book.comments.map((item) => (
              <p key={item.id}><strong>{item.author.displayName || item.author.email}:</strong> {item.body}</p>
            ))}
            <form onSubmit={addComment} className="row">
              <input value={comment} onChange={(event) => setComment(event.target.value)}
                placeholder="Add a book or section comment" required />
              <button>Comment</button>
            </form>
          </section>

          <section>
            <h2>Chat</h2>
            {book.messages.map((item) => (
              <p key={item.id}><strong>{item.sender.displayName || item.sender.email}:</strong> {item.body}</p>
            ))}
            <form onSubmit={sendMessage} className="row">
              <input value={message} onChange={(event) => setMessage(event.target.value)}
                placeholder="Write a message" required />
              <button>Send</button>
            </form>
          </section>
        </>
      )}
    </main>
    </AppShell>
  );
}
