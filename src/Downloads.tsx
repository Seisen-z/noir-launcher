import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import type { ReactNode } from "react";
import {
  ArrowDown,
  ArrowUp,
  Download,
  Pause,
  Play,
  ChevronRight,
} from "lucide-react";
import { native, desktop } from "./native";
import { useToast } from "./Toasts";
import type { DownloadJob } from "./types";
type Sample = { at: number; speed: number };
type Feed = {
  jobs: DownloadJob[];
  samples: Sample[];
  showMegabytes: boolean;
  refresh: () => Promise<void>;
  refreshConfig: () => Promise<void>;
};
const DownloadContext = createContext<Feed>({
  jobs: [],
  samples: [],
  showMegabytes: true,
  refresh: async () => {},
  refreshConfig: async () => {},
});
export const useDownloads = () => useContext(DownloadContext);
export const downloadBytes = (value: number) =>
  value >= 1073741824
    ? `${(value / 1073741824).toFixed(2)} GB`
    : value >= 1048576
      ? `${(value / 1048576).toFixed(1)} MB`
      : `${(value / 1024).toFixed(0)} KB`;
export const downloadRate = (value: number, megabytes: boolean) =>
  megabytes
    ? `${downloadBytes(value)}/s`
    : `${((value * 8) / 1000000).toFixed(2)} Mbps`;
export const downloadEta = (job: DownloadJob) =>
  job.status === "active" && job.speed > 0 && job.total > job.completed
    ? `${Math.ceil((job.total - job.completed) / job.speed / 60)} min remaining`
    : "";
export const downloadPhase = (job: DownloadJob) =>
  (
    ({
      extracting: "Extracting",
      installing: "Installing",
      scanning: "Detecting game",
    }) as Record<string, string>
  )[job.preparation?.state || ""] ||
  (
    {
      active: !job.total
        ? "Fetching metadata"
        : job.speed > 0
          ? "Downloading"
          : job.torrent
            ? job.connections > 0
              ? "Waiting for peers"
              : "Finding peers"
            : "Connecting",
      waiting: "Queued",
      paused: job.networkBlocked ? "Adapter disconnected" : "Paused",
      seeding: "Seeding",
      complete: "Completed",
      error: "Failed",
      removed: "Cancelled",
    } as Record<string, string>
  )[job.status] ||
  job.status;
const preparing = (job: DownloadJob) =>
  ["extracting", "installing", "scanning"].includes(
    job.preparation?.state || "",
  );
