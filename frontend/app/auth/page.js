"use client";

import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";

export default function AuthPage() {
  const [mode, setMode] = useState("sign-in");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("confirmed") === "1") {
      setMode("sign-in");
      setStatus("Email confirmed. Sign in to continue.");
      window.history.replaceState({}, "", "/auth");
    }
  }, []);

  async function handleSubmit(event) {
    event.preventDefault();
    setError("");
    setStatus("");
    setBusy(true);
    const supabase = createClient();
    try {
      if (mode === "sign-up") {
        const { error: signUpError } = await supabase.auth.signUp({
          email,
          password,
          options: {
            data: { full_name: name.trim() },
            emailRedirectTo: `${window.location.origin}/auth/callback`,
          },
        });
        if (signUpError) throw signUpError;
        setStatus("Check your email to confirm your account.");
      } else {
        const { error: signInError } = await supabase.auth.signInWithPassword({ email, password });
        if (signInError) throw signInError;
        window.location.href = "/";
      }
    } catch (caught) {
      setError(caught.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="auth-page">
      <section className="auth-branding" aria-label="About Read It">
        <div className="auth-logo"><span>R</span></div>
        <p className="auth-eyebrow">Read together. Understand more.</p>
        <h1>Read It</h1>
        <p className="auth-description">
          Turn every book into a shared learning experience—with progress,
          conversations, assigned summaries and thoughtful study teams.
        </p>
      </section>
      <section className="auth-card" aria-labelledby="auth-title">
        <div className="auth-tabs" role="tablist" aria-label="Account option">
          <button type="button" role="tab" aria-selected={mode === "sign-in"}
            className={mode === "sign-in" ? "active" : ""}
            onClick={() => { setMode("sign-in"); setError(""); setStatus(""); }}>Sign in</button>
          <button type="button" role="tab" aria-selected={mode === "sign-up"}
            className={mode === "sign-up" ? "active" : ""}
            onClick={() => { setMode("sign-up"); setError(""); setStatus(""); }}>Create account</button>
        </div>
        <h2 id="auth-title">{mode === "sign-up" ? "Create your account" : "Welcome back"}</h2>
        <p className="auth-subtitle">
          {mode === "sign-up" ? "Start reading and learning with others." : "Continue your reading journey."}
        </p>
        {error && <p className="auth-alert error" role="alert">{error}</p>}
        {status && <p className="auth-alert status" role="status">{status}</p>}
        <form onSubmit={handleSubmit} className="auth-form">
          {mode === "sign-up" && (
            <label>
              <span>Full name</span>
              <input value={name} onChange={(event) => setName(event.target.value)}
                placeholder="Your name" autoComplete="name" required />
            </label>
          )}
          <label>
            <span>Email address</span>
            <input type="email" value={email} onChange={(event) => setEmail(event.target.value)}
              placeholder="you@example.com" autoComplete="email" required />
          </label>
          <label>
            <span>Password</span>
            <div className="password-field">
              <input type={showPassword ? "text" : "password"} minLength={6} value={password}
                onChange={(event) => setPassword(event.target.value)}
                placeholder={mode === "sign-up" ? "At least 6 characters" : "Enter your password"}
                autoComplete={mode === "sign-up" ? "new-password" : "current-password"} required />
              <button type="button" onClick={() => setShowPassword((shown) => !shown)}
                aria-label={showPassword ? "Hide password" : "Show password"}>
                {showPassword ? "Hide" : "Show"}
              </button>
            </div>
          </label>
          <button className="auth-submit" type="submit" disabled={busy}>
            {busy ? "Please wait…" : mode === "sign-up" ? "Create account" : "Sign in"}
          </button>
        </form>
      </section>
    </main>
  );
}
