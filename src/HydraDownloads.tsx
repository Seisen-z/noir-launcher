import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import {
  Clock3,
  Download,
  EllipsisVertical,
  Pause,
  Play,
  Settings,
  X,
} from "lucide-react";
import { Art } from "./components";
import { native } from "./native";
import { downloadBytes, downloadPhase, downloadRate, speedHistory } from "./Downloads";
import { canRemoveHistory, downloadHistory, downloadWorking } from "./DownloadCard";
import type { DownloadJob } from "./types";

type Assets = { hero?: string; logo?: string };
const assetCache = new Map<string, Assets>();

function useAssets(job?: DownloadJob): Assets {
  const [assets, setAssets] = useState<Assets>({});
  const id = job?.gameId ?? "";
  useEffect(() => {
    const split = id.indexOf(":");
    if (!id || split < 1) {
      setAssets({});
      return;
    }
    const cached = assetCache.get(id);
    if (cached) {
      setAssets(cached);
      return;
    }
    let live = true;
    native<{ assets?: { libraryHeroImageUrl?: string; logoImageUrl?: string } }>(
      "game_details",
      { shop: id.slice(0, split), objectId: id.slice(split + 1) },
    )
      .then((value) => {
        const next = {
          hero: value.assets?.libraryHeroImageUrl,
          logo: value.assets?.logoImageUrl,
        };
        assetCache.set(id, next);
        if (live) setAssets(next);
      })
      .catch(() => live && setAssets({}));
    return () => {
      live = false;
    };
  }, [id]);
  return assets;
}

const eta = (job: DownloadJob) => {
  if (job.status !== "active" || job.speed <= 0 || job.total <= job.completed) return "";
  const minutes = Math.ceil((job.total - job.completed) / job.speed / 60);
  if (minutes < 60) return `in ${minutes} ${minutes === 1 ? "minute" : "minutes"}`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `in about ${hours} ${hours === 1 ? "hour" : "hours"}`;
  return `in about ${Math.round(hours / 24)} days`;
};
const kind = (job: DownloadJob) =>
  /magnet:|\.torrent|torrent/i.test(`${job.source} ${job.gameId}`) || job.seeders !== undefined
    ? "Torrent"
    : job.source || "Direct";

export type Controls = {
  pending: boolean;
  megabytes: boolean;
  playing: (gameId: string) => boolean;
  playPending: boolean;
  onControl: (job: DownloadJob, command: string) => void;
  onFiles: (job: DownloadJob) => void;
  onPlay: (gameId: string) => void;
  onOpen: (job: DownloadJob) => void;
  onConnect: (gameId: string) => void;
  onRemove: (job: DownloadJob) => void;
};