/** Per-download speed history, recorded here so it keeps growing while other pages are open. */
const speedLog = new Map<string, { values: number[]; peak: number }>();
export function speedHistory(gid: string) {
  return speedLog.get(gid) ?? { values: [], peak: 0 };
}
export function DownloadProvider({ children }: { children: ReactNode }) {
  const [jobs, setJobs] = useState<DownloadJob[]>([]),
    [samples, setSamples] = useState<Sample[]>([]),
    [showMegabytes, setShowMegabytes] = useState(true);
  const mounted = useRef(false),
    running = useRef(false),
    previous = useRef<Map<string, string>>(),
    failure = useRef("");
  const notify = useToast();
  const refreshConfig = useCallback(async () => {
    const value = await native<{ showMegabytes?: boolean }>("download_config");
    if (mounted.current) setShowMegabytes(value.showMegabytes ?? true);
  }, []);
  const refresh = useCallback(async () => {
    if (!desktop || running.current) return;
    running.current = true;
    try {
      const data = await native<DownloadJob[]>("download_list");
      if (!mounted.current) return;
      for (const job of data) {
        const log = speedLog.get(job.gid) ?? { values: [], peak: 0 };
        log.values.push(job.status === "active" ? job.speed : 0);
        if (log.values.length > 100) log.values.shift();
        log.peak = Math.max(log.peak, job.speed);
        speedLog.set(job.gid, log);
      }
      const states = new Map(
        data.map((job) => [
          job.gid,
          `${job.status}:${job.networkBlocked}:${job.error || ""}`,
        ]),
      );
      for (const job of data)
        if (
          previous.current &&
          previous.current.get(job.gid) !== states.get(job.gid)
        ) {
          if (job.networkBlocked)
            notify({
              kind: "warning",
              title: "Download paused",
              body: `${job.title}: the selected network adapter disconnected.`,
            });
          else if (job.status === "error")
            notify({
              kind: "error",
              title: "Download failed",
              body: `${job.title}: ${job.error || "Open Downloads to retry."}`,
            });
        }
      previous.current = states;
      failure.current = "";
      setJobs(data);
      const at = Date.now(),
        speed = data
          .filter((job) => job.status === "active")
          .reduce((sum, job) => sum + job.speed, 0);
      setSamples((current) =>
        [
          ...current.filter((sample) => at - sample.at < 60000),
          { at, speed },
        ].slice(-31),
      );
    } catch (error) {
      const message = String(error);
      if (mounted.current && failure.current !== message) {
        failure.current = message;
        notify({
          kind: "error",
          title: "Download telemetry unavailable",
          body: message,
        });
      }
    } finally {
      running.current = false;
    }
  }, [notify]);
  useEffect(() => {
    mounted.current = true;
    void refresh();
    void refreshConfig().catch(() => {});
    const timer = setInterval(() => void refresh(), 2000);
    return () => {
      mounted.current = false;
      clearInterval(timer);
    };
  }, [refresh, refreshConfig]);
  return (
    <DownloadContext.Provider
      value={{ jobs, samples, showMegabytes, refresh, refreshConfig }}
    >
      {children}
    </DownloadContext.Provider>
  );
}
export function DownloadTelemetry() {
  const { jobs, samples, showMegabytes } = useDownloads();
  const live = jobs.filter((job) => ["active", "seeding"].includes(job.status));
  const speed = live.reduce((sum, job) => sum + job.speed, 0),
    upload = live.reduce((sum, job) => sum + (job.uploadSpeed || 0), 0),
    peers = live.reduce((sum, job) => sum + job.connections, 0);
  const max = Math.max(...samples.map((sample) => sample.speed), 1);
  const points = samples
    .map(
      (sample) =>
        `${Math.max(0, 300 - ((samples[samples.length - 1].at - sample.at) / 60000) * 300)},${54 - (sample.speed / max) * 48}`,
    )
    .join(" ");
  return (
    <section className="download-telemetry" aria-label="Download telemetry">
      <div className="telemetry-values">
        <div>
          <span>
            <ArrowDown size={13} /> Download speed
          </span>
          <strong>{downloadRate(speed, showMegabytes)}</strong>
        </div>
        <div>
          <span>
            <ArrowUp size={13} /> Upload speed
          </span>
          <strong>{downloadRate(upload, showMegabytes)}</strong>
        </div>
        <div>
          <span>Active transfers</span>
          <strong>{live.length}</strong>
        </div>
        <div>
          <span>Connections</span>
          <strong>{peers}</strong>
        </div>
      </div>
      <div className="download-speed-chart">
        <span>Download speed - last 60 seconds</span>
        <svg
          viewBox="0 0 300 60"
          preserveAspectRatio="none"
          role="img"
          aria-label="Live download speed over the last minute"
        >
          <path d="M0 18H300 M0 36H300 M0 54H300" className="chart-grid" />
          {samples.length > 1 && (
            <polyline points={points} className="chart-speed" />
          )}
        </svg>
      </div>
    </section>
  );
}
export function DownloadStrip({
  hidden,
  onOpen,
}: {
  hidden: boolean;
  onOpen: () => void;
}) {
  const { jobs, showMegabytes, refresh } = useDownloads(),
    notify = useToast();
  const [pending, setPending] = useState(false);
  const candidates = jobs.filter(
    (job) =>
      ["active", "waiting", "paused", "seeding"].includes(job.status) ||
      preparing(job),
  );
  const job =
    candidates.find((job) => job.status === "active") ||
    candidates.find(preparing) ||
    candidates.find((job) => job.status === "seeding") ||
    candidates.find((job) => job.status === "waiting") ||
    candidates[candidates.length - 1];
  if (hidden || !job) return null;
  const progress = job.total
    ? Math.min(100, (job.completed / job.total) * 100)
    : 0;
  const busy = jobs.filter(
    (job) =>
      ["active", "waiting", "seeding"].includes(job.status) || preparing(job),
  );
  const speed = busy.reduce((sum, job) => sum + job.speed, 0),
    upload = busy.reduce((sum, job) => sum + (job.uploadSpeed || 0), 0);
  const pause = job.status === "active" || job.status === "seeding";
  const control = async () => {
    setPending(true);
    try {
      await native("download_action", {
        gid: job.gid,
        command: pause ? "pause" : "resume",
      });
      await refresh();
    } catch (error) {
      notify({
        kind: "error",
        title: "Download control failed",
        body: String(error),
      });
    } finally {
      setPending(false);
    }
  };
  return (
    <aside className="download-strip" aria-label="Active downloads">
      <Download size={19} className="strip-symbol" />
      <button
        className="strip-summary"
        onClick={onOpen}
        aria-label={`View downloads: ${job.title}`}
      >
        <strong>
          {job.title}
          {busy.length > 1 && <small> +{busy.length - 1} more</small>}
        </strong>
        <span>
          {downloadPhase(job)} -{" "}
          {job.total
            ? `${progress.toFixed(1)}% - ${downloadBytes(job.completed)} / ${downloadBytes(job.total)}`
            : downloadBytes(job.completed)}
          {downloadEta(job) ? ` - ${downloadEta(job)}` : ""}
        </span>
        <span
          className="strip-bar"
          role="progressbar"
          aria-label="Active download progress"
          aria-valuenow={Math.round(progress)}
          aria-valuemin={0}
          aria-valuemax={100}
        >
          <i style={{ transform: `scaleX(${progress / 100})` }} />
        </span>
      </button>
      <div className="strip-graph" aria-hidden="true">
        {(() => {
          const log = speedHistory(job.gid);
          const bars = [
            ...Array(Math.max(0, 36 - log.values.length)).fill(0),
            ...log.values.slice(-36),
          ];
          const max = Math.max(1, log.peak);
          return bars.map((value, index) => (
            <i
              key={index}
              style={{ height: `${Math.max(8, (value / max) * 100)}%` }}
            />
          ));
        })()}
      </div>
      <div className="strip-rates">
        <span>
          <ArrowDown size={13} />
          {downloadRate(speed, showMegabytes)}
        </span>
        {upload > 0 && (
          <span>
            <ArrowUp size={13} />
            {downloadRate(upload, showMegabytes)}
          </span>
        )}
      </div>
      {["active", "seeding", "paused"].includes(job.status) &&
        !preparing(job) && (
          <button
            className="icon-button"
            disabled={pending}
            onClick={control}
            aria-label={
              pause ? "Pause active download" : "Resume active download"
            }
          >
            {pause ? <Pause size={17} /> : <Play size={17} />}
          </button>
        )}
      <button
        className="icon-button"
        onClick={onOpen}
        aria-label="View downloads"
      >
        <ChevronRight size={19} />
      </button>
    </aside>
  );
}
