"use client";

import AppShell from "@/components/AppShell";

export default function SharedLibraryPage() {
  return (
    <AppShell active="shared">
      <main className="content-page">
        <div className="page-heading">
          <div>
            <p className="eyebrow">Community</p>
            <h1>Shared Library</h1>
          </div>
          <button className="primary">Request a book</button>
        </div>
        <section className="empty-state">
          <div className="empty-illustration">⌑</div>
          <h2>Discover books shared by readers</h2>
          <p>Search the community library or request access from someone who has a book you need.</p>
          <button className="primary">Browse shared books</button>
        </section>
      </main>
    </AppShell>
  );
}
