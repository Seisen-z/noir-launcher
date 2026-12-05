import { useEffect, useState } from "react";
import { Check, Cloud, CloudOff, Download, RefreshCw } from "lucide-react";
import { Art, Modal } from "./components";
import { listSnapshots } from "./cloud";
import type { Game, Snapshot } from "./types";

const ago = (iso: string) => {
  const seconds = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  if (seconds < 90) return "just now";
  if (seconds < 3600) return `${Math.round(seconds / 60)} min ago`;
  if (seconds < 86400) return `${Math.round(seconds / 3600)} h ago`;
  return `${Math.round(seconds / 86400)} d ago`;
};

type Status = "playing" | "off" | "empty" | "synced";

/** Per-game backup status as cards. Backups are automatic, so there is nothing to press here except Restore. */
export function CloudSaves({
  user,
  games,
  playing,
  autoSync,
  busy,
  onRestore,
  onToggle,
}: {
  user: string;
  games: Game[];
  playing: string[];
  autoSync: (gameId: string) => boolean;
  busy: boolean;
  onRestore: (snapshot: Snapshot) => void;
  onToggle: (gameId: string, enabled: boolean) => void;
}) {
  const [versions, setVersions] = useState<Record<string, Snapshot[]>>({});
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const key = games.map((g) => g.id).join("|");
  const playingKey = playing.join("|");
  useEffect(() => {
    let live = true;
    const load = async () => {
      try {
        const entries = await Promise.all(
          games.map(
            async (g) => [g.id, await listSnapshots(user, g.id)] as const,
          ),
        );
        if (live) {
          setVersions(Object.fromEntries(entries));
          setFailed(false);
        }
      } catch {
        if (live) setFailed(true);
      }
    };
    void load();
    const timer = window.setInterval(load, 30_000);
    return () => {
      live = false;
      window.clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, key, playingKey]);

  const status = (g: Game): Status =>
    !autoSync(g.id)
      ? "off"
      : playing.includes(g.id)
        ? "playing"
        : (versions[g.id]?.length ?? 0) === 0
          ? "empty"
          : "synced";
  const label = (g: Game, s: Status) => {
    const latest = versions[g.id]?.[0];
    return s === "off"
      ? "Auto sync off"
      : s === "playing"
        ? "Syncing while you play"
        : s === "empty"
          ? "Waiting for first backup"
          : `Backed up ${ago(latest!.created_at)}`;
  };
  const current = games.find((g) => g.id === open);
  return (
    <>
      {failed && (
        <p className="form-error">
          Could not reach your cloud right now. Showing the last known status.
        </p>
      )}
      <div className="cloud-grid">
        {games.map((g, index) => {
          const s = status(g);
          const list = versions[g.id] ?? [];
          return (
            <button
              key={g.id}
              className="cloud-card"
              style={{ "--i": Math.min(index, 14) } as React.CSSProperties}
              onClick={() => setOpen(g.id)}
              aria-label={`${g.title} cloud saves`}
            >
              <span className="cloud-card__art">
                <Art src={g.image} title={g.title} portrait />
                <span className={`cloud-card__badge cloud-card__badge--${s}`}>
                  {s === "off" ? (
                    <CloudOff size={12} />
                  ) : s === "playing" ? (
                    <RefreshCw size={12} className="spin" />
                  ) : s === "synced" ? (
                    <Check size={12} />
                  ) : (
                    <Cloud size={12} />
                  )}
                  {s === "off"
                    ? "Off"
                    : s === "playing"
                      ? "Syncing"
                      : s === "synced"
                        ? "Synced"
                        : "Pending"}
                </span>
              </span>
              <strong>{g.title}</strong>
              <small>{label(g, s)}</small>
              <small className="cloud-card__versions">
                {list.length} version{list.length === 1 ? "" : "s"}
                {list[0]
                  ? ` · ${(list[0].bytes / 1048576).toFixed(1)} MiB`
                  : ""}
              </small>
            </button>
          );
        })}
      </div>
      {current && (
        <Modal title={current.title} onClose={() => setOpen(null)}>
          <div className="ach-modal-body">
            <label className="cloud-toggle">
              <input
                type="checkbox"
                checked={autoSync(current.id)}
                disabled={busy}
                onChange={(e) => onToggle(current.id, e.target.checked)}
              />
              <span>
                Back up automatically
                <small>
                  Before play, every 5 minutes while playing, and after the game
                  closes.
                </small>
              </span>
            </label>
            {(versions[current.id] ?? []).length === 0 ? (
              <p className="muted">
                No cloud versions yet. The first backup happens automatically
                after you play.
              </p>
            ) : (
              (versions[current.id] ?? []).map((s) => (
                <div className="snapshot" key={s.id}>
                  <span className="snapshot-icon">
                    <Cloud size={20} />
                  </span>
                  <div>
                    <strong>{new Date(s.created_at).toLocaleString()}</strong>
                    <small>
                      {(s.bytes / 1048576).toFixed(2)} MiB - Verified checksum
                    </small>
                  </div>
                  <button
                    className="button subtle small"
                    disabled={busy || playing.includes(s.game_id)}
                    onClick={() => {
                      setOpen(null);
                      onRestore(s);
                    }}
                  >
                    <Download size={15} />
                    Restore
                  </button>
                </div>
              ))
            )}
            <small className="muted">
              Close the game before restoring. A local recovery copy is kept
              first.
            </small>
          </div>
        </Modal>
      )}
    </>
  );
}
