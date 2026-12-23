"use client";

import Link from "next/link";
import { useState } from "react";
import { authRequest, openFresh } from "@/lib/auth-client";
import { useAccount } from "@/lib/hooks";
import { Field } from "./actor-fields";

export function AuthForm({ mode }: { mode: "login" | "signup" }) {
  const { account } = useAccount();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const isNew = mode === "signup";

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const [name, email] = [String(data.get("name") ?? "").trim(), String(data.get("email")).trim()];
    const password = String(data.get("password"));
    if (isNew && !name) return setError("Enter your name.");
    setBusy(true);
    setError("");
    const problem = isNew
      ? await authRequest("sign-up/email", { name, email, password })
      : await authRequest("sign-in/email", { email, password });
    if (problem) {
      setError(problem);
      setBusy(false);
    } else {
      openFresh("/logbook");
    }
  }

  if (account.status === "user" && !busy) {
    return (
      <>
        <h1 className="text-[clamp(36px,6vw,56px)]">You’re logged in</h1>
        <p className="mt-3 text-mute">{account.user.email}</p>
        <Link href="/account" className="pill mt-6">
          Your account
        </Link>
      </>
    );
  }

  return (
    <div className="mx-auto max-w-[400px]">
      <h1 className="text-[clamp(36px,6vw,48px)]">{isNew ? "Create your account" : "Log in"}</h1>
      <p className="mt-3 text-mute">
        Your logbook, actors, scenes and pictures, on every device. Anything saved in this browser moves into
        your account.
      </p>
      {/* `post` keeps the password out of the address bar if this is sent before the page has loaded. */}
      <form method="post" onSubmit={submit} className="mt-7">
        {isNew && (
          <Field label="Name">
            {(id) => <input id={id} name="name" required maxLength={60} autoComplete="name" className="field" />}
          </Field>
        )}
        <Field label="Email">
          {(id) => (
            <input id={id} name="email" type="email" required maxLength={254} autoComplete="email" className="field" />
          )}
        </Field>
        <Field label={isNew ? "Password (at least 8 characters)" : "Password"}>
          {(id) => (
            <input
              id={id}
              name="password"
              type="password"
              required
              minLength={isNew ? 8 : undefined}
              maxLength={128}
              autoComplete={isNew ? "new-password" : "current-password"}
              className="field"
            />
          )}
        </Field>
        <button type="submit" disabled={busy} className="pill pill-solid mt-7 w-full justify-center">
          {busy ? "One moment…" : isNew ? "Create account" : "Log in"}
        </button>
        <p role="status" className="mt-2.5 min-h-[1.6em] text-[14px] text-acc">
          {error}
        </p>
      </form>
      <p className="mt-2 text-mute">
        {isNew ? "Already have an account? " : "New here? "}
        <Link href={isNew ? "/login" : "/signup"} className="text-ink underline underline-offset-4">
          {isNew ? "Log in" : "Create an account"}
        </Link>
      </p>
    </div>
  );
}
