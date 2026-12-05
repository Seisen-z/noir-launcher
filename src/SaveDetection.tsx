import { useEffect, useState } from "react";
import { Cloud, FolderOpen, RefreshCw, CheckCircle2 } from "lucide-react";
import { scanSaves } from "./cloud-sync";
import type { SavePreview } from "./cloud-sync";
import { native } from "./native";
import { useToast } from "./Toasts";
import type { Game, Install } from "./types";
export function SaveDetection({
  user,
  game,
  install,
  active,
  disabled,
  onToggle,
  onSync,
}: {
  user: string;
  game: Game;
  install?: Install;
  active: boolean;
  disabled: boolean;
  onToggle: (enabled: boolean) => void;
  onSync: () => Promise<void>;
}) {
  const [preview, setPreview] = useState<SavePreview | null>(null),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(false);
  const notify = useToast();
  const detect = async () => {
    setLoading(true);
    setError("");
    try {
      setPreview(await scanSaves(user, game.id));
    } catch (error) {
      setPreview(null);
      setError(String(error));
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => {
    let cancelled = false;
    setPreview(null);
    setError("");
    if (active) {
      setError(
        "The game is running. Five-minute backups continue; close it to inspect locations or restore saves.",
      );
      return;
    }
    setLoading(true);
    scanSaves(user, game.id)
      .then((result) => {
        if (!cancelled) setPreview(result);
      })
      .catch((error) => {
        if (!cancelled) setError(String(error));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [
    user,
    game.id,
    install?.save_dir,
    install?.executable,
    JSON.stringify(install?.save_dirs),
    active,
  ]);
  return (
    <section className="save-detection" aria-label="Game save detection">
      <div className="save-detection-heading">
        <div>
          <h3>
            <Cloud size={17} /> Save locations
          </h3>
          <p>Detected for this game on this PC.</p>
        </div>
        <button
          className="button subtle small"
          disabled={disabled || loading || active}
          onClick={detect}
        >
          <RefreshCw size={13} className={loading ? "spin" : ""} />
          Detect saves
        </button>
      </div>
      <label className="settings-check">
        <input
          type="checkbox"
          checked={install?.auto_cloud !== false}
          disabled={disabled}
          onChange={(event) => onToggle(event.target.checked)}
        />
        Automatically sync before play, every 5 minutes, and after the game
        closes
      </label>
      {loading ? (
        <p className="muted">Looking for save files...</p>
      ) : error ? (
        <p className="form-error">{error}</p>
      ) : (
        preview && (
          <>
            <div className="save-detection-summary">
              <CheckCircle2 size={15} />
              <strong>{preview.count} save files</strong>
              <span>{(preview.bytes / 1048576).toFixed(2)} MiB</span>
              <small>{preview.source}</small>
            </div>
            {!preview.supported && (
              <p className="muted">
                No automatic mapping was found. Choose this game's save folder
                to enable cloud backups.
              </p>
            )}
            {preview.supported && !preview.count && (
              <p className="muted">
                No local saves yet. Play and save once, or restore an existing
                cloud version.
              </p>
            )}
            {preview.warnings.map((warning) => (
              <p className="save-warning" key={warning}>
                {warning}
              </p>
            ))}
            {preview.count > 0 && (
              <details className="save-file-list">
                <summary>View detected files and locations</summary>
                <ul>
                  {preview.files.map((file) => (
                    <li key={file.logical}>
                      <code>{file.path}</code>
                      <span>{(file.bytes / 1024).toFixed(1)} KiB</span>
                    </li>
                  ))}
                </ul>
                {preview.count > preview.files.length && (
                  <p className="muted">
                    Showing {preview.files.length} of {preview.count} files.
                  </p>
                )}
              </details>
            )}
          </>
        )
      )}
      <div className="save-detection-actions">
        <button
          className="button subtle small"
          disabled={disabled || loading || active}
          onClick={async () => {
            await onSync();
            await detect();
          }}
        >
          <Cloud size={14} />
          Sync now
        </button>
        <button
          className="button subtle small"
          disabled={disabled || loading || active}
          onClick={async () => {
            setLoading(true);
            try {
              const result = await native<{ games: number }>(
                "save_mapping_update",
              );
              notify({
                kind: "success",
                title: "Save mappings updated",
                body: `${result.games.toLocaleString()} game mappings are available.`,
              });
              await detect();
            } catch (error) {
              notify({
                kind: "error",
                title: "Save mapping update failed",
                body: String(error),
              });
            } finally {
              setLoading(false);
            }
          }}
        >
          Update mappings
        </button>
      </div>
    </section>
  );
}