function Kebab({ children }: { children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (event: PointerEvent) =>
      !root.current?.contains(event.target as Node) && setOpen(false);
    const key = (event: KeyboardEvent) => event.key === "Escape" && setOpen(false);
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", key);
    };
  }, [open]);
  return (
    <div className="library__menu" ref={root}>
      <button
        className="download-group__icon-button"
        aria-label="More actions"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <EllipsisVertical size={16} />
      </button>
      {open && (
        <div className="library__menu-panel right" role="menu">
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}

function Hero({ job, c }: { job: DownloadJob; c: Controls }) {
  const assets = useAssets(job);
  const samples = { current: speedHistory(job.gid) };
  const progress = job.total ? Math.min(100, (job.completed / job.total) * 100) : 0;
  const running = ["active", "waiting", "seeding"].includes(job.status);
  const paused = job.status === "paused";
  const max = Math.max(1, samples.current.peak);
  const bars = [...Array(Math.max(0, 100 - samples.current.values.length)).fill(0), ...samples.current.values];
  const image = assets.hero || job.image || job.preparation?.image || "";
  return (
    <section className="download-group download-group--hero">
      <div className="download-group__hero-background">
        {image && <img src={image} alt="" />}
        <div className="download-group__hero-overlay" />
      </div>
      <div className="download-group__hero-content">
        <div className="download-group__hero-logo">
          <button
            className="download-group__hero-logo-button"
            onClick={() => c.onOpen(job)}
            aria-label={`Open ${job.title} game page`}
          >
            {assets.logo ? <img src={assets.logo} alt={job.title} /> : <h1>{job.title}</h1>}
          </button>
        </div>
        <div className="download-group__hero-action-row">
          <div className="download-group__hero-progress-info">
            <div className="download-group__meta">
              <Download size={14} />
              <strong>
                {downloadBytes(job.completed)}
                {job.total ? ` / ${downloadBytes(job.total)}` : ""}
              </strong>
            </div>
            <div className="download-group__meta">
              <Clock3 size={14} />
              <span>
                {job.error
                  ? "Needs attention"
                  : eta(job) || (paused ? "Paused" : downloadPhase(job))}
              </span>
            </div>
          </div>
          <div className="download-group__hero-buttons">
            <span className="download-group__progress-percentage">{progress.toFixed(progress < 10 ? 1 : 0)}%</span>
            {running && (
              <button
                className="download-group__glass-btn"
                disabled={c.pending}
                onClick={() => c.onControl(job, "pause")}
              >
                <Pause size={16} />
                Pause
              </button>
            )}
            {paused && (
              <button
                className="download-group__glass-btn"
                disabled={c.pending}
                onClick={() => c.onControl(job, "resume")}
              >
                <Play size={16} />
                Resume
              </button>
            )}
            <button
              className="download-group__glass-btn"
              disabled={c.pending}
              onClick={() => c.onControl(job, "cancel")}
            >
              <X size={16} />
              Cancel
            </button>
          </div>
        </div>
        <div className="download-group__bar" aria-label={`${job.title} progress`}>
          <div style={{ transform: `scaleX(${progress / 100})` }} />
        </div>
        {(job.error || job.networkBlocked) && (
          <p className="download-group__attention">
            {job.networkBlocked ? "Selected adapter disconnected. Downloads are paused." : job.error}
          </p>
        )}
        <div className="download-group__stats">
          <div className="download-group__stats-info">
            <div>
              <span>NETWORK:</span>
              <strong>{downloadRate(job.speed, c.megabytes)}</strong>
            </div>
            <div>
              <span>PEAK:</span>
              <strong>{downloadRate(samples.current.peak, c.megabytes)}</strong>
            </div>
            <div className="download-group__stats-peers">
              <span>SEEDS:</span> <strong>{job.seeders ?? 0}</strong>, <span>PEERS:</span>{" "}
              <strong>{job.connections}</strong>
            </div>
            <span className="download-group__badge">{kind(job)}</span>
          </div>
          <div className="download-group__graph" aria-hidden="true">
            {bars.map((value, index) => (
              <i key={index} style={{ height: `${Math.max(3, (value / max) * 100)}%` }} />
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

function Row({ job, c }: { job: DownloadJob; c: Controls }) {
  const history = downloadHistory(job);
  const working = downloadWorking(job);
  const ready = job.preparation?.state === "ready" && job.preparation.linked;
  const finished = job.transferComplete || ["complete", "seeding"].includes(job.status);
  const progress = job.total ? Math.min(100, (job.completed / job.total) * 100) : history ? 100 : 0;
  const steamId = /^steam:([0-9]+)$/.exec(job.gameId)?.[1];
  const image =
    job.image ||
    job.preparation?.image ||
    (steamId
      ? `https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${steamId}/header.jpg`
      : "");
  const date = new Date(job.createdAt);
  const phase = ready ? "Ready to play" : downloadPhase(job);
  return (
    <article className="download-group__row">
      <button
        className="download-group__cover"
        onClick={() => c.onOpen(job)}
        aria-label={`Open ${job.title} game page`}
      >
        <Art src={image} title={job.title} />
      </button>
      <div className="download-group__details">
        <button className="download-group__title" onClick={() => c.onOpen(job)}>
          {job.title}
        </button>
        <span className="download-group__badge">{kind(job)}</span>
        <div className="download-group__meta">
          <Download size={14} />
          <span>{job.total ? downloadBytes(job.total) : "Unknown size"}</span>
          {history && !Number.isNaN(date.getTime()) && (
            <span className="download-group__date">
              {date.toLocaleDateString(undefined, { month: "short", day: "numeric" })}
            </span>
          )}
        </div>
        {(job.error || working || job.preparation?.state === "needs_attention") && (
          <p className="download-group__attention">
            {job.error || job.preparation?.message || phase}
          </p>
        )}
      </div>
      <div className="download-group__right">
        {!history && (
          <div className="download-group__row-progress">
            <span>{progress.toFixed(progress < 10 ? 1 : 0)}%</span>
            <div className="download-group__bar small">
              <div style={{ transform: `scaleX(${progress / 100})` }} />
            </div>
          </div>
        )}
        {history && <span className="download-group__phase">{phase}</span>}
        {ready && (
          <button
            className="download-group__primary"
            disabled={c.pending || c.playPending || c.playing(job.gameId)}
            onClick={() => c.onPlay(job.gameId)}
          >
            <Play size={16} />
            {c.playing(job.gameId) ? "Playing" : "Play"}
          </button>
        )}
        {job.status === "paused" && (
          <button
            className="download-group__primary icon"
            aria-label="Resume download"
            disabled={c.pending}
            onClick={() => c.onControl(job, "resume")}
          >
            <Download size={16} />
          </button>
        )}
        {["active", "waiting", "seeding"].includes(job.status) && (
          <button
            className="download-group__primary icon"
            aria-label="Pause download"
            disabled={c.pending}
            onClick={() => c.onControl(job, "pause")}
          >
            <Pause size={16} />
          </button>
        )}
        {["error", "removed"].includes(job.status) && !working && (
          <button
            className="download-group__primary"
            disabled={c.pending}
            onClick={() => c.onControl(job, "retry")}
          >
            Retry
          </button>
        )}
        <Kebab>
          {(close) => {
            const item = (label: string, run: () => void, disabled = false) => (
              <button
                key={label}
                role="menuitem"
                className="library__menu-item"
                disabled={disabled || c.pending}
                onClick={() => {
                  run();
                  close();
                }}
              >
                {label}
              </button>
            );
            return (
              <>
                {item("Open download folder", () => c.onControl(job, "folder"))}
                {job.preparation?.enabled && finished && !working &&
                  item("Open game files", () => c.onControl(job, "game_folder"))}
                {finished && !working && item("Files / manual setup", () => c.onFiles(job))}
                {finished && !working && item("Connect installed game", () => c.onConnect(job.gameId))}
                {job.preparation?.state === "needs_attention" &&
                  item("Retry preparation", () => c.onControl(job, "prepare"))}
                {job.status === "seeding" && item("Stop seeding", () => c.onControl(job, "stop_seeding"))}
                {!history && item("Cancel download", () => c.onControl(job, "cancel"))}
                {history &&
                  item("Remove from history", () => c.onRemove(job), !canRemoveHistory(job))}
              </>
            );
          }}
        </Kebab>
      </div>
    </article>
  );
}

export function HydraDownloads({
  jobs,
  c,
  onSettings,
  onClear,
  canClear,
}: {
  jobs: DownloadJob[];
  c: Controls;
  onSettings: () => void;
  onClear: () => void;
  canClear: boolean;
}) {
  const active = jobs.filter((job) => !downloadHistory(job)).slice().reverse();
  const history = jobs.filter(downloadHistory).slice().reverse();
  const heroIndex = Math.max(
    0,
    active.findIndex((job) => ["active", "paused", "seeding", "waiting"].includes(job.status)),
  );
  const hero = active[heroIndex];
  const queued = active.filter((_, index) => index !== heroIndex);
  if (!jobs.length)
    return (
      <div className="library__no-games">
        <div className="library__telescope-icon">
          <Download size={30} />
        </div>
        <h3>Your downloads will appear here</h3>
        <p>Open a game, choose Download, select a source and release, then choose your destination.</p>
        <button className="library__action" onClick={onSettings}>
          <Settings size={16} />
          Download settings
        </button>
      </div>
    );
  return (
    <div className="downloads__container">
      {hero && <Hero job={hero} c={c} />}
      <div className="downloads__groups">
        {!hero && (
          <div className="downloads__top-bar">
            <button className="library__action" onClick={onSettings}>
              <Settings size={16} />
              Download settings
            </button>
          </div>
        )}
        {queued.length > 0 && (
          <section className="download-group download-group--queued">
            <div className="download-group__header">
              <h2>{hero ? "Queued downloads" : "Downloads"}</h2>
              <span className="download-group__count">{queued.length}</span>
              {hero && (
                <button className="library__action download-group__settings" onClick={onSettings}>
                  <Settings size={16} />
                  Download settings
                </button>
              )}
            </div>
            {queued.map((job) => (
              <Row key={job.gid} job={job} c={c} />
            ))}
          </section>
        )}
        {history.length > 0 && (
          <section className="download-group download-group--completed">
            <div className="download-group__header">
              <h2>Completed</h2>
              <span className="download-group__count">{history.length}</span>
              <button
                className="library__action download-group__settings"
                disabled={!canClear || c.pending}
                onClick={onClear}
              >
                Clear finished history
              </button>
            </div>
            {history.map((job) => (
              <Row key={job.gid} job={job} c={c} />
            ))}
          </section>
        )}
      </div>
    </div>
  );
}
