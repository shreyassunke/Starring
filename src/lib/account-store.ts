import { fileStore, photoStore } from "./blob-store";
import { MAX_FILE, PART_SIZE, partCount } from "./file-parts";
import { createLocalStore } from "./local-store";
import { MAX_SAVED_PHOTO } from "./photo";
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
import { type Collection, type Log, type Marks, collectionSchema, filesUsedBy, logSchema, marksSchema } from "./schema";

/**
 * Everything a person saves. For a guest it stays in this browser; for someone logged in it
 * goes to their account. What a guest saved moves into the account when they log in.
 */

// Named after the app's earlier names, Cinemax and Marquee. Renaming the keys would lose people's data.
const guest = {
  log: createLocalStore<Log>("cinemax.log.v1", logSchema, NOTHING_SAVED.log, "marquee.log.v1"),
  additions: createLocalStore<Collection>("cinemax.custom.v1", collectionSchema, NOTHING_SAVED.additions, "marquee.custom.v1"),
  likes: createLocalStore<Marks>("cinemax.likes.v1", marksSchema, NOTHING_SAVED.likes),
  follows: createLocalStore<Marks>("cinemax.follows.v1", marksSchema, NOTHING_SAVED.follows),
};
const guestData = (): SavedData => ({
  log: guest.log.get(),
  additions: guest.additions.get(),
  likes: guest.likes.get(),
  follows: guest.follows.get(),
});
/** Writes only what changed. */
function saveGuestData(next: SavedData) {
  if (next.log !== guest.log.get()) guest.log.update(() => next.log);
  if (next.additions !== guest.additions.get()) guest.additions.update(() => next.additions);
  if (next.likes !== guest.likes.get()) guest.likes.update(() => next.likes);
  if (next.follows !== guest.follows.get()) guest.follows.update(() => next.follows);
}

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
  const data: SavedData = { log: me.log, additions: me.additions, likes: me.likes, follows: me.follows };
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
  const moving = guestData();
  try {
    if (!isEmpty(moving)) {
      const res = await send("/api/me/import", "POST", JSON.stringify(moving));
      if (!res.ok) throw new Error(`Import answered ${res.status}`);
      saveGuestData(NOTHING_SAVED);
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
    await moveGuestFiles();
  } catch {
    set({ notice: "What you saved in this browser before logging in hasn’t moved to your account yet. Reload the page to try again." });
  }
}

async function moveGuestFiles() {
  let refused = "";
  for (const [fileId, file] of await fileStore.all().catch(() => [])) {
    try {
      await uploadFile(fileId, file, () => {});
      await fileStore.remove(fileId);
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      refused = error.message;
    }
  }
  if (refused) set({ notice: `Some videos or pictures couldn’t move to your account. ${refused}` });
}

let timer: ReturnType<typeof setTimeout> | undefined;
/** `refused` means trying again won't help; `waiting` means it is being tried again. */
type Outcome = "saved" | "waiting" | "refused";
let sending: Promise<Outcome> | null = null;

function flushSoon(delay: number) {
  clearTimeout(timer);
  timer = setTimeout(flush, delay);
}

/** Sends unsaved changes. Whatever fails stays in `current` and is sent again. */
function flush(): Promise<Outcome> {
  clearTimeout(timer);
  sending ??= sendChanges().finally(() => {
    sending = null;
  });
  return sending;
}

async function sendChanges(): Promise<Outcome> {
  for (;;) {
    const target = state.current;
    const changes = userId() && diffData(state.saved, target);
    if (!changes) {
      set({ saved: target, problem: null });
      return "saved";
    }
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
      set({ problem: "You’ve been logged out, so your latest changes aren’t saved. Log in again." });
      return "refused";
    } else if (res.status === 400 || res.status === 413) {
      set({ problem: "Your latest changes couldn’t be saved to your account." });
      return "refused";
    } else {
      set({ problem: "Your latest changes aren’t saved yet. Trying again…" });
      flushSoon(5000);
      return "waiting";
    }
  }
}

/** Changes the account first and the page after. If the account can't be changed, nothing is, and this throws an Error worth showing. */
async function sendFirst(change: (data: SavedData) => SavedData): Promise<void> {
  // A save already on its way could land after this one and undo it.
  while (sending) await sending;
  clearTimeout(timer);
  const before = state.current;
  const target = change(before);
  let failed: Response | null = null;
  const attempt = async (): Promise<Outcome> => {
    const changes = diffData(state.saved, target);
    const res = changes && (await send("/api/me", "PATCH", JSON.stringify(changes)).catch(() => Response.error()));
    if (res && !res.ok) {
      failed = res;
      return "refused";
    }
    set({ saved: target, current: state.current === before ? target : change(state.current), problem: null });
    return "saved";
  };
  sending = attempt().finally(() => {
    sending = null;
  });
  await sending;
  // Edits made meanwhile, and any the timer was about to send.
  if (state.current !== state.saved) flushSoon(400);
  if (failed) throw new Error(whyNot(failed));
}

