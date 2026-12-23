"use client";

import Link from "next/link";
import { useState } from "react";
import { authRequest, openFresh } from "@/lib/auth-client";
import { useAccount } from "@/lib/hooks";
import { Field } from "./actor-fields";

export function AccountView() {
  const { account, readyToLeave } = useAccount();
  const [message, setMessage] = useState("");
  if (account.status === "loading") return null;

  if (account.status === "guest") {
    return (
      <>
        <h1 className="text-[clamp(36px,6vw,56px)]">Your account</h1>
        <p className="mt-3 max-w-[58ch] text-mute">
          You’re not logged in. What you save stays in this browser until you do.
        </p>
        <div className="mt-6 flex flex-wrap gap-2.5">
          <Link href="/login" className="pill pill-solid">
            Log in
          </Link>
          <Link href="/signup" className="pill">
            Create an account
          </Link>
        </div>
      </>
    );
  }

  async function logOut() {
    if (!(await readyToLeave())) return setMessage("Some changes aren’t saved yet. Try again in a moment.");
    const problem = await authRequest("sign-out");
    if (problem) setMessage(problem);
    else openFresh("/");
  }

  return (
    <>
      <h1 className="text-[clamp(36px,6vw,56px)] break-words">{account.user.name}</h1>
      <p className="mt-3 break-words text-mute">{account.user.email}</p>
      <button type="button" onClick={logOut} className="pill mt-6">
        Log out
      </button>
      <p role="status" className="mt-2.5 text-[14px] text-acc empty:hidden">
        {message}
      </p>
      <div className="mt-10 grid gap-10 border-t border-line pt-8 md:grid-cols-2">
        <ChangePassword />
        <DeleteAccount />
      </div>
    </>
  );
}

function ChangePassword() {
  const [message, setMessage] = useState("");

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const data = new FormData(form);
    const problem = await authRequest("change-password", {
      currentPassword: String(data.get("current")),
      newPassword: String(data.get("new")),
      revokeOtherSessions: true,
    });
    if (!problem) form.reset();
    setMessage(problem ?? "Password changed. Your other devices are logged out.");
  }

  return (
    <form method="post" onSubmit={submit}>
      <h2 className="text-[30px]">Change password</h2>
      <Field label="Current password">
        {(id) => (
          <input id={id} name="current" type="password" required autoComplete="current-password" className="field" />
        )}
      </Field>
      <Field label="New password (at least 8 characters)">
        {(id) => (
          <input
            id={id}
            name="new"
            type="password"
            required
            minLength={8}
            maxLength={128}
            autoComplete="new-password"
            className="field"
          />
        )}
      </Field>
      <button type="submit" className="pill mt-6">
        Change password
      </button>
      <p role="status" className="mt-2.5 text-[14px] text-acc empty:hidden">
        {message}
      </p>
    </form>
  );
}

function DeleteAccount() {
  const [message, setMessage] = useState("");

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const password = String(new FormData(e.currentTarget).get("password"));
    const problem = await authRequest("delete-user", { password });
    if (problem) setMessage(problem);
    else openFresh("/");
  }

  return (
    <form method="post" onSubmit={submit}>
      <h2 className="text-[30px]">Delete account</h2>
      <p className="mt-3 max-w-[48ch] text-mute">
        This erases your logbook, actors, scenes and pictures for good. To keep a copy of your logbook, download it
        from the{" "}
        <Link href="/logbook" className="text-ink underline underline-offset-4">
          logbook page
        </Link>{" "}
        first.
      </p>
      <Field label="Password">
        {(id) => (
          <input id={id} name="password" type="password" required autoComplete="current-password" className="field" />
        )}
      </Field>
      <button type="submit" className="pill mt-6">
        Delete account for good
      </button>
      <p role="status" className="mt-2.5 text-[14px] text-acc empty:hidden">
        {message}
      </p>
    </form>
  );
}
