import { createLocalStore } from "./local-store";
import { MAX_SAVED_PHOTO } from "./photo";
import { photoStore } from "./photo-store";
import {
  type Me,
  NOTHING_SAVED,
  type SavedData,
  USER_HEADER,
  type User,
  diffData,
  isEmpty,
  meSchema,
} from "./saved-data";
import { type Collection, type Log, collectionSchema, logSchema } from "./schema";

/**
 * Everything a person saves. For a guest it stays in this browser; for someone logged in it
 * goes to their account. What a guest saved moves into the account when they log in.
 */

// Named after the app's earlier names, Cinemax and Marquee. Renaming the keys would lose people's data.
const guestLog = createLocalStore<Log>("cinemax.log.v1", logSchema, NOTHING_SAVED.log, "marquee.log.v1");
const guestAdditions = createLocalStore<Collection>(
  "cinemax.custom.v1",
  collectionSchema,
  NOTHING_SAVED.additions,
  "marquee.custom.v1",
);

export type Account =
  | { status: "loading" }
  /** `unreachable` means the server didn't answer, so they may well have an account. */
  | { status: "guest"; unreachable: boolean }
  | { status: "user"; user: User };

type State = {
  account: Account;
  /** What the page shows, and what the server is known to have. */
  current: SavedData;
  saved: SavedData;
  photos: Readonly<Record<string, string>>;
  /** Why changes aren't reaching the account, in words for the person. */
  problem: string | null;
  /** Something about moving a guest's data in. */
  notice: string | null;
};

const LOADING: Account = { status: "loading" };
let state: State = {
  account: LOADING,
  current: NOTHING_SAVED,
  saved: NOTHING_SAVED,
  photos: {},
  problem: null,
  notice: null,
};
const listeners = new Set<() => void>();
/** Edits made before the server said who is logged in. */
let waiting: (() => void)[] = [];
let started = false;

function set(change: Partial<State>) {
  state = { ...state, ...change };
  listeners.forEach((l) => l());
}

const userId = () => (state.account.status === "user" ? state.account.user.id : null);

function send(path: string, method: string, body?: BodyInit, keepalive = false): Promise<Response> {
  return fetch(path, { method, body, keepalive, headers: { [USER_HEADER]: userId() ?? "" } });
}

async function fetchMe(): Promise<Me> {
  const res = await fetch("/api/me", { cache: "no-store" });
  if (!res.ok) throw new Error(`/api/me answered ${res.status}`);
  return meSchema.parse(await res.json());
}

function show(me: Me) {
  if (!me.user) return set({ account: { status: "guest", unreachable: false } });
  const data: SavedData = { log: me.log, additions: me.additions };
  set({ account: { status: "user", user: me.user }, current: data, saved: data, photos: me.photos });
}

async function start() {
  try {
    show(await fetchMe());
  } catch {
    // Keep working in this browser; it all moves to the account once the server answers.
    set({ account: { status: "guest", unreachable: true } });
  }
  waiting.forEach((edit) => edit());
  waiting = [];
  if (userId()) await moveGuestData();
}

/** Picks up changes made on another device, or someone logging in or out in another tab. */
async function refresh() {
  const before = state;
  if (before.account.status === "loading" || before.current !== before.saved) return;
  const me = await fetchMe().catch(() => null);
  if (!me || state !== before) return;
  if ((me.user?.id ?? null) !== userId()) return location.reload();
  if (me.user) show(me);
}

async function moveGuestData() {
  const guest: SavedData = { log: guestLog.get(), additions: guestAdditions.get() };
  try {
    if (!isEmpty(guest)) {
      const res = await send("/api/me/import", "POST", JSON.stringify(guest));
      if (!res.ok) throw new Error(`Import answered ${res.status}`);
      guestLog.update(() => NOTHING_SAVED.log);
      guestAdditions.update(() => NOTHING_SAVED.additions);
      await flush();
      const me = await fetchMe();
      if (me.user && state.current === state.saved) show(me);
    }
    let tooBig = 0;
    for (const [actorId, photo] of await photoStore.all().catch(() => [])) {
      if (!state.photos[actorId]) {
        if (photo.size > MAX_SAVED_PHOTO) {
          tooBig++;
          continue;
        }
        await uploadPhoto(actorId, photo);
      }
      await photoStore.remove(actorId);
    }
    if (tooBig) {
      set({
        notice: `${tooBig === 1 ? "One picture is" : `${tooBig} pictures are`} over 4 MB, too big for your account. Add a smaller one from the actor’s profile.`,
      });
    }
  } catch {
    set({ notice: "What you saved in this browser before logging in hasn’t moved to your account yet. Reload the page to try again." });
  }
}

