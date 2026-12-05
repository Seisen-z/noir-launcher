import { useEffect, useMemo, useState } from "react";
import { RefreshCw } from "lucide-react";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { desktop } from "./native";
import { useToast } from "./Toasts";
import { useAppVersion } from "./WindowControls";

/** Noir only looks for updates here. Downloading and installing happen in the update window. */
type State =
  | { phase: "idle" | "checking" | "current" | "failed"; message?: string }
  | { phase: "available"; version: string }
  | { phase: "working"; version: string; percent: number; got: number; total: number; handoff: boolean };

let pending: Update | null = null;
let state: State = { phase: "idle" };
const listeners = new Set<(s: State) => void>();
const set = (next: State) => {
  state = next;
  listeners.forEach((l) => l(next));
};
const useUpdateState = () => {
  const [s, setS] = useState(state);
  useEffect(() => {
    listeners.add(setS);
    setS(state);
    return () => void listeners.delete(setS);
  }, []);
  return s;
};

/** Looks for a newer GitHub release. It never downloads anything. */
export async function checkForUpdate(): Promise<void> {
  if (!desktop || state.phase === "checking" || state.phase === "working") return;
  set({ phase: "checking" });
  try {
    const update = await check();
    if (!update) return set({ phase: "current" });
    pending = update;
    set({ phase: "available", version: update.version });
  } catch (e) {
    set({ phase: "failed", message: e instanceof Error ? e.message : String(e) });
  }
}

/** Downloads the new setup (signature checked by the plugin), then hands over to it to install and reopen Noir. */
export async function startUpdate(): Promise<void> {
  const update = pending;
  if (!update || state.phase === "working") return;
  let total = 0,
    got = 0;
  const show = (handoff = false) =>
    set({
      phase: "working",
      version: update.version,
      percent: total ? Math.min(100, Math.round((got / total) * 100)) : 0,
      got,
      total,
      handoff,
    });
  show();
  try {
    await update.download((event) => {
      if (event.event === "Started") total = event.data.contentLength ?? 0;
      if (event.event === "Progress") {
        got += event.data.chunkLength;
        show();
      }
    });
    show(true);
    await new Promise((r) => setTimeout(r, 600));
    await update.install();
  } catch (e) {
    set({ phase: "failed", message: e instanceof Error ? e.message : String(e) });
  }
}

const COLS = 24,
  ROWS = 8;
/** The same block grid as the Noir setup window, filled in as the download progresses. */
function UpdateWindow({ s }: { s: Extract<State, { phase: "working" }> }) {
  const order = useMemo(() => {
    const list = Array.from({ length: COLS * ROWS }, (_, i) => i);
    let seed = 7;
    for (let i = list.length - 1; i > 0; i--) {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      const j = seed % (i + 1);
      [list[i], list[j]] = [list[j], list[i]];
    }
    return list;
  }, []);
  const lit = Math.round((s.percent / 100) * order.length);
  const on = new Set(order.slice(0, lit));
  const mib = (n: number) => (n / 1048576).toFixed(1);
  return (
    <div className="update-window" role="dialog" aria-label="Updating Noir">
      <div className="update-card">
        <strong>Updating Noir to {s.version}</strong>
        <p>
          {s.handoff
            ? "Download complete. Starting the installer..."
            : "Downloading the update. Noir will restart when it's done."}
        </p>
        <div className="update-grid">
          {Array.from({ length: COLS * ROWS }, (_, i) => (
            <i key={i} className={on.has(i) ? "on" : ""} />
          ))}
        </div>
        <div className="update-meta">
          <b>{s.percent}%</b>
          <span>
            {s.total ? `${mib(s.got)} of ${mib(s.total)} MiB` : `${mib(s.got)} MiB`}
          </span>
        </div>
      </div>
    </div>
  );
}

/** Mount once: checks shortly after launch and then every few hours, and tells the user when a version exists. */
export function UpdateWatcher() {
  const notify = useToast();
  const s = useUpdateState();
  useEffect(() => {
    if (!desktop || import.meta.env.DEV) return;
    const run = () => void checkForUpdate();
    const first = window.setTimeout(run, 8000);
    const again = window.setInterval(run, 4 * 3600 * 1000);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(again);
    };
  }, []);
  const available = s.phase === "available";
  const version = "version" in s ? s.version : "";
  useEffect(() => {
    if (available)
      notify({
        kind: "info",
        title: `Noir ${version} is available`,
        body: "Update now, or later from Settings > General.",
        action: { label: "Update now", onClick: () => void startUpdate() },
      });
  }, [available, version, notify]);
  return s.phase === "working" ? <UpdateWindow s={s} /> : null;
}

export function UpdateSettings() {
  const s = useUpdateState();
  const version = useAppVersion();
  const busy = s.phase === "checking" || s.phase === "working";
  const label =
    s.phase === "checking"
      ? "Checking for updates…"
      : s.phase === "current"
        ? "You're on the latest version."
        : s.phase === "available"
          ? `Version ${s.version} is available.`
          : s.phase === "working"
            ? `Updating to ${s.version}…`
            : s.phase === "failed"
              ? `Couldn't update${s.message ? `: ${s.message}` : "."}`
              : "Noir checks for new releases on GitHub.";
  return (
    <section className="update-settings">
      <h2>Updates</h2>
      <p className="muted">
        {version ? `Noir ${version}. ` : ""}
        {label}
      </p>
      {s.phase === "available" ? (
        <button className="button" onClick={() => void startUpdate()}>
          <RefreshCw size={15} /> Update now
        </button>
      ) : (
        <button
          className="button subtle"
          disabled={busy || !desktop}
          onClick={() => void checkForUpdate()}
        >
          <RefreshCw size={15} /> Check for updates
        </button>
      )}
    </section>
  );
}
