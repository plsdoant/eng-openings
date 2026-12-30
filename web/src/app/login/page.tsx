"use client";

import React, { Suspense, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { createClient, isSupabaseConfigured } from "@/lib/supabase/client";
import { Curtain, Pack } from "@/components/Art";

/** A still length of belt. The packages have no labels: there are no jobs here. */
const PACKAGES: [string, number, number][] = [
  ["mechanical", 62, 14],
  ["design", 78, 6],
  ["manufacturing", 54, 24],
  ["general", 44, 30],
  ["quality_test", 58, 10],
  ["aerospace_vehicle", 70, 18],
  ["hardware_robotics", 66, 8],
  ["materials", 50, 26],
];

/** What the callback can send back, in words. Anything else is shown as it is. */
const PROBLEMS: Record<string, string> = {
  unauthorized: "This workspace is locked to its owner's account.",
  link: "That link has expired or was already used. Ask for a new email, or use your password.",
  browser: "Open the link in the same browser you asked for it from, or use your password.",
};

/** Set up in Supabase first, then named in the variable. */
const PROVIDERS = (
  [
    ["google", "Google"],
    ["github", "GitHub"],
  ] as const
).filter(([id]) => (process.env.NEXT_PUBLIC_OAUTH_PROVIDERS || "").toLowerCase().split(/[\s,]+/).includes(id));

function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const configured = isSupabaseConfigured();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [mode, setMode] = useState<"email" | "password">("password");
  const [sent, setSent] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(
    PROBLEMS[searchParams.get("error") || ""] || searchParams.get("error")
  );

  /** Runs one sign-in step and shows whatever went wrong. */
  async function attempt(
    step: () => Promise<{ error: { message: string } | null }>,
    then?: () => void
  ) {
    if (!configured) return;
    setLoading(true);
    setError(null);
    let problem: string | null = null;
    try {
      problem = (await step()).error?.message || null;
    } catch {
      problem = "Can't reach the sign-in server. Check your connection.";
    }
    setLoading(false);
    if (problem) setError(problem);
    else then?.();
  }

  const enter = () => {
    router.push("/");
    router.refresh();
  };

  const sendCode = (e: React.FormEvent) => {
    e.preventDefault();
    attempt(
      () =>
        createClient().auth.signInWithOtp({
          email: email.trim(),
          options: { emailRedirectTo: `${window.location.origin}/auth/callback` },
        }),
      () => setSent(true)
    );
  };

  const checkCode = (e: React.FormEvent) => {
    e.preventDefault();
    attempt(
      () =>
        createClient().auth.verifyOtp({
          email: email.trim(),
          token: code.trim(),
          type: "email",
        }),
      enter
    );
  };

  const checkPassword = (e: React.FormEvent) => {
    e.preventDefault();
    attempt(
      () => createClient().auth.signInWithPassword({ email: email.trim(), password }),
      enter
    );
  };

  const oauth = (provider: "google" | "github") =>
    attempt(() =>
      createClient().auth.signInWithOAuth({
        provider,
        options: { redirectTo: `${window.location.origin}/auth/callback` },
      })
    );

  const emailField = (
    <label>
      Email
      <input
        type="email"
        name="email"
        autoComplete="email"
        required
        value={email}
        onChange={(e) => setEmail(e.target.value)}
      />
    </label>
  );

  return (
    <main className="login">
      <div className="login-form">
        <h1>Engineering Openings</h1>
        <p>
          Mechanical, design and manufacturing internships in the US, and a place to keep track of the ones you applied
          to.
        </p>

        {!configured && (
          <p>
            Signing in isn&apos;t set up yet. Add <code>NEXT_PUBLIC_SUPABASE_URL</code> and{" "}
            <code>NEXT_PUBLIC_SUPABASE_ANON_KEY</code> to <code>web/.env.local</code> or to Vercel.
          </p>
        )}

        {mode === "password" ? (
          <form onSubmit={checkPassword}>
            {emailField}
            <label>
              Password
              <input
                type="password"
                name="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </label>
            <button type="submit" className="button" disabled={loading || !configured}>
              {loading ? "Signing in" : "Sign in"}
            </button>
          </form>
        ) : sent ? (
          <form onSubmit={checkCode}>
            <p role="status">
              We sent an email to {email.trim()}. Open its link in this browser. If it has a code instead, type that
              here.
            </p>
            <label>
              Code
              <input
                type="text"
                name="code"
                inputMode="numeric"
                autoComplete="one-time-code"
                autoFocus
                required
                value={code}
                onChange={(e) => setCode(e.target.value)}
              />
            </label>
            <button type="submit" className="button" disabled={loading}>
              {loading ? "Signing in" : "Sign in"}
            </button>
            <button
              type="button"
              className="link"
              onClick={() => {
                setSent(false);
                setCode("");
                setError(null);
              }}
            >
              Use a different email
            </button>
          </form>
        ) : (
          <form onSubmit={sendCode}>
            <p>We&apos;ll send you an email to sign in with, no password needed.</p>
            {emailField}
            <button type="submit" className="button" disabled={loading || !configured}>
              {loading ? "Sending" : "Email me"}
            </button>
          </form>
        )}

        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}

        <p>
          <button
            type="button"
            className="link"
            onClick={() => {
              setMode(mode === "email" ? "password" : "email");
              setError(null);
            }}
          >
            {mode === "email" ? "Use a password instead" : "Sign in by email instead"}
          </button>
        </p>
        {PROVIDERS.length > 0 && (
          <p>
            Or continue with{" "}
            {PROVIDERS.map(([id, name], i) => (
              <React.Fragment key={id}>
                {i > 0 && " or "}
                <button type="button" className="link" disabled={loading || !configured} onClick={() => oauth(id)}>
                  {name}
                </button>
              </React.Fragment>
            ))}
          </p>
        )}
        <p className="login-guest">
          <a className="button quiet" href="/browse">Look around without an account</a>
        </p>
        <p className="muted">What you save and track stays in your browser.</p>
      </div>
      <div className="login-belt" aria-hidden="true">
        <div className="hood" />
        <div className="belt">
          <Curtain id="login" />
          {PACKAGES.map(([kind, width, left], i) => (
            <div key={kind} className="pkg" style={{ width: `${width}%`, marginLeft: `${left}%` }}>
              <Pack id={"login" + i} kind={kind} />
            </div>
          ))}
        </div>
      </div>
    </main>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={null}>
      <LoginForm />
    </Suspense>
  );
}
