"use client";

import { useEffect, useState } from "react";
import AppShell from "@/components/AppShell";
import { readJson } from "@/lib/readJson";

export default function ProfilePage() {
  const [profile, setProfile] = useState(null);
  const [displayName, setDisplayName] = useState("");
  const [avatarUrl, setAvatarUrl] = useState("");
  const [status, setStatus] = useState("");

  useEffect(() => {
    fetch("/api/profile")
      .then(async (response) => response.ok ? readJson(response) : null)
      .then((data) => {
        if (!data) {
          window.location.href = "/auth";
          return;
        }
        setProfile(data.profile);
        setDisplayName(data.profile.displayName || "");
        setAvatarUrl(data.profile.avatarUrl || "");
      });
  }, []);

  async function save(event) {
    event.preventDefault();
    setStatus("");
    const response = await fetch("/api/profile", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ displayName, avatarUrl }),
    });
    const data = await readJson(response);
    if (!data) {
      setStatus("The server returned an unexpected response. Please try again.");
      return;
    }
    if (response.ok) {
      setProfile(data.profile);
      setStatus("Profile saved.");
    } else setStatus(data.detail || "Could not save profile.");
  }

  return (
    <AppShell active="profile">
      <main className="content-page profile-page">
        <div className="page-heading">
          <div>
            <p className="eyebrow">Account</p>
            <h1>Profile</h1>
          </div>
        </div>
        {profile && (
          <section className="profile-card">
            <div className="profile-avatar">
              {avatarUrl ? <img src={avatarUrl} alt="" /> : (profile.displayName?.[0]?.toUpperCase() || "R")}
            </div>
            <form onSubmit={save} className="profile-form">
              <label>
                <span>Display name</span>
                <input value={displayName} onChange={(event) => setDisplayName(event.target.value)} />
              </label>
              <label>
                <span>Profile image URL</span>
                <input type="url" value={avatarUrl} onChange={(event) => setAvatarUrl(event.target.value)}
                  placeholder="https://…" />
              </label>
              <label>
                <span>Email</span>
                <input value={profile.email} disabled />
              </label>
              {status && <p className="status" role="status">{status}</p>}
              <button className="primary" type="submit">Save changes</button>
            </form>
          </section>
        )}
      </main>
    </AppShell>
  );
}
