"use client";

import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { readJson } from "@/lib/readJson";

const ICONS = {
  library: "▦",
  shared: "◫",
  chats: "◯",
  discussions: "◇",
  profile: "●",
};

export default function AppShell({ children, active = "library" }) {
  const [profile, setProfile] = useState(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    fetch("/api/profile")
      .then(async (response) => response.ok ? readJson(response) : null)
      .then((data) => data && setProfile(data.profile))
      .catch(() => {});
  }, []);

  async function signOut() {
    const supabase = createClient();
    await supabase.auth.signOut();
    window.location.href = "/auth";
  }

  const links = [
    { key: "library", label: "My Library", href: "/", icon: ICONS.library },
    { key: "shared", label: "Shared Library", href: "/shared", icon: ICONS.shared },
    { key: "chats", label: "Chats", href: "/chats", icon: ICONS.chats },
    { key: "discussions", label: "Study Teams", href: "/collaboration", icon: ICONS.discussions },
    { key: "summaries", label: "My Summaries", href: "/summaries", icon: "≡" },
  ];

  return (
    <div className={`app-shell ${open ? "nav-open" : ""}`}>
      <aside className="side-nav">
        <a className="brand" href="/" aria-label="Read It home">
          <span className="brand-mark">R</span>
          <span>Read It</span>
        </a>
        <nav className="side-links" aria-label="Main navigation">
          {links.map((link) => (
            <a key={link.key} href={link.href} className={active === link.key ? "active" : ""}>
              <span className="nav-icon" aria-hidden="true">{link.icon}</span>
              <span>{link.label}</span>
            </a>
          ))}
        </nav>
        <div className="nav-profile">
          <a href="/profile" className={active === "profile" ? "profile-link active" : "profile-link"}>
            <span className="avatar">{profile?.displayName?.[0]?.toUpperCase() || "R"}</span>
            <span className="profile-copy">
              <strong>{profile?.displayName || "Reader"}</strong>
              <small>{profile?.email || "My profile"}</small>
            </span>
          </a>
          <button type="button" className="logout-button" onClick={signOut}>
            <span aria-hidden="true">↗</span>
            <span>Log out</span>
          </button>
        </div>
      </aside>
      <button type="button" className="nav-backdrop" onClick={() => setOpen(false)} aria-label="Close navigation" />
      <div className="app-content">
        <header className="mobile-header">
          <button type="button" className="icon-button" onClick={() => setOpen(true)} aria-label="Open navigation">☰</button>
          <a className="mobile-brand" href="/">Read It</a>
          <a href="/profile" className="avatar small-avatar">
            {profile?.displayName?.[0]?.toUpperCase() || "R"}
          </a>
        </header>
        {children}
      </div>
    </div>
  );
}
