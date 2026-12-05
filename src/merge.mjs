export function mergeRecords(local, remote) {
  const map = new Map(remote.map((item) => [item.id, item]));
  for (const item of local) {
    const old = map.get(item.id);
    if (!old || Date.parse(item.updated_at) > Date.parse(old.updated_at))
      map.set(item.id, item);
  }
  return [...map.values()];
}
export function mergeSessions(local, remote) {
  const map = new Map(remote.map((item) => [item.id, item]));
  for (const item of local) {
    const old = map.get(item.id);
    if (!old || item.seconds > old.seconds) map.set(item.id, item);
  }
  return [...map.values()];
}
