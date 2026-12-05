import { createClient } from "@supabase/supabase-js";
import { desktop, native } from "./native";
import { mergeRecords, mergeSessions } from "./merge.mjs";
import type { Library, Snapshot } from "./types";

const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_ANON_KEY;
export const configured = !!url && !!key;
const storage = {
  getItem: async (_key: string): Promise<string | null> =>
    desktop ? native("secret_get") : null,
  setItem: async (_key: string, value: string) => {
    if (desktop) await native("secret_set", { value });
  },
  removeItem: async (_key: string) => {
    if (desktop) await native("secret_set", { value: null });
  },
};
export const cloud = createClient(
  url || "https://unconfigured.supabase.co",
  key || "unconfigured",
  {
    auth: {
      storage,
      storageKey: "panther-account",
      persistSession: desktop,
      autoRefreshToken: true,
      detectSessionInUrl: false,
    },
  },
);
function check(error: { message: string } | null) {
  if (error) {
    if (
      /schema cache|does not exist|Could not find.*panther/i.test(error.message)
    )
      throw new Error(
        "Cloud setup is pending. Run supabase/migrations/001_panther.sql in your Supabase SQL Editor.",
      );
    throw new Error(error.message);
  }
}
async function allRows(
  table: "panther_library" | "panther_sessions",
  user: string,
) {
  const rows: Record<string, unknown>[] = [];
  for (let offset = 0; ; offset += 1000) {
    const result = await cloud
      .from(table)
      .select("*")
      .eq("user_id", user)
      .order("id")
      .range(offset, offset + 999);
    check(result.error);
    rows.push(...(result.data ?? []));
    if ((result.data?.length ?? 0) < 1000) return rows;
  }
}
/** Tiny database read (a few bytes) so the project is not treated as inactive while Noir is open. */
export async function keepAlive(): Promise<void> {
  await cloud.from("panther_preferences").select("user_id").limit(1);
}
export type SchemaItem = {
  id: string;
  name: string;
  description: string;
  image: string;
  rarity: number | null;
};
/** Achievement list (names, descriptions, icons) from Noir's server; no key needed on this PC. */
export async function fetchAchievementSchema(
  appId: string,
): Promise<SchemaItem[]> {
  const { data, error } = await cloud.functions.invoke("achievement-schema", {
    body: { appid: appId },
  });
  check(error);
  return Array.isArray(data?.achievements) ? data.achievements : [];
}
export async function syncLibrary(
  user: string,
  local: Library,
): Promise<Library> {
  const { error } = await cloud.rpc("panther_merge_state", {
    p_games: local.games,
    p_sessions: local.sessions,
    p_preferences: local.preferences,
  });
  check(error);
  const [games, sessions, preferences] = await Promise.all([
    allRows("panther_library", user),
    allRows("panther_sessions", user),
    cloud
      .from("panther_preferences")
      .select("data")
      .eq("user_id", user)
      .maybeSingle(),
  ]);
  check(preferences.error);
  const merged = {
    ...local,
    games: mergeRecords(local.games, games),
    sessions: mergeSessions(local.sessions, sessions),
    preferences:
      preferences.data?.data &&
      preferences.data.data.updated_at >= local.preferences.updated_at
        ? preferences.data.data
        : local.preferences,
  };
  return native<Library>("save_library", { user, library: merged });
}
export async function listSnapshots(
  user: string,
  game: string,
): Promise<Snapshot[]> {
  const { data, error } = await cloud
    .from("panther_snapshots")
    .select("*")
    .eq("user_id", user)
    .eq("game_id", game)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(50);
  check(error);
  return data ?? [];
}
function decodeBase64(data: string) {
  return Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
}
function encodeBase64(bytes: Uint8Array) {
  const chunks: string[] = [];
  for (let i = 0; i < bytes.length; i += 32768)
    chunks.push(String.fromCharCode(...bytes.subarray(i, i + 32768)));
  return btoa(chunks.join(""));
}
export type SaveArchive = {
  data: string;
  sha256: string;
  bytes: number;
  format: number;
  contentHash: string;
  locations: string[];
};
export async function cleanupSaveArchives(user: string) {
  const session = await cloud.auth.getSession();
  if (session.data.session?.user.id !== user) return;
  const queued = await cloud
    .from("panther_save_cleanup")
    .select("object_path")
    .eq("user_id", user)
    .order("created_at")
    .limit(100);
  check(queued.error);
  const paths = (queued.data || []).map((row) => row.object_path as string);
  if (!paths.length) return;
  const removed = await cloud.storage.from("panther-saves").remove(paths);
  check(removed.error);
  const cleared = await cloud
    .from("panther_save_cleanup")
    .delete()
    .eq("user_id", user)
    .in("object_path", paths);
  check(cleared.error);
}
async function committedSnapshot(user: string, snapshot: Snapshot) {
  // Failed cleanup stays queued; it must not turn a committed backup into a failed upload.
  try {
    await cleanupSaveArchives(user);
  } catch {
    /* Retried after reconnect and on the next commit. */
  }
  return snapshot;
}
export async function commitSaveArchive(
  user: string,
  game: string,
  archive: SaveArchive,
  expected: string | null,
): Promise<Snapshot> {
  const session = await cloud.auth.getSession();
  if (session.data.session?.user.id !== user)
    throw Error("Your account changed. Sign in again before syncing saves.");
  await syncLibrary(user, await native<Library>("library", { user }));
  const id = crypto.randomUUID(),
    path = `${user}/${game}/${id}.zip`;
  const uploaded = await cloud.storage
    .from("panther-saves")
    .upload(path, decodeBase64(archive.data), {
      contentType: "application/zip",
      upsert: false,
    });
  check(uploaded.error);
  const saved = await cloud.rpc("panther_commit_snapshot", {
    p_expected: expected,
    p_snapshot: {
      id,
      game_id: game,
      object_path: path,
      sha256: archive.sha256,
      bytes: archive.bytes,
      format: archive.format,
      content_hash: archive.contentHash,
      locations: archive.locations,
    },
  });
  if (saved.error) {
    // A lost HTTP response can follow a successful commit. Keep the uploaded object
    // unless the server explicitly rejected the transaction.
    const code = saved.error.code || "";
    if (
      code === "PT409" ||
      code.startsWith("23") ||
      code.startsWith("22") ||
      code === "42501" ||
      code.startsWith("PGRST")
    ) {
      await cloud.storage.from("panther-saves").remove([path]);
    } else {
      const confirmed = await cloud
        .from("panther_snapshots")
        .select("*")
        .eq("user_id", user)
        .eq("id", id)
        .maybeSingle();
      if (confirmed.data && !confirmed.error)
        return committedSnapshot(user, confirmed.data as Snapshot);
    }
    check(saved.error);
  }
  return committedSnapshot(user, saved.data as Snapshot);
}
export async function downloadSaveData(snapshot: Snapshot): Promise<string> {
  const { data, error } = await cloud.storage
    .from("panther-saves")
    .download(snapshot.object_path);
  check(error);
  if (!data) throw Error("This cloud save could not be downloaded.");
  if (data.size > 64 * 1024 * 1024)
    throw Error("The save archive exceeds 64 MiB.");
  return encodeBase64(new Uint8Array(await data.arrayBuffer()));
}
