"use client";

import { useState } from "react";
import { createClient } from "@/lib/supabase/client";

export default function AuthPage() {
  const [mode, setMode] = useState("sign-in");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");

  async function handleSubmit(event) {
    event.preventDefault();
    setError("");
    setStatus("");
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
    }
  }

  return (
    <main>
      <h1>{mode === "sign-up" ? "Create account" : "Sign in"}</h1>
      {error && <p className="error" role="alert">{error}</p>}
      {status && <p className="status" role="status">{status}</p>}
      <form onSubmit={handleSubmit}>
        {mode === "sign-up" && (
          <label className="row small">Name
            <input value={name} onChange={(event) => setName(event.target.value)} required />
          </label>
        )}
        <label className="row small">Email
          <input type="email" value={email} onChange={(event) => setEmail(event.target.value)} required />
        </label>
        <label className="row small">Password
          <input type="password" minLength={6} value={password}
            onChange={(event) => setPassword(event.target.value)} required />
        </label>
        <button className="primary" type="submit">
          {mode === "sign-up" ? "Create account" : "Sign in"}
        </button>
      </form>
      <button className="link" type="button"
        onClick={() => setMode(mode === "sign-up" ? "sign-in" : "sign-up")}>
        {mode === "sign-up" ? "Already have an account? Sign in" : "New here? Create an account"}
      </button>
    </main>
  );
}