function whyNot({ status }: Response): string {
  if (status === 401 || status === 409) return "You’ve been logged out. Log in and try again.";
  return status ? "Something went wrong. Try again in a moment." : "Check your connection and try again.";
}

const fileIds = ({ scenes }: Collection) => scenes.flatMap(filesUsedBy);

function update(change: (data: SavedData) => SavedData) {
  if (state.account.status === "loading") {
    waiting.push(() => update(change));
  } else if (state.account.status === "guest") {
    const before = guestData();
    const next = change(before);
    saveGuestData(next);
    // In an account, the server does this.
    const kept = new Set(fileIds(next.additions));
    for (const id of fileIds(before.additions)) if (!kept.has(id)) fileStore.remove(id).catch(() => {});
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

/** The server won't take the file, for a reason worth showing. */
class Refused extends Error {}

const filePath = (fileId: string) => `/api/me/files/${encodeURIComponent(fileId)}`;

async function uploadFile(fileId: string, file: Blob, onProgress: (fraction: number) => void) {
  const step = async (body: object) => {
    const res = await send(filePath(fileId), "POST", JSON.stringify(body));
    const answer = (await res.json().catch(() => ({}))) as { complete?: boolean; error?: string };
    if (res.status === 400 || res.status === 413) throw new Refused(answer.error);
    if (!res.ok) throw new Error(`The upload answered ${res.status}`);
    return answer.complete;
  };
  if (await step({ step: "start", size: file.size })) return;
  const parts = partCount(file.size);
  for (let part = 0; part < parts; part++) {
    const bytes = file.slice(part * PART_SIZE, (part + 1) * PART_SIZE);
    for (let attempt = 1; ; attempt++) {
      const res = await send(`${filePath(fileId)}?part=${part}`, "PUT", bytes).catch(() => null);
      if (res?.ok) break;
      if (attempt === 3 || (res && res.status < 500)) throw new Error("The upload was cut off");
      await new Promise((r) => setTimeout(r, attempt * 1000));
    }
    onProgress((part + 1) / parts);
  }
  await step({ step: "finish" });
}

const isGuest = () => state.account.status === "guest";

export const accountStore = {
  getAccount: () => state.account,
  getServerAccount: () => LOADING,
  getProblem: () => state.problem,
  getNotice: () => state.notice,
  getLog: () => (isGuest() ? guest.log.get() : state.current.log),
  getAdditions: () => (isGuest() ? guest.additions.get() : state.current.additions),
  getLikes: () => (isGuest() ? guest.likes.get() : state.current.likes),
  getFollows: () => (isGuest() ? guest.follows.get() : state.current.follows),
  updateLog: (change: (log: Log) => Log) => update((d) => ({ ...d, log: change(d.log) })),
  updateAdditions: (change: (c: Collection) => Collection) =>
    update((d) => ({ ...d, additions: change(d.additions) })),
  updateLikes: (change: (likes: Marks) => Marks) => update((d) => ({ ...d, likes: change(d.likes) })),
  updateFollows: (change: (follows: Marks) => Marks) => update((d) => ({ ...d, follows: change(d.follows) })),

  /** For changes nobody should believe were made when they weren't. Throws an Error worth showing, with nothing changed. */
  async updateOnceSaved(change: (data: SavedData) => SavedData): Promise<void> {
    if (state.account.status === "loading") throw new Error("Still loading. Try again in a moment.");
    if (isGuest()) update(change);
    else await sendFirst(change);
  },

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

  /** Where to load an uploaded file from, or undefined while that isn't known. */
  getFile(fileId: string): string | undefined {
    // Right after log-in, a guest's file may still be on its way to the account.
    return fileStore.get(fileId) ?? (userId() ? filePath(fileId) : undefined);
  },
  /** Stores a file and gives its id. Throws an Error worth showing. */
  async saveFile(file: Blob, onProgress: (fraction: number) => void): Promise<string> {
    if (state.account.status === "loading") throw new Error("Still loading. Try again in a moment.");
    if (file.size > MAX_FILE) throw new Error(`That file is too big. The limit is ${MAX_FILE / 1024 / 1024} MB.`);
    const fileId = crypto.randomUUID?.() ?? `f${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
    try {
      if (isGuest()) await fileStore.save(fileId, file);
      else await uploadFile(fileId, file, onProgress);
    } catch (error) {
      if (error instanceof Refused) throw error;
      throw new Error(isGuest() ? "This browser has no room for that file." : "The upload didn’t finish. Check your connection and try again.");
    }
    return fileId;
  },
  /** Sends changes now. False when the account refused them, so they should be undone. */
  saveNow: async (): Promise<boolean> => (await flush()) !== "refused",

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
    const stops = [...Object.values(guest).map((store) => store.subscribe(listener)), photoStore.subscribe(listener), fileStore.subscribe(listener)];
    return () => {
      listeners.delete(listener);
      stops.forEach((stop) => stop());
    };
  },
};
