"use client";

import { useEffect, useState } from "react";
import AppShell from "@/components/AppShell";
import { readJson } from "@/lib/readJson";

export default function ChatsPage() {
  const [openUsers, setOpenUsers] = useState(false);
  const [users, setUsers] = useState([]);
  const [search, setSearch] = useState("");
  const [requests, setRequests] = useState([]);
  const [status, setStatus] = useState("");
  const [currentUserId, setCurrentUserId] = useState("");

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

  async function loadUsers(value = search) {
    const data = await api(`/api/users${value ? `?search=${encodeURIComponent(value)}` : ""}`);
    setUsers(data.users);
  }

  async function loadRequests() {
    const data = await api("/api/chat-requests");
    setRequests(data.requests);
  }

  useEffect(() => { loadRequests().catch(() => {}); }, []);
  useEffect(() => {
    fetch("/api/profile")
      .then((response) => response.ok ? response.json() : null)
      .then((data) => data && setCurrentUserId(data.profile.id))
      .catch(() => {});
  }, []);

  async function browse() {
    setOpenUsers(true);
    try {
      await loadUsers();
    } catch (error) {
      setStatus(error.message);
    }
  }

  async function sendRequest(receiverId) {
    try {
      await api("/api/chat-requests", {
        method: "POST",
        body: JSON.stringify({ receiverId }),
      });
      setStatus("Chat request sent.");
      await loadRequests();
    } catch (error) {
      setStatus(error.message);
    }
  }

  async function answerRequest(requestId, answer) {
    await api(`/api/chat-requests/${requestId}`, {
      method: "PUT",
      body: JSON.stringify({ status: answer }),
    });
    await loadRequests();
  }

  return (
    <AppShell active="chats">
      <main className="content-page chat-page">
        <div className="page-heading">
          <div>
            <p className="eyebrow">Messages</p>
            <h1>Chats</h1>
          </div>
          <button className="primary" onClick={browse} aria-expanded={openUsers}>
            Request a chat
          </button>
        </div>
        {openUsers && (
          <section className="user-browser">
            <div className="user-browser-head">
              <div>
                <strong>Available readers</strong>
                <p className="muted">Find someone to discuss books and notes with.</p>
              </div>
              <input value={search} onChange={(event) => {
                setSearch(event.target.value);
                loadUsers(event.target.value).catch(() => {});
              }} placeholder="Search name or email" />
            </div>
            <div className="user-grid">
              {users.map((item) => (
                <article className="user-card" key={item.id}>
                  <span className="avatar">{item.displayName?.[0]?.toUpperCase() || item.email[0].toUpperCase()}</span>
                  <div>
                    <strong>{item.displayName || "Reader"}</strong>
                    <small>{item.email}</small>
                  </div>
                  <button onClick={() => sendRequest(item.id)}>Request chat</button>
                </article>
              ))}
            </div>
          </section>
        )}
        {status && <p className="status" role="status">{status}</p>}
        {requests.length > 0 && (
          <section className="chat-requests">
            <h2>Chat requests</h2>
            {requests.map((item) => (
              <article key={item.id} className="chat-request">
                <div>
                  <strong>
                    {item.senderId === currentUserId
                      ? item.receiver.displayName || item.receiver.email
                      : item.sender.displayName || item.sender.email}
                  </strong>
                  <small>{item.status}</small>
                </div>
                {item.status === "pending" && item.receiverId === currentUserId && (
                  <div className="row">
                    <button onClick={() => answerRequest(item.id, "accepted")} className="primary">Accept</button>
                    <button onClick={() => answerRequest(item.id, "declined")}>Decline</button>
                  </div>
                )}
              </article>
            ))}
          </section>
        )}
        <section className="empty-state compact">
          <div className="empty-illustration">◯</div>
          <h2>No conversations yet</h2>
          <p>Request available users to chat or discuss reading notes.</p>
        </section>
      </main>
    </AppShell>
  );
}
