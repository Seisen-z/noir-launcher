import { Art } from "./components";
import {
  Pause,
  Play,
  RefreshCw,
  FolderOpen,
  Trash2,
  X,
  ChevronDown,
} from "lucide-react";
import {
  downloadBytes,
  downloadRate,
  downloadEta,
  downloadPhase,
} from "./Downloads";
import type { DownloadJob } from "./types";
export function downloadWorking(job: DownloadJob) {
  return (
    job.preparation?.enabled &&
    (["extracting", "scanning", "installing"].includes(job.preparation.state) ||
      (job.preparation.state === "queued" &&
        (job.transferComplete || job.status === "complete")))
  );
}
export function downloadHistory(job: DownloadJob) {
  return (
    ["complete", "error", "removed"].includes(job.status) &&
    !downloadWorking(job)
  );
}
export function canRemoveHistory(job: DownloadJob) {
  return job.canRemove ?? downloadHistory(job);
}
export function DownloadCard({
  job,
  pending,
  megabytes,
  onControl,
  onFiles,
  onPlay,
  onOpen,
  playing,
  playPending,
  onConnect,
  onRemove,
}: {
  job: DownloadJob;
  pending: boolean;
  megabytes: boolean;
  onControl: (job: DownloadJob, command: string) => void;
  onFiles: (job: DownloadJob) => void;
  onPlay: (id: string) => void;
  onOpen: (job: DownloadJob) => void;
  playing: boolean;
  playPending: boolean;
  onConnect: (id: string) => void;
  onRemove: (job: DownloadJob) => void;
}) {
  const history = downloadHistory(job),
    working = downloadWorking(job),
    ready = job.preparation?.state === "ready" && job.preparation.linked;
  const finished =
    job.transferComplete || ["complete", "seeding"].includes(job.status);
  const progress = job.total
    ? Math.min(100, (job.completed / job.total) * 100)
    : 0;
  const phase = ready
    ? "Ready to play"
    : job.preparation?.state === "needs_attention"
      ? "Needs attention"
      : job.preparation?.state === "installer_ready"
        ? "Setup ready"
        : working
          ? (
              {
                queued: "Preparation queued",
                extracting: "Extracting",
                scanning: "Detecting game",
                installing: "Installing",
              } as Record<string, string>
            )[job.preparation!.state]
          : downloadPhase(job);
  const steamId = /^steam:([0-9]+)$/.exec(job.gameId)?.[1];
  const image =
    job.image ||
    job.preparation?.image ||
    (steamId
      ? `https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${steamId}/header.jpg`
      : "");
  const date = new Date(job.createdAt);
  return (
    <article
      className={`download-card download-job ${history ? "is-history" : "is-active"}`}
    >
      <button
        className="download-art"
        aria-label={`Open ${job.title} game page`}
        onClick={() => onOpen(job)}
      >
        <Art src={image} title={job.title} />
        {ready && (
          <span className="download-art-badge">
            {playing ? "Playing" : "Ready"}
          </span>
        )}
      </button>
      <div className="download-info">
        <header>
          <div className="download-title">
            <h2>
              <button className="game-page-link" onClick={() => onOpen(job)}>
                {job.title}
              </button>
            </h2>
            <p>
              {job.source || "Custom source"}
              {history && !Number.isNaN(date.getTime()) && (
                <span>
                  {" "}
                  -{" "}
                  {date.toLocaleDateString(undefined, {
                    month: "short",
                    day: "numeric",
                  })}
                </span>
              )}
            </p>
          </div>
          <span
            className={`transfer-status ${job.status} ${job.preparation?.state || ""}`}
          >
            {phase}
          </span>
        </header>
        {!history && (
          <progress
            max="100"
            value={progress}
            aria-label={`${job.title} download progress`}
          />
        )}
        <div className="download-metrics">
          <span>
            {downloadBytes(job.completed)}
            {job.total ? ` / ${downloadBytes(job.total)}` : ""}
            {!history && job.total ? ` (${progress.toFixed(1)}%)` : ""}
          </span>
          {["active", "seeding"].includes(job.status) && (
            <span>
              {downloadRate(job.speed, megabytes)}
              {downloadEta(job) ? ` - ${downloadEta(job)}` : ""} -{" "}
              {job.connections} connections
              {job.uploadSpeed
                ? ` - Upload ${downloadRate(job.uploadSpeed, megabytes)}`
                : ""}
              {job.seeders ? ` - ${job.seeders} seeders` : ""}
            </span>
          )}
        </div>
        {job.error && <p className="download-attention">{job.error}</p>}
        {job.networkBlocked && (
          <p className="download-attention">
            Selected adapter disconnected. Downloads are paused.
          </p>
        )}
        <div className="download-controls">
          {["active", "waiting", "seeding"].includes(job.status) && (
            <>
              <button
                className="button primary small"
                disabled={pending}
                onClick={() => onControl(job, "pause")}
              >
                <Pause size={14} />
                Pause
              </button>
              <button
                className="icon-button"
                disabled={pending}
                aria-label="Cancel download"
                title="Cancel download"
                onClick={() => onControl(job, "cancel")}
              >
                <X size={16} />
              </button>
            </>
          )}
          {job.status === "paused" && (
            <>
              <button
                className="button primary small"
                disabled={pending}
                onClick={() => onControl(job, "resume")}
              >
                <Play size={14} />
                Resume
              </button>
              <button
                className="icon-button"
                disabled={pending}
                aria-label="Cancel download"
                title="Cancel download"
                onClick={() => onControl(job, "cancel")}
              >
                <X size={16} />
              </button>
            </>
          )}
          {job.status === "seeding" && (
            <button
              className="button subtle small"
              disabled={pending}
              onClick={() => onControl(job, "stop_seeding")}
            >
              Stop seeding
            </button>
          )}
          {ready && (
            <button
              className="button primary small"
              disabled={pending || playPending || playing}
              onClick={() => onPlay(job.gameId)}
            >
              <Play size={14} />
              {playing ? "Playing" : "Play"}
            </button>
          )}
          {["error", "removed"].includes(job.status) && !working && (
            <button
              className="button subtle small"
              disabled={pending}
              onClick={() => onControl(job, "retry")}
            >
              <RefreshCw size={14} />
              Retry
            </button>
          )}
          <button
            className="icon-button"
            disabled={pending}
            title="Open download folder"
            aria-label="Open folder"
            onClick={() => onControl(job, "folder")}
          >
            <FolderOpen size={17} />
          </button>
          {history && (
            <button
              className="icon-button remove-history"
              disabled={pending || !canRemoveHistory(job)}
              aria-label={`Remove ${job.title} from history`}
              title={
                canRemoveHistory(job)
                  ? "Remove history entry. Game files are kept."
                  : "Wait for download housekeeping or installation to finish."
              }
              onClick={() => onRemove(job)}
            >
              <Trash2 size={16} />
            </button>
          )}
        </div>
      </div>
      <details className="download-details">
        <summary>
          Details <ChevronDown size={13} />
        </summary>
        <div className="download-details-body">
          <dl>
            <div>
              <dt>Download folder</dt>
              <dd>{job.dir}</dd>
            </div>
            {job.preparation?.root && (
              <div>
                <dt>Game files</dt>
                <dd>{job.preparation.root}</dd>
              </div>
            )}
            {job.preparation?.installerTarget && (
              <div>
                <dt>Installation folder</dt>
                <dd>{job.preparation.installerTarget}</dd>
              </div>
            )}
          </dl>
          {job.preparation?.enabled && (
            <p className="preparation-message">{job.preparation.message}</p>
          )}
          {job.preparation?.cleanupMessage && (
            <p className="preparation-message">
              {job.preparation.cleanupMessage}
            </p>
          )}
          {finished && !working && (
            <div className="download-detail-tools">
              {job.preparation?.enabled && (
                <button
                  className="button subtle small"
                  disabled={pending}
                  onClick={() => onControl(job, "game_folder")}
                >
                  Open game files
                </button>
              )}
              {job.preparation?.state === "needs_attention" && (
                <button
                  className="button subtle small"
                  disabled={pending}
                  onClick={() => onControl(job, "prepare")}
                >
                  Retry preparation
                </button>
              )}
              <button
                className="button subtle small"
                disabled={pending}
                onClick={() => onFiles(job)}
              >
                Files / manual setup
              </button>
              <button
                className="button subtle small"
                disabled={pending}
                onClick={() => onConnect(job.gameId)}
              >
                Connect installed game
              </button>
            </div>
          )}
        </div>
      </details>
    </article>
  );
}