let timer: ReturnType<typeof setTimeout> | undefined;
let sending: Promise<void> | null = null;

function flushSoon(delay: number) {
  clearTimeout(timer);
  timer = setTimeout(flush, delay);
}

/** Sends unsaved changes. Whatever fails stays in `current` and is sent again. */
function flush(): Promise<void> {
  clearTimeout(timer);
  sending ??= sendChanges().finally(() => {
    sending = null;
  });
  return sending;
}

async function sendChanges() {
  for (;;) {
    const target = state.current;
    const changes = userId() && diffData(state.saved, target);
    if (!changes) return set({ saved: target, problem: null });
    const body = JSON.stringify(changes);
    let res: Response;
    try {
      // `keepalive` lets the request outlive the page, but only up to 64 KB.
      res = await send("/api/me", "PATCH", body, body.length < 20_000);
    } catch {
      res = Response.error();
    }
    if (res.ok) {
      set({ saved: target, problem: null });
    } else if (res.status === 401 || res.status === 409) {
      return set({ problem: "You’ve been logged out, so your latest changes aren’t saved. Log in again." });
    } else if (res.status === 400 || res.status === 413) {
      return set({ problem: "Your latest changes couldn’t be saved to your account." });
    } else {
      set({ problem: "Your latest changes aren’t saved yet. Trying again…" });
      return flushSoon(5000);
    }
  }
}

function update(change: (data: SavedData) => SavedData) {
  if (state.account.status === "loading") {
    waiting.push(() => update(change));
  } else if (state.account.status === "guest") {
    const next = change({ log: guestLog.get(), additions: guestAdditions.get() });
    if (next.log !== guestLog.get()) guestLog.update(() => next.log);
    if (next.additions !== guestAdditions.get()) guestAdditions.update(() => next.additions);
  } else {
    set({ current: change(state.current) });
    flushSoon(400);
  }
}

async function uploadPhoto(actorId: string, photo: Blob) {
  const res = await send(`/api/me/photos/${encodeURIComponent(actorId)}`, "PUT", photo);
  if (!res.ok) throw new Error(`Saving the picture answered ${res.status}`);
  const { version } = (await res.json()) as { version: string };
  set({ photos: { ...state.photos, [actorId]: version } });
}

const isGuest = () => state.account.status === "guest";

export const accountStore = {
  getAccount: () => state.account,
  getServerAccount: () => LOADING,
  getProblem: () => state.problem,
  getNotice: () => state.notice,
  getLog: () => (isGuest() ? guestLog.get() : state.current.log),
  getAdditions: () => (isGuest() ? guestAdditions.get() : state.current.additions),
  updateLog: (change: (log: Log) => Log) => update((d) => ({ ...d, log: change(d.log) })),
  updateAdditions: (change: (c: Collection) => Collection) =>
    update((d) => ({ ...d, additions: change(d.additions) })),

  /** A URL for the picture a person chose for an actor, if any. */
  getPhoto(actorId: string): string | undefined {
    if (isGuest()) return photoStore.get(actorId);
    const version = state.photos[actorId];
    return version && `/api/me/photos/${encodeURIComponent(actorId)}?v=${version}`;
  },
  savePhoto: (actorId: string, photo: Blob): Promise<void> =>
    isGuest() ? photoStore.save(actorId, photo) : uploadPhoto(actorId, photo),
  async removePhoto(actorId: string): Promise<void> {
    if (isGuest()) return photoStore.remove(actorId);
    const res = await send(`/api/me/photos/${encodeURIComponent(actorId)}`, "DELETE");
    if (!res.ok) throw new Error(`Removing the picture answered ${res.status}`);
    set({ photos: Object.fromEntries(Object.entries(state.photos).filter(([id]) => id !== actorId)) });
  },

  /** Sends anything unsaved first. False when that failed, so nothing is lost by logging out. */
  async readyToLeave(): Promise<boolean> {
    await flush();
    return state.current === state.saved;
  },

  subscribe(listener: () => void) {
    if (!started) {
      started = true;
      addEventListener("visibilitychange", () => {
        if (document.visibilityState === "hidden") void flush();
        else void refresh();
      });
      addEventListener("online", () => void flush());
      addEventListener("beforeunload", (e) => {
        if (state.problem && state.current !== state.saved) e.preventDefault();
      });
      void start();
    }
    listeners.add(listener);
    const stops = [guestLog.subscribe(listener), guestAdditions.subscribe(listener), photoStore.subscribe(listener)];
    return () => {
      listeners.delete(listener);
      stops.forEach((stop) => stop());
    };
  },
};
