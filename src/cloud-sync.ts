import { native } from "./native";
import { listSnapshots, commitSaveArchive, downloadSaveData } from "./cloud";
import type { SaveArchive } from "./cloud";
import type { Library, Snapshot } from "./types";
import { saveSyncAction } from "./save-sync-policy.mjs";
export type SavePreview = {
  source: string;
  supported: boolean;
  warnings: string[];
  fingerprint: string;
  count: number;
  bytes: number;
  files: { logical: string; path: string; bytes: number; sha256: string }[];
  locations: { id: string; path: string }[];
};
export type SaveState = {
  snapshotId: string | null;
  fingerprint: string;
  pending: boolean;
  updatedAt?: string;
};
export type SaveChoice = "local" | "cloud";
export class SaveConflict extends Error {
  constructor(
    public gameId: string,
    public local: SavePreview,
    public remote: Snapshot,
  ) {
    super("Both this PC and the cloud have progress that needs your choice.");
    this.name = "SaveConflict";
  }
}
const locks = new Map<string, Promise<unknown>>();
function exclusive<T>(
  user: string,
  game: string,
  task: () => Promise<T>,
): Promise<T> {
  const key = `${user}/${game}`,
    before = locks.get(key) || Promise.resolve();
  const run = before.catch(() => {}).then(task);
  locks.set(key, run);
  return run.finally(() => {
    if (locks.get(key) === run) locks.delete(key);
  });
}
export const scanSaves = (user: string, gameId: string) =>
  native<SavePreview>("save_scan", { user, gameId });
export const getSaveState = (user: string, gameId: string) =>
  native<SaveState>("save_state", { user, gameId });
export const setSaveState = (user: string, gameId: string, state: SaveState) =>
  native("save_state", { user, gameId, state });
