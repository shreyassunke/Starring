import { type BetterAuthOptions, betterAuth } from "better-auth";
import { type Db, authSecret, getDb } from "./db";

/** Where the app may be reached. Better Auth refuses log-ins sent from anywhere else. */
function baseURL(): BetterAuthOptions["baseURL"] {
  const { BETTER_AUTH_URL, VERCEL, VERCEL_PROJECT_PRODUCTION_URL, VERCEL_BRANCH_URL, VERCEL_URL } = process.env;
  if (BETTER_AUTH_URL) return BETTER_AUTH_URL;
  if (VERCEL) {
    const hosts = [VERCEL_PROJECT_PRODUCTION_URL, VERCEL_BRANCH_URL, VERCEL_URL];
    return { allowedHosts: hosts.filter((h) => h !== undefined), protocol: "https" };
  }
  // This computer, or a phone on the same Wi-Fi.
  return {
    allowedHosts: ["localhost:*", "127.0.0.1:*", "192.168.*:*", "10.*:*", "172.*:*"],
    protocol: "http",
  };
}

export function createAuth(db: Db, secret: string) {
  return betterAuth({
    appName: "Starring",
    baseURL: baseURL(),
    secret,
    database: { db, type: "postgres" },
    emailAndPassword: { enabled: true, minPasswordLength: 8 },
    user: { deleteUser: { enabled: true } },
    session: { expiresIn: 60 * 60 * 24 * 30 },
    // Stored, because on Vercel each server instance has its own memory.
    rateLimit: { storage: "database" },
    telemetry: { enabled: false },
  });
}

let auth: Promise<ReturnType<typeof createAuth>> | undefined;

export function getAuth() {
  auth ??= getDb()
    .then((db) => createAuth(db, authSecret()))
    .catch((error) => {
      auth = undefined;
      throw error;
    });
  return auth;
}
