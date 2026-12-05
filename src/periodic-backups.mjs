export const BACKUP_INTERVAL_MS = 5 * 60 * 1000;
export function startPeriodicBackups({
  running,
  backup,
  onSaved,
  onError,
  schedule = setInterval,
  cancel = clearInterval,
}) {
  let stopped = false,
    inFlight = false;
  const tick = async () => {
    if (stopped || inFlight) return;
    inFlight = true;
    try {
      const games = await running();
      for (const game of games) {
        if (stopped) break;
        try {
          const result = await backup(game);
          if (!stopped && result?.action === "upload") await onSaved(game);
        } catch (error) {
          if (!stopped) onError(game, error);
        }
      }
    } catch (error) {
      if (!stopped) onError(null, error);
    } finally {
      inFlight = false;
    }
  };
  const timer = schedule(tick, BACKUP_INTERVAL_MS);
  return () => {
    stopped = true;
    cancel(timer);
  };
}