async function acknowledge(
  user: string,
  game: string,
  snapshot: Snapshot | null,
  fingerprint: string,
  pending = false,
) {
  await setSaveState(user, game, {
    snapshotId: snapshot?.id || null,
    fingerprint,
    pending,
  });
}
async function upload(
  user: string,
  game: string,
  preview: SavePreview,
  remote: Snapshot | null,
  live = false,
) {
  const archive = await native<SaveArchive>(
    live ? "save_live_pack" : "save_pack",
    {
      user,
      gameId: game,
      expected: preview.fingerprint,
    },
  );
  const result = await commitSaveArchive(
    user,
    game,
    archive,
    remote?.id || null,
  );
  await acknowledge(user, game, result, archive.contentHash, live);
  return result;
}
async function restore(
  user: string,
  game: string,
  preview: SavePreview,
  remote: Snapshot,
) {
  const data = await downloadSaveData(remote);
  const result =
    remote.format === 2
      ? await native<{ recovery: string; fingerprint: string }>(
          "save_restore",
          {
            user,
            gameId: game,
            data,
            sha256: remote.sha256,
            expected: preview.fingerprint,
          },
        )
      : await native<{ recovery: string; fingerprint: string }>(
          "save_legacy_restore",
          {
            user,
            gameId: game,
            data,
            sha256: remote.sha256,
            expected: preview.fingerprint,
          },
        );
  const after = await scanSaves(user, game);
  await acknowledge(user, game, remote, after.fingerprint);
  return result;
}
export async function syncGameSaves(
  user: string,
  game: string,
  choice?: SaveChoice,
  expectedRemote?: string,
) {
  return exclusive(user, game, async () => {
    const preview = await scanSaves(user, game),
      snapshots = await listSnapshots(user, game),
      remote = snapshots[0] || null,
      state = await getSaveState(user, game);
    if (expectedRemote && remote?.id !== expectedRemote) {
      if (remote) throw new SaveConflict(game, preview, remote);
      throw Error(
        "The selected cloud version is no longer available. Sync again.",
      );
    }
    let action = choice
      ? choice === "local"
        ? "upload"
        : "restore"
      : saveSyncAction({
          local: preview.fingerprint,
          remoteHash: remote?.content_hash,
          remoteId: remote?.id,
          state,
        });
    if (choice === "cloud" && !remote)
      throw Error("No cloud save is available to restore.");
    try {
      if (action === "conflict") throw new SaveConflict(game, preview, remote!);
      if (action === "upload") {
        if (!preview.count)
          throw Error("There are no local save files to upload.");
        const saved = await upload(user, game, preview, remote);
        return { action, snapshot: saved, preview };
      }
      if (action === "restore") {
        const result = await restore(user, game, preview, remote!);
        return { action, snapshot: remote, preview, recovery: result.recovery };
      }
      await acknowledge(user, game, remote, preview.fingerprint);
      return { action, snapshot: remote, preview };
    } catch (error) {
      if (
        String(error).includes("CLOUD_SAVE_CONFLICT") ||
        String(error).includes("SAVE_LOCAL_CHANGED")
      ) {
        const latest = (await listSnapshots(user, game))[0];
        if (latest)
          throw new SaveConflict(game, await scanSaves(user, game), latest);
      }
      throw error;
    }
  });
}
// A live backup only reads and uploads. It never restores files into a running game.
export async function backupPlayingSaves(user: string, game: string) {
  return exclusive(user, game, async () => {
    const preview = await native<SavePreview>("save_live_scan", {
      user,
      gameId: game,
    });
    if (!preview.count) return { action: "empty", preview };
    const remote = (await listSnapshots(user, game))[0] || null;
    const state = await getSaveState(user, game);
    const action = saveSyncAction({
      local: preview.fingerprint,
      remoteHash: remote?.content_hash,
      remoteId: remote?.id,
      state,
    });
    if (action === "restore" || action === "conflict")
      throw Error(
        "Cloud progress changed on another device. Close the game and sync before replacing either copy.",
      );
    // Identical saves are already in the cloud; a duplicate copy would only use up storage
    // and push a different, older version out of the retained set.
    if (remote && remote.content_hash === preview.fingerprint) {
      await acknowledge(user, game, remote, preview.fingerprint, true);
      return { action: "unchanged", snapshot: remote, preview };
    }
    try {
      const snapshot = await upload(user, game, preview, remote, true);
      return { action: "upload", snapshot, preview };
    } catch (error) {
      if (String(error).includes("CLOUD_SAVE_CONFLICT"))
        throw Error(
          "Cloud progress changed during backup. Close the game and sync before replacing either copy.",
        );
      throw error;
    }
  });
}
export async function uploadSnapshot(user: string, game: string) {
  return exclusive(user, game, async () => {
    const preview = await scanSaves(user, game);
    const latest = (await listSnapshots(user, game))[0] || null;
    return upload(user, game, preview, latest);
  });
}
export async function restoreSnapshot(
  user: string,
  snapshot: Snapshot,
): Promise<string> {
  return exclusive(user, snapshot.game_id, async () => {
    const game = snapshot.game_id,
      preview = await scanSaves(user, game),
      head = (await listSnapshots(user, game))[0] || null;
    const data = await downloadSaveData(snapshot);
    const result = await native<{ recovery: string }>(
      snapshot.format === 2 ? "save_restore" : "save_legacy_restore",
      {
        user,
        gameId: game,
        data,
        sha256: snapshot.sha256,
        expected: preview.fingerprint,
      },
    );
    await acknowledge(user, game, head, head?.content_hash || "", true);
    const restored = await scanSaves(user, game);
    await upload(user, game, restored, head);
    return result.recovery;
  });
}
export async function markSavePending(user: string, game: string) {
  const state = await getSaveState(user, game);
  await setSaveState(user, game, { ...state, pending: true });
}
export async function retryPendingSaves(
  user: string,
  library: Library,
  onError: (game: string, error: unknown) => void,
) {
  const states = await native<Record<string, SaveState>>("save_state", {
    user,
  });
  for (const [id, state] of Object.entries(states))
    if (
      state.pending &&
      library.games.some((game) => game.id === id && !game.deleted) &&
      library.installs[id]?.auto_cloud !== false &&
      !library.active.some((game) => game.game_id === id)
    ) {
      try {
        await syncGameSaves(user, id);
      } catch (error) {
        if (!/Close the game/i.test(String(error))) onError(id, error);
      }
    }
}
