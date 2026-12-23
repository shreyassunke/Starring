/** Messages for the errors people can do something about. */
const MESSAGES: Record<string, string> = {
  INVALID_EMAIL_OR_PASSWORD: "That email and password don’t match.",
  INVALID_EMAIL: "Enter a full email address.",
  INVALID_PASSWORD: "That password isn’t right.",
  PASSWORD_TOO_SHORT: "Use at least 8 characters for the password.",
  PASSWORD_TOO_LONG: "That password is too long.",
  USER_ALREADY_EXISTS: "That email already has an account. Log in instead.",
  USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL: "That email already has an account. Log in instead.",
};

/** Calls Better Auth. Returns what went wrong, or null when it worked. */
export async function authRequest(
  path: "sign-in/email" | "sign-up/email" | "sign-out" | "change-password" | "delete-user",
  body: Record<string, unknown> = {},
): Promise<string | null> {
  try {
    const res = await fetch(`/api/auth/${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (res.ok) return null;
    if (res.status === 429) return "Too many tries. Wait a minute, then try again.";
    const { code } = (await res.json().catch(() => ({}))) as { code?: string };
    return (code && MESSAGES[code]) || "Something went wrong. Try again.";
  } catch {
    return "Couldn’t reach the server. Check your connection.";
  }
}

/** A full page load, so nothing from a guest or the previous person stays in memory. */
export function openFresh(path: string) {
  location.assign(path);
}
