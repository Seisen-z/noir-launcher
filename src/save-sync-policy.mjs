export function saveSyncAction({ local, remoteHash, remoteId, state }) {
  if (!remoteId) return local ? "upload" : "empty";
  if (local && remoteHash && local === remoteHash) return "acknowledge";
  if (!local) return "restore";
  if (!state?.snapshotId) return "conflict";
  if (remoteId === state.snapshotId)
    return local === state.fingerprint ? "unchanged" : "upload";
  if (local === state.fingerprint) return "restore";
  return "conflict";
}
