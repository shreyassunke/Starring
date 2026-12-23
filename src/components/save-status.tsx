"use client";

import Link from "next/link";
import { useAccount } from "@/lib/hooks";

/** Problems with saving, at the top of every page but the feed. */
export function SaveProblem() {
  const { account, problem, notice } = useAccount();
  const unreachable =
    account.status === "guest" && account.unreachable
      ? "Your account couldn’t be reached. Until you reload the page, changes are kept in this browser."
      : null;
  const message = problem ?? unreachable ?? notice;
  return (
    <p role="status" className="mb-7 border-b border-line pb-4 text-[15px] text-acc empty:hidden">
      {message}
    </p>
  );
}

/** Tells people where what they save on this page goes. */
export function WhereSaved({ className = "" }: { className?: string }) {
  const { account } = useAccount();
  if (account.status === "loading") return <p className={`text-mute ${className}`}>&nbsp;</p>;
  return (
    <p className={`text-mute ${className}`}>
      {account.status === "user" ? (
        "Saved to your account."
      ) : (
        <>
          Saved in this browser only.{" "}
          <Link href="/login" className="text-ink underline underline-offset-4">
            Log in
          </Link>{" "}
          to keep it in your account.
        </>
      )}
    </p>
  );
}
